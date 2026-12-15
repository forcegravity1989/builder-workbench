"""Windows packaged-helper integration check, with disposable config and HTTP origin."""
import base64
import hashlib
import gzip
import hmac
import http.client
import json
import os
import random
import sys
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import threading
import time
import tomllib
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

PROGRAM = Path(__file__).resolve().parent / "bin/monica-codex-optimizer.exe"


class Origin(BaseHTTPRequestHandler):
    def do_CONNECT(self):
        # Deny before TLS; no model endpoint receives the fixture body or fake credentials.
        self.server.connections.append(self.path)
        statuses = getattr(self.server, "proxy_statuses", [])
        self.send_error(statuses.pop(0) if statuses else 403)

    def do_POST(self):
        self.server.last_body = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.attempts.append((self.headers.get("Content-Encoding"), int(self.headers["Content-Length"])))
        diagnostic = self.headers.get("session_id") in getattr(self.server, "diagnostic_sessions", ())
        if diagnostic:
            if self.headers.get("Accept") == "text/event-stream":
                gate = self.server.checkpoint_gate
                if gate is not None:
                    gate.wait(timeout=15)
                code, obj = 200, self.server.checkpoint
            else:
                code, obj = 200, self.server.diagnostic_result
        else:
            code, obj = self.server.replies.pop(0)
        stream = self.headers.get("Accept") == "text/event-stream"
        body = json.dumps(obj).encode()
        if stream:
            body = b"data: " + json.dumps({"type": "response.completed", "response": obj}).encode() + b"\n\n"
        self.send_response(code)
        self.send_header("Content-Type", "text/event-stream" if stream else "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def request(url, body, headers=None, *, suffix="/responses"):
    target = urlsplit(url)
    client = http.client.HTTPConnection(target.hostname, target.port, timeout=330 if "--long" in sys.argv else 40)
    try:
        client.request("POST", target.path + suffix, body,
                       {"Content-Type": "application/json", **(headers or {})})
        reply = client.getresponse()
        return reply.status, json.loads(reply.read())
    finally:
        client.close()


def diagnostics(directory, **options):
    state = json.loads((directory / "controller.json").read_text(encoding="utf8"))
    nonce = secrets.token_hex(16)
    body = json.dumps({"op": "diagnostics", "timestamp": time.time(), **options}).encode()
    signature = hmac.new(state["key"].encode(), nonce.encode() + b":" + body, hashlib.sha256).hexdigest()
    connection = http.client.HTTPConnection("127.0.0.1", state["port"], timeout=5)
    try:
        connection.request("POST", "/monica-control", body, {"X-Monica-Nonce": nonce, "X-Monica-Mac": signature})
        result = connection.getresponse()
        payload = result.read()
        expected = hmac.new(state["key"].encode(), (nonce + "-reply:").encode() + payload, hashlib.sha256).hexdigest()
        assert result.status == 200 and result.getheader("X-Monica-Mac") == expected
        return json.loads(payload)["result"]
    finally:
        connection.close()


def latest(directory, count):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        records = diagnostics(directory)["records"]
        if len(records) == count:
            return records[0]
        time.sleep(.05)
    raise AssertionError(f"Missing diagnostic record {count}")


def exercise_diagnostics(directory, origin, route, call):
    assert diagnostics(directory) == {"enabled": False, "records": []}
    assert diagnostics(directory, enabled=True)["enabled"]
    call("apply", "--budget-bytes", "100000")
    assert diagnostics(directory)["enabled"]
    generator = random.Random(1001)
    history = [
        {"type": "message", "role": "assistant", "content": [
            {"type": "output_text", "text": base64.b64encode(generator.randbytes(72_000)).decode()}]}
        for _ in range(2)
    ]
    history.append({"type": "message", "role": "user", "content": [{"type": "input_text", "text": "Continue"}]})
    body = json.dumps({"model": "fixture", "input": history}).encode()
    checkpoint = {"status": "completed", "output": [{"type": "message", "role": "assistant", "content": [
        {"type": "output_text", "text": "The fixture is ready for the next step."}]}]}
    result = {"status": "completed", "output": [],
              "usage": {"input_tokens": 37, "output_tokens": 3, "total_tokens": 40}}
    origin.diagnostic_sessions = {"session-a", "session-b"}
    origin.checkpoint = checkpoint
    origin.diagnostic_result = result
    origin.checkpoint_gate = threading.Barrier(2)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first_a, first_b = [pool.submit(request, route, body, {"session_id": thread})
                            for thread in ("session-a", "session-b")]
        assert first_a.result() == first_b.result() == (200, result)
    origin.checkpoint_gate = None
    assert request(route, body, {"session_id": "session-a"}) == (200, result)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        rows = diagnostics(directory)["records"]
        if len(rows) == 3:
            break
        time.sleep(.05)
    reuse = rows[0]
    earlier = rows[1:]
    assert len({r["session"] for r in earlier}) == 2
    assert sum(r["session"] == reuse["session"] for r in earlier) == 1
    assert all(r["summaryCalls"] == 1 for r in earlier)
    assert reuse["summaryCalls"] == 0 and reuse["reused"]
    for row in rows:
        assert row["rawBytes"] == len(body) and row["zstdBytes"] > 100_000 >= row["outboundBytes"]
        assert row["inputItems"] == 3 and row["coveredItems"] == 1
        assert row["inputTokens"] == 37 and row["status"] == 200
    plain = json.dumps({"model": "fixture", "input": [{"role": "user", "content": "hello " * 100}]}).encode()
    origin.replies = [(200, result)]
    assert request(route, gzip.compress(plain), {"session_id": "session-c", "Content-Encoding": "gzip"}) == (200, result)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        rows = diagnostics(directory)["records"]
        if len(rows) == 4:
            break
        time.sleep(.05)
    assert len(rows) == 4 and rows[0]["rawBytes"] == len(plain) and rows[0]["zstdBytes"] is None
    # Each checkpoint fits one noisy item. Eight accepted checkpoints cannot finish
    # the first request, but their prefix can finish a subsequent matching request.
    long_history = [{"role": "assistant", "content": base64.b64encode(generator.randbytes(72_000)).decode()}
                    for _ in range(12)]
    long_history.append(history[-1])
    origin.diagnostic_sessions.add("retry")
    headers = {"session_id": "retry"}
    def send_history():
        return request(route, json.dumps({"model": "fixture", "input": long_history}).encode(), headers)

    assert send_history()[0] == 413
    first = latest(directory, 5)
    assert first["stopReason"] == "overflow_compaction_call_limit"
    assert first["summaryCalls"] == 8 and first["coveredItems"] == 8
    assert first["outboundBytes"] is None and first["lastWireBytes"] > 100_000
    long_history[0]["content"] = base64.b64encode(generator.randbytes(72_000)).decode()
    assert send_history()[0] == 413
    changed = latest(directory, 6)
    assert not changed["reused"] and changed["summaryCalls"] == 8
    assert send_history() == (200, result)
    resumed = latest(directory, 7)
    assert resumed["reused"] and 0 < resumed["summaryCalls"] < 8
    assert resumed["coveredItems"] > 8 and resumed["outboundBytes"] <= 100_000
    # Exercise the packaged relay on both sides of the 1 MB prediction threshold.
    for count, (budget, noise, predicted) in enumerate([
        (100_000, 75_000, False), (1_000_000, 920_000, False),
        (1_000_000, 965_000, True), (1_010_000, 965_000, False),
    ], start=8):
        call("apply", "--budget-bytes", str(budget))
        payload = json.dumps({"model": "fixture", "input": [{"role": "user", "content":
            base64.b64encode(generator.randbytes(noise)).decode()}]}).encode()
        status, reply = request(route, payload, {"session_id": "session-a"})
        record = latest(directory, count)
        assert status == 200 and reply["usage"]["input_tokens"] == (500_000 if predicted else 37)
        assert record["inputTokens"] == 37 and record["outboundBytes"] <= budget
        assert (record["zstdBytes"] >= budget - 50_000) == (noise != 920_000)
    rows = diagnostics(directory)["records"]
    assert diagnostics(directory, enabled=False) == {"enabled": False, "records": rows}
    assert request(route, body, {"session_id": "session-a"}) == (200, result)
    assert diagnostics(directory)["records"] == rows
    origin.diagnostic_sessions = set()
    call("apply", "--budget-bytes", "1000000")
    origin.attempts.clear()
    return body


def occupy_retired_entry(directory):
    # Retire only the temporary test server, leaving its TOML route in place.
    state = json.loads((directory / "controller.json").read_text(encoding="utf8"))
    nonce = secrets.token_hex(16)
    body = json.dumps({"op": "retire", "timestamp": time.time()}).encode()
    signature = hmac.new(state["key"].encode(), nonce.encode() + b":" + body, hashlib.sha256).hexdigest()
    client = http.client.HTTPConnection("127.0.0.1", state["port"], timeout=5)
    try:
        client.request("POST", "/monica-control", body, {"X-Monica-Nonce": nonce, "X-Monica-Mac": signature})
        assert client.getresponse().read()
    finally:
        client.close()
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        import msvcrt
        try:
            with (directory / "running.lock").open("r+b") as lock:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        except OSError:
            time.sleep(.2)
            continue
        sock = socket.socket()
        try:
            sock.bind(("127.0.0.1", state["port"]))
            sock.listen()
            return sock
        except OSError:
            sock.close()
            time.sleep(.2)
    raise AssertionError("Owned fixture listener did not release its port")


def exercise(root, origin):
    config = root / "Codex Home" / "config.toml"
    config.parent.mkdir()
    directory = root / "Monica Data"
    # This fixture is an existing independently selected local provider.
    config.write_text(f'model_provider = "existing"\n[model_providers.existing]\nname="existing"\n'
                      f'base_url="http://127.0.0.1:{origin.server_port}/v1"\nwire_api="responses"\n'
                      'supports_websockets=true\n[features]\nview_image=false\n', encoding="utf8")
    original = tomllib.loads(config.read_text(encoding="utf8"))
    fixture = root / "fixture-codex.cmd"
    fixture.write_text("@echo off\r\necho view_image stable false\r\nexit /b 0\r\n", encoding="ascii")
    proxy = f"http://127.0.0.1:{origin.server_port}"
    env = {**os.environ, "CODEX_HOME": str(config.parent), "CODEX_CLI_PATH": str(fixture),
           "HTTPS_PROXY": proxy, "HTTP_PROXY": proxy, "ALL_PROXY": proxy, "NO_PROXY": "127.0.0.1,localhost"}

    def call(action, *arguments):
        invocation = [PROGRAM, action, "--config", config, "--data-dir", directory, *arguments]
        try:
            return json.loads(subprocess.check_output(invocation, env=env, timeout=120))
        except subprocess.CalledProcessError:
            failure = directory / "startup-failure.json"
            if failure.exists():
                print(failure.read_text(encoding="utf8"), flush=True)
            raise

    assert call("get") == {"enabled": False, "budgetBytes": 1_000_000, "isolatedVision": True}
    assert not (directory / "controller.json").exists()
    try:
        assert call("apply", "--enabled", "true")["enabled"]
        live = tomllib.loads(config.read_text(encoding="utf8"))
        assert live["model_provider"] == "existing" and "isolated_vision" in live["mcp_servers"]
        route = live["model_providers"]["existing"]["base_url"]
        assert route != original["model_providers"]["existing"]["base_url"]
        summary_body = exercise_diagnostics(directory, origin, route, call)
        png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXxQAAAAASUVORK5CYII="
        image_request = {"model": "fixture", "input": [{"role": "user", "content": [
            {"type": "input_image", "image_url": "data:image/png;base64," + png}]}]}
        origin.replies = [(200, {"status": "completed", "output": []})]
        assert request(route, json.dumps(image_request).encode())[0] == 200
        assert png.encode() not in origin.last_body and b'"input_image"' not in origin.last_body
        attachment = json.loads(origin.last_body)["input"][0]["content"][0]
        assert attachment["type"] == "input_text"
        assert Path(attachment["text"]).read_bytes() == base64.b64decode(png)
        origin.attempts.clear()
        assert call("apply", "--budget-bytes", "100000")["budgetBytes"] == 100_000
        noisy = base64.b64encode(os.urandom(180_000)).decode()
        assert request(route, json.dumps({"input": noisy}).encode(), suffix="/responses/compact")[0] == 413
        worker = {"metadata": {"codex_inspector_request_kind": "image_analysis"}, "input": noisy}
        assert request(route, json.dumps(worker).encode())[0] == 413
        assert not origin.attempts
        assert call("apply", "--budget-bytes", "1000000")["budgetBytes"] == 1_000_000
        assert call("apply", "--isolated-vision", "false")["isolatedVision"] is False
        assert "isolated_vision" not in tomllib.loads(config.read_text(encoding="utf8")).get("mcp_servers", {})
        wire = json.dumps({"model": "fixture", "input": [{"role": "user", "content": "word " * 320_000}]}).encode()
        success = {"status": "completed", "output": [], "usage": {"input_tokens": 12345, "output_tokens": 1, "total_tokens": 12346}}
        generic = (400, {"detail": "Bad Request"})
        origin.replies = [generic, (200, success)]
        status, received = request(route, wire)
        assert status == 200 and received == success
        assert len(origin.attempts) == 2 and all(enc == "zstd" and size <= 1_000_000 for enc, size in origin.attempts)
        origin.replies = [(400, {"error": {"code": "invalid_field"}})]
        assert request(route, wire)[0] == 400 and len(origin.attempts) == 3
        origin.replies = [generic] * 4
        assert request(route, wire) == generic and len(origin.attempts) == 7
        # An HTTP response after delivery is never a reason to resubmit the body.
        delivered = (407, {"error": {"message": "origin rejected"}})
        origin.replies = [delivered]
        count = len(diagnostics(directory, enabled=True)["records"])
        assert request(route, wire) == delivered and len(origin.attempts) == 8
        row = latest(directory, count + 1)
        assert row["status"] == 407 and row["outboundBytes"] == origin.attempts[-1][1] > 0, row
        assert request(route, wire, {"X-Monica-Codex-Relay-Hop": "1"})[0] == 508
        with config.open("a", encoding="utf8") as stream:
            stream.write('\n[projects.fixture]\ntrust_level="trusted"\n')
        assert not call("apply", "--enabled", "false")["enabled"]
        restored = tomllib.loads(config.read_text(encoding="utf8"))
        assert restored == {**original, "projects": {"fixture": {"trust_level": "trusted"}}}, restored
        assert call("apply", "--enabled", "true", "--isolated-vision", "true")["enabled"]
        with config.open("a", encoding="utf8") as stream:
            stream.write('\n[mcp_servers.isolated_vision.user_override]\nsource="fixture"\n')
        assert not call("apply", "--enabled", "false")["enabled"]
        edited = tomllib.loads(config.read_text(encoding="utf8"))
        assert edited["mcp_servers"]["isolated_vision"]["user_override"]["source"] == "fixture"
        assert edited["features"]["view_image"] is False
        assert edited["model_providers"] == original["model_providers"]
        # Login with the built-in ChatGPT account uses the implicit provider. Keeping
        # that identity lets existing Codex App chats and CLI /resume find their history.
        config.write_text('model = "fixture"\n', encoding="utf8")
        assert call("apply", "--enabled", "true", "--isolated-vision", "false")["enabled"]
        implicit = tomllib.loads(config.read_text(encoding="utf8"))
        assert "model_provider" not in implicit and "model_providers" not in implicit
        assert urlsplit(implicit["openai_base_url"]).hostname == "127.0.0.1"
        count = len(diagnostics(directory, enabled=True)["records"])
        plain = b'{"model":"fixture","input":"hello"}'
        for mode, expected, suffix in [("chatgpt", "chatgpt.com:443", "/responses"),
                                       ("apikey", "api.openai.com:443", "/responses/compact")]:
            (config.parent / "auth.json").write_text(json.dumps({"auth_mode": mode}), encoding="utf8")
            origin.connections.clear()
            origin.proxy_statuses = [407, 403]
            status, _ = request(implicit["openai_base_url"], plain, suffix=suffix)
            assert status == 403 and origin.connections == [expected] * 2, (status, origin.connections)
            count += 1
            if "--long" in sys.argv:
                origin.connections.clear()
                origin.proxy_statuses = [407] * 9
                status, _ = request(implicit["openai_base_url"], plain, suffix=suffix)
                assert status == 407 and origin.connections == [expected] * 8, (status, origin.connections)
                count += 1
                row = latest(directory, count)
                assert row["status"] == 407 and row["kind"] == ("compact" if suffix.endswith("/compact") else "generation"), row
                assert row["outboundBytes"] is None and not row["localNextHop"], row
                assert row["summaryCalls"] == 0 and not row["summaryFailed"], row
        if "--long" in sys.argv:
            # A rejected summary tunnel must exhaust one bounded budget, without a
            # model upload or a local 503 that could trigger another round of retries.
            call("apply", "--budget-bytes", "100000")
            origin.connections.clear()
            origin.proxy_statuses = [407] * 9
            status, payload = request(implicit["openai_base_url"], summary_body, {"session_id": "session-proxy"})
            assert status == 407 and origin.connections == ["api.openai.com:443"] * 8, (status, origin.connections)
            assert payload["error"]["code"] == "inspector_proxy_connect_failed" and "代理认证" in payload["error"]["message"]
            row = latest(directory, count + 1)
            assert row["status"] == 407 and row["summaryCalls"] == 1 and row["summaryFailed"], row
            assert row["outboundBytes"] is None
        # Progress is transient and works with diagnostic collection disabled.
        diagnostics(directory, enabled=False)
        target = urlsplit(implicit["openai_base_url"])
        thread = "018effff-0000-7000-8000-111111111111"
        origin.connections.clear()
        origin.proxy_statuses = [407, 403]
        client = http.client.HTTPConnection(target.hostname, target.port, timeout=10)
        try:
            client.request("POST", target.path + "/responses", plain,
                           {"Content-Type": "application/json", "thread-id": thread})
            deadline = time.monotonic() + 4
            while not (active := diagnostics(directory, op="retries")["active"]):
                assert time.monotonic() < deadline
                time.sleep(.1)
            assert len(active) == 1 and active[0]["threadId"] == thread and active[0]["turn"] is None
        finally:
            client.close()
        time.sleep(5.5)
        assert not diagnostics(directory, op="retries")["active"] and len(origin.connections) == 1
        with occupy_retired_entry(directory) as unrelated:
            assert not call("get")["enabled"]
            unrelated.settimeout(.1)
            try:
                stranger, _ = unrelated.accept()
            except TimeoutError:
                pass
            else:
                stranger.close()
                raise AssertionError("Offline restoration contacted the unrelated listener")
        assert tomllib.loads(config.read_text(encoding="utf8")) == {"model": "fixture"}
        print("Passed: default-off, existing route, image MCP and native restore, wire budget, "
              "bounded 400s, CONNECT 407 backoff and cancellation, original usage, loop rejection, independent config edits.")
    finally:
        if (directory / "controller.json").exists():
            try:
                call("apply", "--enabled", "false")
            finally:
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline and not removable(directory):
                    time.sleep(.25)


def removable(directory):
    # Allow the detached Windows one-file bootloader to release its copied executable.
    for exe in (directory / "bin").glob("*/*.exe"):
        try:
            exe.unlink()
        except PermissionError:
            return False
    return True


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), Origin) as origin:
        origin.attempts = []
        origin.connections = []
        threading.Thread(target=origin.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory(prefix="monica-989-") as folder:
                exercise(Path(folder), origin)
        finally:
            origin.shutdown()
