"""Monica's authenticated local control plane and upstream Requests forwarding."""
from contextlib import nullcontext
import hashlib
import hmac

import json


import os
import sys
import socket
import threading
from pathlib import Path
import time
import tomllib
from urllib.parse import urlsplit

from request_activity import Activity
from proxy_retry import ActiveRetries, ProxyRetry
from request_diagnostics import RequestDiagnostics
from optimizer_sharing import sharing_control
from sharing_resume import restore_choices
from optimizer_windows import run_at_login, uninstall_requested
from packet_inspector.analyzer import MAX_BODY
from packet_inspector.provider_defaults import native_upstream, provider_auth
from packet_inspector.providers import ProviderManager
from packet_inspector.server import Handler, InspectorServer
from packet_inspector.usage_trigger import MIN_BUDGET_BYTES

DEFAULTS = {"enabled": False, "budgetBytes": 1_000_000, "isolatedVision": True}
LOOP_HEADER = "X-Monica-Codex-Relay-Hop"


def mac(key, nonce, body):
    return hmac.new(key.encode(), nonce.encode() + b":" + body, hashlib.sha256).hexdigest()


def changed_fields(before, after, path=()):
    """Track every generated override, including the default provider selector."""
    records = []
    for name in sorted(before.keys() | after.keys()):
        keys = (*path, name)
        old, new = before.get(name), after.get(name)
        if isinstance(new, dict) and (isinstance(old, dict) or name not in before):
            records.extend(changed_fields(old or {}, new, keys))
            if name not in before:
                records.append({"keys": list(keys), "present": False, "before": None, "applied": {}})
        elif old != new and name in after:
            records.append({"keys": list(keys), "present": name in before, "before": old, "applied": new})
    return records


class MonicaServer(InspectorServer):
    allow_reuse_address = False

    def server_bind(self):
        self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def __init__(self, address, directory, config, key):
        self.relaunch = False
        self.last_uninstall_check = 0
        self.control_key = key
        self.used_nonces = {}
        self.retries = ActiveRetries()
        self.control_lock = threading.Lock()
        super().__init__(address, directory, config, periodic_update_checks=False)
        self.request_diagnostics = RequestDiagnostics(directory)
        self.request_diagnostics.pause(not self.connection_profile()["active"])
        self.RequestHandlerClass = MonicaHandler
        self.sharing_errors = set()
        if not uninstall_requested():
            restore_choices(self)

    def service_actions(self):
        # Upstream service_actions marks ConnectionResume ready and would run a
        # second provider writer (including WSL). Monica alone owns this journal.
        now = time.monotonic()
        if now - self.last_uninstall_check < 15 or self.upgrade_draining:
            return
        self.last_uninstall_check = now
        self.request_diagnostics.expire()
        if uninstall_requested():
            with self.control_lock:
                try:
                    self.apply({"enabled": False}, uninstall=True)
                    run_at_login(self.data_dir, None, False)
                except (OSError, ValueError, RuntimeError):
                    return  # A shared config may be in use; retry restoration before retiring.
                self.retire(False)

    def retire(self, relaunch):
        with self.guard:
            if self.upgrade_draining:
                return
            self.upgrade_draining = True
            self.relaunch = relaunch

        def drain():
            while self.active_requests or self.sharing_handover.connections():
                time.sleep(.1)
            self.shutdown()

        threading.Thread(target=drain, daemon=True).start()

    def auto_sync_providers(self):
        # Config writes happen only on explicit apply; never fight another optimizer.
        return {"enabled": False}

    def _refresh_image_configuration(self):
        # Upstream refresh would repair an independently edited MCP on every start.
        self.configuration_prepared = True

    def snapshot(self):
        return {
            "enabled": self.connection_profile()["active"],
            "budgetBytes": self.settings["budget_bytes"],
            "isolatedVision": self.settings.get("monica_vision_preference", True),
        }

    def source_upstream(self, route):
        if route.get("monica_native_upstream"):
            return native_upstream(self.link.config)
        return route["upstream"]

    def connect_local_config(self):
        manager = ProviderManager(self.link, self.endpoint, self.settings["upstream"])
        plan = manager.plan(self.settings["provider_routes"])
        plan.check()
        records = {}
        for source in plan.batch.sources:
            original = tomllib.loads(source.text)
            for route in plan.routes.values():
                provider = route["provider"]
                if route["identity"] != str(source.path.resolve()) + "\n" + provider:
                    continue
                # An explicitly configured base URL (including another loopback relay)
                # always stays explicit. Only Codex-account defaults follow later logins.
                if provider == "openai":
                    implicit = not original.get("openai_base_url")
                else:
                    base = tomllib.loads(plan.batch.sources[0].text)
                    selected = {**base.get("model_providers", {}).get(provider, {}),
                                **original.get("model_providers", {}).get(provider, {})}
                    implicit = not selected.get("base_url") and provider_auth(selected) == "codex"
                route["monica_native_upstream"] = implicit
        for edit in plan.batch.edits:
            records[str(edit.source.path.resolve())] = changed_fields(
                tomllib.loads(edit.source.text), tomllib.loads(edit.updated))
        # restore_providers only restores fields that still equal the applied value.
        # We record selectors/compression ourselves, so its blanket reset is unused.
        self.save_settings({**self.settings, "provider_routes": plan.routes})
        plan.check()
        self.link._write_state({"mode": "all-providers-v1", "files": records})
        try:
            plan.batch.apply(self.link)
        except Exception:
            self.link.restore()
            raise

    def apply(self, patch, *, uninstall=False):
        previous = self.snapshot()
        target = {**previous, **patch}
        if (set(target) != set(DEFAULTS) or type(target["enabled"]) is not bool
                or type(target["isolatedVision"]) is not bool or type(target["budgetBytes"]) is not int
                or not MIN_BUDGET_BYTES <= target["budgetBytes"] <= MAX_BODY):
            raise ValueError("invalid options")
        on = target["enabled"]
        if not on and (previous["enabled"] or self.sharing.provider.path.exists()):
            with self.provider_guard:
                self.sharing.disconnect()
                self.sharing.stop_host()
                self.egress.close()
        mode = "optimized" if on and target["isolatedVision"] else "native"
        # Leave an independently installed image tool untouched when we own no change.
        change = self.image_config.change(mode) if self.image_config.mode() != mode else nullcontext()
        with self.provider_guard, self.guard:
            old_settings = dict(self.settings)
            newly_connected = False
            try:
                if on and not previous["enabled"]:
                    if self.link._state():
                        self.link.restore()
                    self.connect_local_config()
                    newly_connected = True
                with change:
                    self.save_settings({
                        **self.settings, "auto_detect_providers": on,
                        **({} if on or uninstall else {"monica_sharing": {}}),
                        "budget_bytes": target["budgetBytes"],
                        "packet_size_protection_enabled": on,
                        "auto_zstd_level_enabled": on, "auto_image_zstd_level_enabled": on,
                        "capacity_retry_enabled": False, "bad_request_retry_enabled": on,
                        "bad_request_retry_max_retries": 3, "capture_enabled": False,
                        "image_analysis_mode": mode, "image_isolation_enabled": mode == "optimized",
                        "monica_vision_preference": target["isolatedVision"],
                    })
                    if not on and self.link._state():
                        self.link.restore()
            except Exception:
                if newly_connected:
                    self.link.restore()
                self.save_settings(old_settings)
                raise
        self.request_diagnostics.pause(not on)
        if not on:
            self.sharing_errors.clear()
        elif newly_connected:
            restore_choices(self)
        return self.snapshot()


