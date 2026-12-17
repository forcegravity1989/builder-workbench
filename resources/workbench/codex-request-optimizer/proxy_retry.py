"""Per-request CONNECT 407 backoff and transient, signed-control progress."""
from request_activity import observe, check_connected, elapsed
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

    def publish(self, activity):
        key = activity.retry
        headers = key.headers
        thread = identifier(headers.get("thread-id") or headers.get("x-codex-thread-id") or headers.get("session_id"))
        if not thread:
            return
        try:
            metadata = json.loads(headers.get("x-codex-turn-metadata", "{}"))
        except (ValueError, RecursionError):
            metadata = {}
        turn = identifier(metadata.get("turn_id", metadata.get("turn.id"))) if isinstance(metadata, dict) else None
        with self.lock:
            if activity.cancelled:
                return
            phase = "proxy" if key.timeout is not None else activity.phase
            previous = self.active.get(key)
            started = previous[2] if previous and previous[3] == phase else time.monotonic()
            self.active[key] = (thread, turn, started, phase, activity.count, activity.id,
                                activity.rebuild_reason if phase == "summary" else None, activity.coverage, activity.input_items)

    def snapshot(self, *, include_coverage=False, include_history_size=False):
        with self.lock:
            now = time.monotonic()
            return {"active": [{"threadId": thread, "turn": turn, "elapsedMs": int((now - started) * 1000),
                                 "phase": phase, "completed": count, "attemptId": attempt,
                                 **({"rebuildReason": reason} if reason else {}),
                                 **({"coveredItems": covered, "inputItems": total}
                                    if include_history_size and phase == "summary" and total is not None
                                    else {"coveredItems": covered} if reason and include_coverage else {})}
                               for thread, turn, started, phase, count, attempt, reason, covered, total in self.active.values()]}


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
        observe(refused=True, phase="proxy")
        remaining = self.deadline - now
        # The POST has been fully consumed. EOF or new input cancels the pending upload.
        if remaining <= 0:
            return 0
        closed = select.select([self.downstream], [], [], min(self.delay, remaining))[0]
        observe(waited=elapsed(now))
        check_connected()
        if closed:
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
            self.timeout = None
            observe(phase="resume")
