"""Persist only LAN choices. Secrets and machine binding stay in the upstream vault."""
import json
import sqlite3
import threading

from packet_inspector.egress_transport import parse_egress_link
from packet_inspector.sharing import parse_link, pinned_opener
from packet_inspector.sharing_auth import SharingError


class DeferredOpener:
    """Constructing either pinned transport already contacts the peer."""

    def __init__(self, factory):
        self.factory = factory
        self.lock = threading.Lock()
        self.transport = None

    def get(self):
        with self.lock:
            if self.factory is None:
                raise OSError("共享已停用。")
            if self.transport is None:
                try:
                    self.transport = self.factory()
                except SharingError as exc:
                    raise OSError("无法连接共享。") from exc
            return self.transport

    def open(self, request, timeout):
        return self.get().open(request, timeout=timeout)

    def refresh_status(self):
        return self.get().refresh_status()

    def close(self):
        with self.lock:
            self.factory = None
            if self.transport is not None:
                self.transport.close()


def can_host(rows, kind):
    return any(row["kind"] == kind and row["direction"] == "out" and not row.get("internal")
               and row["enabled"] and not row["expired"] for row in rows)


def remember(server, action, active, rows):
    saved = server.settings.get("monica_sharing")
    choices = saved.copy() if isinstance(saved, dict) else {}
    operation = action["action"]
    if operation in {"local", "use"}:
        kind = action["kind"]
        choices[kind] = active[kind]
        server.sharing_errors.discard(kind)
    for kind in ("quota", "exit"):
        if operation == "forget" and choices.get(kind) == action["id"]:
            choices.pop(kind)
            server.sharing_errors.discard(kind)
        # Preserve a temporarily unavailable listener while editing the other kind.
        if not can_host(rows, kind):
            choices.pop(kind + "_host", None)
        elif ((operation == "issue" and action["kind"] == kind) or
              (operation == "copy" and any(row["id"] == action["id"] and row["kind"] == kind
                                           for row in rows))):
            host = (server.sharing if kind == "quota" else server.egress).host
            binding = {key: host[key] for key in ("address", "port", "fingerprint")}
            if kind == "quota":
                binding["identity_hash"] = host["identity_hash"].hex()
            choices[kind + "_host"] = binding
    server.save_settings({**server.settings, "monica_sharing": choices})


def restore_quota(quota, identifier):
    link = quota.vault.get_secret(identifier, "quota", "in")
    host, port, token, fingerprint = parse_link(link)
    row = next(row for row in quota.vault.rows() if row["id"] == identifier)
    quota.role.acquire()
    try:
        quota.provider.activate(quota.client_endpoint, label=row["label"])
        quota.remote = {"host": host, "port": port, "upstream": f"https://{host}:{port}/v1",
                        "opener": DeferredOpener(lambda: pinned_opener(host, port, fingerprint)),
                        "token": token, "credential_id": identifier}
        quota.owns_provider_state = True
        quota.recovered = False
    except Exception:
        quota.role.close()
        raise


def restore_exit(egress, identifier):
    link = egress.vault.get_secret(identifier, "exit", "in")
    parse_egress_link(link)
    client = egress.vault.client_id
    egress.peer_opener = DeferredOpener(lambda: egress.opener_factory(link, client_id=client, resume_snapshot={}))
    egress.mode, egress.peer_link, egress.peer_id = "peer", link, identifier


def restore_choices(server):
    if not server.settings.get("auto_detect_providers") or not server.snapshot()["enabled"]:
        return
    choices = server.settings.get("monica_sharing")
    legacy = server.data_dir / "sharing-upgrade.json"
    if choices is None and legacy.exists():
        try:
            choices = json.loads(legacy.read_text(encoding="utf8"))
            if not isinstance(choices, dict):
                raise ValueError("invalid sharing selection")
            server.save_settings({**server.settings, "monica_sharing": choices})
            legacy.unlink()
        except (OSError, ValueError):
            server.sharing_errors.update(("quota", "exit"))
            return
    if choices is not None and not isinstance(choices, dict):
        server.sharing_errors.update(("quota", "exit"))
        return
    if not choices:
        return
    quota = server.sharing
    for kind, controller, restore in (("exit", server.egress, restore_exit), ("quota", quota, restore_quota)):
        if choices.get(kind):
            try:
                quota.vault.availability(choices[kind], None)
                restore(controller, choices[kind])
            except (RuntimeError, OSError, ValueError, TypeError, sqlite3.Error, StopIteration):
                # Keep management reachable but never charge the local account by accident.
                server.sharing_errors.add(kind)
        binding = choices.get(kind + "_host")
        if isinstance(binding, dict):
            try:
                if can_host(quota.vault.rows(), kind):
                    controller.ensure_service(binding["address"], binding["port"], expected=binding)
            except (RuntimeError, OSError, ValueError, TypeError, sqlite3.Error, KeyError):
                # Keep intent for the next launch or explicit copy.
                continue