class MonicaHandler(Handler):
    def _json(self, status, payload, headers=None):
        # Local errors are terminal. A client may close immediately after reading
        # Content-Length, while the relay is still finalizing its network trace.
        activity = getattr(self, "activity", None)
        if activity is not None:
            activity.stop_watching()
        return super()._json(status, payload, headers)

    def _relay_request(self, prefix, scope):
        self.proxy_retry = ProxyRetry(self.connection, self.headers, self.server.retries)
        self.diagnostic_entry = None
        self.diagnostic_fields = {}
        try:
            with Activity(self.proxy_retry) as self.activity:
                super()._relay_request(prefix, scope)
        finally:
            try:
                self.activity.finish(self.diagnostic_fields)
                self.server.request_diagnostics.finish(self.diagnostic_entry, self.diagnostic_fields)
            except Exception:
                pass  # Optional telemetry must never interfere with delivery.

    def begin_monica_diagnostics(self, body, writes_responses, response_path, image_worker, prefix, budget):
        if not writes_responses:
            return
        kind = "image" if image_worker else "compact" if response_path.endswith("/compact") else "generation"
        try:
            self.diagnostic_entry = self.server.request_diagnostics.begin(
                body, dict(self.headers.items()), self.path[len(prefix + "/p/"):].split("/", 1)[0], kind)
        except Exception:
            self.diagnostic_entry = None

        self.activity.entry = self.diagnostic_entry
        self.activity.start(self.diagnostic_entry is not None, len(body), budget)

    def update_monica_diagnostics(self, fields):
        if self.diagnostic_entry is not None:
            self.diagnostic_fields.update(fields)


    def _handle(self):
        self.connection.settimeout(60)
        if not self._valid_host() or self.headers.get("Origin"):
            return self._json(403, {"error": "local_client_required"})
        if self.path == "/monica-control" and self.command == "POST":
            return self.control()
        if self.headers.get(LOOP_HEADER):
            self._json(508, {"error": "relay_loop"})
            # Winsock may reset a socket closed with unread request data, hiding the 508.
            lengths = self.headers.get_all("Content-Length", [])
            if len(lengths) == 1 and not self.headers.get("Transfer-Encoding"):
                length = lengths[0]
                if length.isascii() and length.isdigit() and len(length) <= 10:
                    remaining = min(int(length), MAX_BODY)
                    deadline = time.monotonic() + 2
                    try:
                        while remaining and (timeout := deadline - time.monotonic()) > 0:
                            self.connection.settimeout(timeout)
                            chunk = self.rfile.read1(min(remaining, 65536))
                            if not chunk:
                                break
                            remaining -= len(chunk)
                    except OSError:
                        pass  # The 508 was already sent; the peer can stop uploading.
            return
        if self.server.sharing_errors:
            return self._json(503, {"error": "sharing_restore_failed"})
        prefix = urlsplit(self.server.endpoint).path
        path = urlsplit(self.path).path
        sharing_prefix = urlsplit(self.server.sharing.client_endpoint).path
        if path.startswith(sharing_prefix + "/"):
            return self._relay(sharing_prefix)
        if not path.startswith(prefix + "/p/"):
            return self._json(404, {"error": "route_not_found"})
        route_id = path[len(prefix + "/p/"):].split("/", 1)[0]
        route = self.server.settings["provider_routes"].get(route_id)
        if not route:
            return self._json(404, {"error": "unknown_provider_route"})
        destination = urlsplit(self.server.source_upstream(route))
        if destination.hostname in {"127.0.0.1", "localhost", "::1"}:
            if destination.port == self.server.port:
                return self._json(508, {"error": "relay_loop"})
            self.headers[LOOP_HEADER] = "1"
        return self._relay(prefix)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = _handle

    def control(self):
        nonce = self.headers.get("X-Monica-Nonce", "")
        if len(nonce) != 32:
            return self._json(403, {"error": "control_denied"})
        body = self._body(4096)
        expected = mac(self.server.control_key, nonce, body)
        if not hmac.compare_digest(expected, self.headers.get("X-Monica-Mac", "")):
            return self._json(403, {"error": "control_denied"})
        with self.server.control_lock:
            now = time.time()
            self.server.used_nonces = {n: t for n, t in self.server.used_nonces.items() if now - t < 120}
            try:
                item = json.loads(body)
                if abs(item["timestamp"] - now) > 60 or nonce in self.server.used_nonces:
                    return self._json(403, {"error": "expired_control"})
                self.server.used_nonces[nonce] = now
                if item["op"] == "retire":
                    # Preserve in-flight streams. Activation probes the port until it is released.
                    self.server.retire(item.get("relaunch") is True)
                    result = {"retiring": True}
                elif item["op"] == "apply":
                    if self.server.upgrade_draining:
                        raise RuntimeError("retiring")
                    cli = item.get("cli")
                    if cli and Path(cli).is_absolute() and Path(cli).is_file():
                        os.environ["CODEX_CLI_PATH"] = cli
                    result = self.server.apply(item["patch"])
                elif item["op"] == "retries":
                    result = self.server.retries.snapshot(
                        include_coverage=item.get("includeCoverage") is True,
                        include_history_size=item.get("includeHistorySize") is True)
                elif item["op"] == "diagnostics":
                    enabled = item.get("enabled")
                    if enabled is not None and (type(enabled) is not bool or
                                                enabled and not self.server.snapshot()["enabled"]):
                        raise ValueError("invalid diagnostics setting")
                    result = self.server.request_diagnostics.snapshot(
                        enabled, include_difference=item.get("includeDifference") is True,
                        retention=item.get("retention") is True, clear=item.get("clear") is True)
                elif item["op"] == "get":
                    result = self.server.snapshot()
                elif item["op"] == "sharing":
                    result = sharing_control(self.server, item["request"])
                else:
                    raise ValueError("invalid operation")
                data = {"result": result, "build": Path(sys.executable).parent.name, "retiring": self.server.upgrade_draining}
            except Exception as exc:
                # Never print config fragments, relay URLs, command arguments or credentials.
                data = {"error": "Codex 配置操作失败，请检查 CLI 版本、文件权限及配置是否已被更改。", "type": type(exc).__name__}
            payload = json.dumps(data, ensure_ascii=False).encode()
            self._bytes(200, payload, "application/json", {"X-Monica-Mac": mac(self.server.control_key, nonce + "-reply", payload)})
