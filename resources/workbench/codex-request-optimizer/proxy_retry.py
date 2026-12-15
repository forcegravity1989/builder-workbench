"""Per-request CONNECT 407 backoff and transient, signed-control progress."""
import json
import re
import select
import threading
import time


def identifier(value):
    if isinstance(value, str) and re.fullmatch(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", value):
        return value.lower()


class ActiveRetries:
    def __init__(self):
        self.lock = threading.Lock()
        self.active = {}

    def begin(self, key, headers, started):
        thread = identifier(headers.get("thread-id") or headers.get("x-codex-thread-id") or headers.get("session_id"))
        if not thread:
            return
        try:
            metadata = json.loads(headers.get("x-codex-turn-metadata", "{}"))
        except (ValueError, RecursionError):
            metadata = {}
        turn = identifier(metadata.get("turn_id", metadata.get("turn.id"))) if isinstance(metadata, dict) else None
        with self.lock:
            self.active[key] = (thread, turn, started)

    def snapshot(self):
        with self.lock:
            now = time.monotonic()
            return {"active": [{"threadId": thread, "turn": turn, "elapsedMs": int((now - started) * 1000)}
                               for thread, turn, started in self.active.values()]}


class ProxyRetry:
    def __init__(self, downstream, headers, retries):
        self.downstream = downstream
        self.headers = headers
        self.retries = retries
        self.deadline = None
        self.timeout = None
        self.delay = 5

    def wait(self, timeout):
        now = time.monotonic()
        # Summary calls and the final upload share one downstream request budget.
        if self.deadline is None:
            self.deadline = now + 300
        if self.timeout is None:
            self.timeout = timeout
            self.retries.begin(self, self.headers, now)
        remaining = self.deadline - now
        # The POST has been fully consumed. EOF or new input cancels the pending upload.
        if remaining <= 0 or select.select([self.downstream], [], [], min(self.delay, remaining))[0]:
            return 0
        delay = self.delay
        self.delay = min(60, delay * 2)
        return max(0, self.deadline - time.monotonic()) if delay < remaining else 0

    def connected(self, sock):
        if self.timeout is not None:
            sock.settimeout(self.timeout)
            self.clear()
            if select.select([self.downstream], [], [], 0)[0]:
                raise ConnectionAbortedError("Downstream closed during CONNECT")

    def clear(self):
        if self.timeout is not None:
            with self.retries.lock:
                self.retries.active.pop(self, None)
            self.timeout = None
