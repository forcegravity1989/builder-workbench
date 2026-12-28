"""Packaged helper restore benchmark. Run with zstandard installed, optionally --before OLD_EXE."""
import argparse
import base64
from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import random
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time
import tomllib
from http.server import ThreadingHTTPServer

import zstandard

from smoke import Origin, PROGRAM, diagnostics, latest, request

BUDGET = 100_000


class Recorder(Origin):
    def do_POST(self):
        self.server.checkpoint = {"status": "completed", "output": [
            message("assistant", f"fixture-summary-{len(self.server.attempts)}!")]}
        super().do_POST()

    def send_response(self, code, message=None):
        self.server.sent.append((self.headers.get("Accept") == "text/event-stream",
                                 self.headers.get("Content-Encoding"), self.server.last_body))
        super().send_response(code, message)


def message(role, text):
    kind = "output_text" if role == "assistant" else "input_text"
    return {"type": "message", "role": role, "content": [{"type": kind, "text": text}]}


def history(seed, count):
    rng = random.Random(seed)
    return [message("assistant", base64.b64encode(rng.randbytes(1000)).decode()) for _ in range(count)]


@contextmanager
def running(program, directory, config, env, expected=None):
    # Exercise only the local service, without the installer's OS integration.
    child = subprocess.Popen([program, "serve", "--data-dir", directory], env=env)
    try:
        deadline = time.monotonic() + 30
        while True:
            try:
                diagnostics(directory, op="get")
                break
            except OSError:
                if child.poll() is not None or time.monotonic() >= deadline:
                    raise
                time.sleep(.05)
        diagnostics(directory, op="apply", patch={"enabled": True, "budgetBytes": BUDGET,
                                                 "isolatedVision": False})
        if expected is None:
            assert not diagnostics(directory)["enabled"]
            diagnostics(directory, enabled=True)
        else:
            assert diagnostics(directory, retention=True) == expected
        try:
            yield tomllib.loads(config.read_text(encoding="utf8"))["model_providers"]["existing"]["base_url"]
        finally:
            diagnostics(directory, op="retire", relaunch=False)
            assert child.wait(timeout=15) == 0
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()


def decode(encoding, raw):
    if encoding == "zstd":
        raw = zstandard.ZstdDecompressor().decompress(raw, max_output_size=16 << 20)
    return json.loads(raw)


def read_row(db):
    with closing(sqlite3.connect(db)) as conn, conn:
        return conn.execute("SELECT key,scope,covered,fingerprint,output,updated FROM mappings").fetchone()


def size(db):
    row = read_row(db)
    return len(row[4]) if row else 0


