"""Opt-in metadata for the local diagnostics panel. All records live in memory."""

from collections import deque
import hashlib
import json
import re
import threading
import time

from packet_inspector.analyzer import decode_body, thread_identity
from history_difference import Samples


class RequestDiagnostics:
    def __init__(self):
        self.lock = threading.Lock()
        self.enabled = False
        self.generation = 0
        self.records = deque()
        self.size = 0
        self.sequence = 0
        self.samples = None

    def snapshot(self, enabled=None, *, include_difference=False):
        with self.lock:
            if enabled is not None and enabled != self.enabled:
                self.enabled = enabled
                self.generation += 1
                if self.samples is not None:
                    self.samples.close()
                self.samples = Samples() if enabled else None
            rows = sorted((row for row, _ in self.records), key=lambda row: row["id"], reverse=True)
            # Installed clients validate records strictly.
            if not include_difference:
                rows = [{k: v for k, v in row.items() if k != "difference"}
                        if "difference" in row else row for row in rows]
            return {"enabled": self.enabled, "records": rows}

    def begin(self, body, headers, route, kind):
        with self.lock:
            if not self.enabled:
                return None
            generation = self.generation
            samples = self.samples
            self.sequence += 1
            sequence = self.sequence
        value = {}
        raw_bytes = None
        try:
            encoding = next((v for k, v in headers.items() if k.lower() == "content-encoding"), "identity")
            decoded = decode_body(body, encoding)
            raw_bytes = len(decoded)
            value = json.loads(decoded)
        except Exception:
            pass
        explicit = next((v for k, v in headers.items() if k.lower() == "x-codex-thread-id"), "")
        thread = explicit if explicit else thread_identity(headers, value)
        session = hashlib.sha256(f"{route}\0{thread}".encode()).hexdigest()[:16] if thread else None
        turn = None
        for name, header in headers.items():
            if name.lower() == "x-codex-turn-metadata":
                try:
                    metadata = json.loads(header)
                    if isinstance(metadata, dict):
                        candidate = metadata.get("turn_id", metadata.get("turn.id"))
                        if isinstance(candidate, str) and re.fullmatch(r"[0-9a-fA-F-]{36}", candidate):
                            turn = candidate.lower()
                except ValueError:
                    pass
                break
        thread_id = thread.lower() if re.fullmatch(r"[a-fA-F0-9-]{36}", thread) else None
        items = value.get("input") if isinstance(value, dict) else None
        return generation, {
            "id": sequence, "session": session, "kind": kind, "turn": turn, "threadId": thread_id,
            "time": int(time.time() * 1000), "rawBytes": raw_bytes,
            "inputItems": len(items) if isinstance(items, list) else None,
        }, samples

    def finish(self, entry, fields):
        if entry is None:
            return
        generation, record, _ = entry
        usage = fields.get("upstream_usage")
        error = fields.get("relay_error")
        stop = error if isinstance(error, str) and re.fullmatch(r"overflow_[a-z_]{1,64}", error) else None
        trace = fields["trace"]
        if trace.get("match") not in ("fallback", "rebuild"):
            record.pop("difference", None)
        outbound = next((step["bytes"] for step in reversed(trace["steps"])
                         if step["kind"] == "main" and step["stage"] in ("sent", "response")), None)
        last = trace["steps"][-1] if trace["steps"] else {}
        record["trace"] = trace
        record.update(
            zstdBytes=(fields.get("transport_wire_bytes") if fields.get("transport_content_encoding") == "zstd" else None),
            outboundBytes=outbound,
            localNextHop=(outbound is not None and "outbound_wire_bytes" not in fields),
            summaryCalls=fields.get("overflow_compaction_calls", 0),
            reused=fields.get("overflow_cache_hit", False),
            stopReason=stop,
            lastWireBytes=fields.get("overflow_final_wire_bytes"),
            coveredItems=fields.get("overflow_covered_items"),
            status=fields.get("client_error_status", fields.get("status")),
            state=fields.get("state", "relay_error"),
            summaryFailed=(last.get("kind") == "summary" and trace["reason"] not in ("complete", "cancelled")),
            inputTokens=usage.get("input_tokens") if isinstance(usage, dict) else None,
        )
        size = len(json.dumps(record)) + 2
        with self.lock:
            if self.enabled and generation == self.generation:
                self.records.append((record, size))
                self.size += size
                while len(self.records) > 1000 or self.size > 900_000:
                    self.size -= self.records.popleft()[1]
