"""Opt-in metadata for the local diagnostics panel. Only finished metadata is retained locally."""

from collections import deque
import hashlib
import json
import os
import re
import threading
import time

from packet_inspector.analyzer import decode_body, thread_identity
from history_difference import Samples


class RequestDiagnostics:
    def __init__(self, directory):
        self.path = directory / "diagnostics.snapshot"
        self.lock = threading.Lock()
        self.enabled = False
        self.paused = False
        self.generation = 0
        self.records = deque()
        self.size = 0
        self.sequence = 0
        self.samples = None

        self.started = self.latest = None
        self.total = 0
        self.saved = True
        self.pending = self.path.with_suffix(".pending")
        self.restore()

    def discard_pending(self):
        try:
            self.pending.unlink(missing_ok=True)
            return True
        except OSError:
            self.saved = False
            return False

    def restore(self):
        self.discard_pending()
        try:
            with self.path.open("rb") as stream:
                checksum, payload = stream.read(910_000).split(b"\n", 1)
                if hashlib.sha256(payload).hexdigest().encode() != checksum:
                    raise ValueError()
                data = json.loads(payload)
            rows = data["records"]
            if (data["version"] != 1 or type(data["enabled"]) is not bool
                    or not isinstance(rows, list) or len(rows) > 1000
                    or any(type(data[k]) is not int or data[k] < 0 for k in ("sequence", "total"))
                    or any(data[k] is not None and type(data[k]) is not int for k in ("started", "latest"))):
                raise ValueError()
            records = deque()
            for row in rows:
                if type(row["time"]) is not int or type(row["id"]) is not int:
                    raise ValueError()
                records.append((row, len(json.dumps(row)) + 2))
        except FileNotFoundError:
            return
        except (ValueError, KeyError, TypeError, RecursionError, OSError):
            self.saved = False
            return
        self.records = records
        self.size = sum(size for _, size in records)
        self.enabled = data["enabled"]
        self.samples = Samples() if self.enabled else None
        self.started, self.latest = data["started"], data["latest"]
        self.total, self.sequence = data["total"], data["sequence"]
        self.expire()

    def save(self):
        # Replace one complete snapshot so a crash cannot split preference and records.
        if not self.discard_pending():
            return
        try:
            with self.pending.open("xb") as stream:
                payload = json.dumps(dict(version=1, enabled=self.enabled, sequence=self.sequence,
                    started=self.started, latest=self.latest, total=self.total,
                    records=[row for row, _ in self.records])).encode()
                stream.write(hashlib.sha256(payload).hexdigest().encode() + b"\n" + payload)
            os.replace(self.pending, self.path)
            self.saved = True
        except OSError:
            self.saved = False
            self.discard_pending()

    def expire(self):
        with self.lock:
            cutoff = int(time.time() * 1000) - 7 * 86400_000
            if any(row["time"] <= cutoff for row, _ in self.records):
                self.records = deque((r, n) for r, n in self.records if r["time"] > cutoff)
                self.size = sum(n for _, n in self.records)
                self.save()

    def snapshot(self, enabled=None, *, include_difference=False, retention=False, clear=False):
        self.expire()
        with self.lock:
            if clear or (enabled is not None and enabled != self.enabled):
                if clear:
                    self.records.clear()
                    self.size = self.total = 0
                    self.latest = None
                else:
                    self.enabled = enabled
                    if enabled:
                        self.started = int(time.time() * 1000)
                self.generation += 1
                if self.samples is not None:
                    self.samples.close()
                self.samples = Samples() if self.enabled else None
                self.save()
            rows = sorted((row for row, _ in self.records), key=lambda row: row["id"], reverse=True)
            # Installed clients validate records strictly.
            if not include_difference:
                rows = [{k: v for k, v in row.items() if k != "difference"}
                        if "difference" in row else row for row in rows]
            result = {"enabled": self.enabled, "records": rows}
            if retention:
                result.update(started=self.started, latest=self.latest, total=self.total, saved=self.saved)
            return result

    def pause(self, paused):
        with self.lock:
            if paused and not self.paused:
                self.generation += 1
                if self.samples is not None:
                    self.samples.close()
                    self.samples = Samples()
            self.paused = paused

    def begin(self, body, headers, route, kind):
        with self.lock:
            if self.paused or not self.enabled:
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
                self.latest = int(time.time() * 1000)
                self.total += 1
                self.save()