def exercise(program, before, root, origin, upgrade=None, short=False):
    directory = root / "Monica Data"
    directory.mkdir()
    config = root / "Codex Home" / "config.toml"
    config.parent.mkdir()
    proxy = f"http://127.0.0.1:{origin.server_port}"
    config.write_text('model_provider="existing"\n[model_providers.existing]\nname="existing"\n'
                      f'base_url="{proxy}/v1"\nwire_api="responses"\n[features]\nview_image=false\n',
                      encoding="utf8")
    fixture = root / "fixture-codex.cmd"
    fixture.write_text("@echo off\r\necho view_image stable false\r\nexit /b 0\r\n", encoding="ascii")
    env = {**os.environ, "CODEX_HOME": str(config.parent), "CODEX_CLI_PATH": str(fixture),
           "HTTPS_PROXY": proxy, "HTTP_PROXY": proxy, "ALL_PROXY": proxy, "NO_PROXY": "127.0.0.1,localhost"}
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        state = {"port": sock.getsockname()[1], "config": str(config), "key": secrets.token_hex(32)}
    (directory / "controller.json").write_text(json.dumps(state), encoding="utf8")
    origin.attempts = []
    origin.diagnostic_sessions = {"fixture"}
    origin.checkpoint_gate = None
    origin.diagnostic_result = {"status": "completed", "output": []}
    catalog = {"type": "additional_tools", "tools": [{"type": "function", "name": "old"}]}
    items = [message("system", "fixed"), catalog, message("user", "task"),
             *history(101, 350 if short else 1850), message("user", "continue")]
    base = {"model": "fixture", "metadata": {"trace_id": "old"}, "instructions": "fixed",
            "input": items, "tools": catalog["tools"]}

    def send(scenario, value, stored=0):
        origin.sent = []
        count = len(diagnostics(directory)["records"])
        body = json.dumps(value).encode()
        start = time.monotonic()
        headers = {"session_id": "fixture"}
        if scenario == "I-account":
            headers["chatgpt-account-id"] = "another"
        result = request(route, body, headers)
        elapsed = round((time.monotonic() - start) * 1000, 2)
        assert result == (200, origin.diagnostic_result), result
        row = latest(directory, count + 1)
        if not before and scenario != "G-cold":
            assert "difference" not in row
            detail = diagnostics(directory, includeDifference=True)["records"][0]
            if scenario == "E-edit":
                # Original input includes one catalog entry excluded from history.
                assert detail.get("difference") == dict(
                    reason="changed", checkpointItems=stored - 1, item=stored - 1,
                    inputItem=stored, previousType="message", currentType="message",
                    fields=["content"]), detail
            else:
                assert "difference" not in detail, detail
        *summaries, final = origin.sent
        assert not final[0] and all(s[0] for s in summaries)
        assert all(len(s[2]) <= BUDGET for s in origin.sent)
        actual = decode(*final[1:])
        assert {k: v for k, v in actual.items() if k != "input"} == {
            k: v for k, v in value.items() if k != "input"}
        if scenario == "short":
            assert not summaries and actual == value
            return
        trace = row.get("trace", {})
        cut = row["coveredItems"]
        assert row["summaryCalls"] == len(summaries) and row["outboundBytes"] == len(final[2]), row
        reused = trace.get("reusedItems", stored if row["reused"] else 0)
        source = value["input"]
        kept = [i for i in source[:cut] if i.get("role") != "assistant"]
        expected = actual["input"]
        assert expected[:len(kept)] == kept and expected[len(kept) + 1:] == source[cut:]
        assert json.dumps(expected).count("fixture-summary-") == 1
        if not summaries:
            assert f"fixture-summary-{cold_calls - 1}!" in json.dumps(expected[len(kept)])
        if summaries:
            marker = f"fixture-summary-{len(origin.attempts) - 2}!"
            assert marker in json.dumps(expected[len(kept)])
            first = decode(*summaries[0][1:])
            assert ("fixture-summary-" in json.dumps(first)) == bool(reused)
            if reused:
                marker = cold_calls - (2 if scenario == "E-edit" else 1)
                assert f"fixture-summary-{marker}!" in json.dumps(first)
            assert next(i for i in source[reused:] if i.get("role") == "assistant") in first["input"]
        db = next(directory.rglob("overflow-context.sqlite"))
        print(json.dumps(dict(case=scenario, items=len(source), stored=stored, reused=reused,
                              added=cut - reused, calls=len(summaries), formal=1,
                              summaryBytes=sum(len(s[2]) for s in summaries), finalBytes=len(final[2]),
                              checkMs=trace.get("cacheMs"), payloadDelta=size(db) - initial,
                              fileDelta=db.stat().st_size - disk, waitMs=elapsed,
                              match=trace.get("match"))), flush=True)
        return cut, reused, len(summaries), trace.get("match")

    with running(upgrade or program, directory, config, env) as route:
        db = next(directory.rglob("overflow-context.sqlite"), None)
        initial = 0
        disk = db.stat().st_size if db else 0
        cut, reused, cold_calls, _ = send("G-cold", base)
        assert not reused and (cold_calls > 0 and cut > 100 if short else cold_calls > 8 and cut > 1700)
        expected = None
        if not before and not upgrade:
            expected = diagnostics(directory, retention=True)
            assert expected["saved"] and expected["enabled"] and expected["total"] == 1
            assert expected["started"] <= expected["latest"] and expected["records"]
    db = next(directory.rglob("overflow-context.sqlite"))
    key, scope, covered, fp, raw, updated = read_row(db)
    output = json.loads(raw)
    if not before and isinstance(output, dict):
        assert 1 < len(output["nodes"]) <= 8
        for node in output["nodes"]:
            node["updated"] -= 86400
        raw = json.dumps(output, sort_keys=True, separators=(",", ":")).encode()
    snapshot = (key, scope, covered, fp, raw, updated - 86400)

    def reset():
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute("DELETE FROM mappings")
            conn.execute("INSERT OR REPLACE INTO mappings(key,scope,covered,fingerprint,output,updated)"
                         " VALUES(?,?,?,?,?,?)", snapshot)

    reset()
    tools = [{"type": "function", "name": "current"}]
    moved = [i for i in items if i != catalog]
    moved.insert(50, {"type": "additional_tools", "tools": tools})
    moved.insert(60, {"type": "tool_definition", "name": "new"})
    changed = items.copy()
    changed[cut - 1] = message("assistant", "changed result")
    with running(program, directory, config, env, expected) as route:
        if upgrade:
            _, reused, calls, match = send("upgrade", base if isinstance(output, dict) else dict(base, model="new"), cut)
            assert match == "legacy" and reused == cut and calls == 0
            with closing(sqlite3.connect(db)) as conn:
                keys = conn.execute("SELECT key FROM mappings").fetchall()
                assert len(keys) == 1 and keys[0][0] != key
            _, reused, calls, match = send("I-account", dict(base, model="new"), cut)
            assert match == "exact" and reused == cut and calls == 0
            if isinstance(output, dict):
                _, reused, calls, match = send("E-edit", dict(base, input=changed), cut)
                assert match == "fallback" and 0 < reused < cut and 0 < calls < 8
            return
        if not before:
            for name, value in [
                ("I-account", base),
                ("J-config", dict(base, model="new", instructions="new", reasoning={"effort": "low"})),
                ("K-label", dict(base, input=[dict(items[0], metadata={"trace_id": "new"},
                                                   status="completed", id="other"), *items[1:]])),
            ]:
                reset()
                _, reused, calls, _ = send(name, value, cut)
                assert reused == cut and calls == 0
        for name, value in [
            ("A-identical", base),
            ("B-append", dict(base, input=items + [message("user", "next")])),
            ("C-tools", dict(base, input=moved + [message("user", "next")], tools=tools)),
            ("D-trace", dict(base, metadata={"trace_id": "new"})),
            ("E-edit", dict(base, input=changed)),
            ("F-short", base),
            ("H-increment", dict(base, input=items + history(102, 200) + [message("user", "next")]))
        ]:
            if name != "A-identical":
                reset()
            initial, disk = size(db), db.stat().st_size
            if name == "F-short":
                send("short", dict(base, input=[message("user", "ping")]))
                assert bool(read_row(db)) != before
            _, reused, calls, match = send(name, value, cut)
            if before and name in ("C-tools", "E-edit", "F-short"):
                assert not reused and calls > 8
            elif name == "E-edit":
                assert match == "fallback" and 0 < reused < cut and 0 < calls < 8
            elif name == "H-increment":
                assert reused == cut and 0 < calls < 8
            elif name == "C-tools":
                assert match == "normalized" and reused == cut + 1 and calls == 0
            else:
                assert reused == cut and calls == 0
        if not before:
            cleared = diagnostics(directory, clear=True, retention=True)
            assert cleared["enabled"] and not cleared["records"] and cleared["total"] == 0
            assert cleared["latest"] is None and cleared["saved"]
            retained = diagnostics(directory, enabled=False, retention=True)
    if not before:
        pending = directory / "diagnostics.pending"
        pending.write_bytes(b"interrupted")
        with running(program, directory, config, env, retained):
            assert not pending.exists()
            assert not diagnostics(directory)["enabled"]

        snapshot = directory / "diagnostics.snapshot"
        data = json.loads(snapshot.read_bytes().split(b"\n", 1)[1])
        expired = dict(expected["records"][0], time=1)
        payload = json.dumps(dict(data, records=[expired], total=1)).encode()
        snapshot.write_bytes(hashlib.sha256(payload).hexdigest().encode() + b"\n" + payload)
        with running(program, directory, config, env, dict(retained, total=1)):
            assert not diagnostics(directory)["records"]

        snapshot.write_bytes(snapshot.read_bytes()[:-1])
        with running(program, directory, config, env, dict(retained, started=None, saved=False)):
            assert diagnostics(directory, clear=True, retention=True)["saved"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--before", type=Path, help="Run the pre-change binary with baseline assertions")
    parser.add_argument("--upgrade-from", type=Path, help="Create old checkpoints with this executable")
    parser.add_argument("--short", action="store_true", help="Fit older helpers' summary call cap")
    args = parser.parse_args()
    if args.short and not args.upgrade_from:
        parser.error("--short requires --upgrade-from")
    with tempfile.TemporaryDirectory() as folder, ThreadingHTTPServer(("127.0.0.1", 0), Recorder) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            exercise(args.before or PROGRAM, bool(args.before), Path(folder), server, args.upgrade_from, args.short)
        finally:
            server.shutdown()
