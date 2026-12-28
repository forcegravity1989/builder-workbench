"""Request-local cancellation, live progress and optional bounded measurements."""
from contextvars import ContextVar
import secrets
import select
import socket
import sys
import threading
import time

_current = ContextVar("activity", default=None)


class ClientGone(ConnectionAbortedError):
    pass


def elapsed(start):
    return int((time.monotonic() - start) * 1000)


def check_connected():
    activity = _current.get()
    if activity and activity.disconnected():
        raise ClientGone()


def observe(**values):
    activity = _current.get()
    if activity:
        activity.update(**values)


def diagnostic_entry():
    activity = _current.get()
    return activity.entry if activity else None


class Activity:
    def __init__(self, retry):
        self.retry = retry
        self.started = time.monotonic()
        self.id = secrets.token_hex(8)
        self.phase = None
        self.calls = 0
        self.count = 0
        self.coverage = 0
        self.input_items = None
        self.rebuild_reason = None
        self.trace = None
        self.entry = None
        self.step = None
        self.upstream = None
        self.done = threading.Event()
        self.cancelled = False
        self.watcher = None

    def __enter__(self):
        self.token = _current.set(self)
        return self

    def start(self, recording, size, budget):
        if recording:
            self.trace = dict(attemptId=self.id, inboundBytes=size, budget=budget, validCount=0, steps=[])
        self.watcher = threading.Thread(target=self.watch, daemon=True)
        self.watcher.start()

    def stop_watching(self):
        self.done.set()
        if self.watcher:
            self.watcher.join()

    def __exit__(self, *_):
        _current.reset(self.token)
        self.stop_watching()
        self.retry.clear()
        with self.retry.retries.lock:
            self.retry.retries.active.pop(self.retry, None)

    def disconnected(self):
        if self.watcher and not self.cancelled:
            try:
                # The complete POST has been consumed. This relay closes after one response.
                if select.select([self.retry.downstream], [], [], 0)[0]:
                    self.cancelled = True
            except (OSError, ValueError):
                self.cancelled = True
        return self.cancelled

    def watch(self):
        while not self.done.wait(.1):
            if self.disconnected():
                with self.retry.retries.lock:
                    self.retry.retries.active.pop(self.retry, None)
                sock = self.upstream
                if sock is not None:
                    try:
                        socket.socket.shutdown(sock, socket.SHUT_RDWR)
                        # Winsock shutdown alone cannot wake a timed recv while
                        # HTTPResponse.makefile still owns a reference.
                        if sys.platform == "win32" and sock.fileno() >= 0:
                            socket.close(sock.detach())
                    except OSError:
                        pass
                return

    def end_step(self):
        if self.step is not None and self.step_start is not None:
            self.step["durationMs"] = elapsed(self.step_start)

    def update(self, *, phase=None, rebuild_reason=None, valid_count=None, upstream=None, kind=None, size=None,
               stage=None, status=None, relayed=False, first=False, finished=False, refused=False, waited=None,
               connect_status=None, stream_error=False, timeout=False, lock_ms=None, cache=None, restore=None, coverage=None, best_bytes=None, candidate_bytes=None):
        if self.watcher is None:
            return
        if relayed:
            # A close after the last downstream write is normal client cleanup.
            self.done.set()
        if upstream is not None:
            self.upstream = upstream
            check_connected()
        if kind:
            phase = "summary" if kind == "summary" else "forward"
        if rebuild_reason:
            self.rebuild_reason = rebuild_reason
        if restore and "inputItems" in restore:
            self.input_items = restore["inputItems"]
        if coverage is not None:
            self.coverage = coverage
        if phase or valid_count is not None or coverage is not None:
            if valid_count is not None:
                self.count = valid_count
            if phase not in (None, "proxy", "resume"):
                self.phase = phase
            if self.phase or self.retry.timeout is not None:
                self.retry.retries.publish(self)
        if self.trace is None:
            return
        trace = self.trace
        if restore:
            trace.update(restore)
        trace["validCount"] = self.count
        if lock_ms is not None:
            trace["lockMs"] = round(lock_ms)
        if cache:
            trace["cache"] = cache
        if kind:
            if kind == "summary":
                self.calls += 1
            self.end_step()
            self.step_start = time.monotonic()
            self.step = dict(kind=kind, bytes=size, stage="prepared", proxyCount=0, backoffMs=0)
            steps = trace["steps"]
            if len(steps) == 64:
                steps.pop(0)
                trace["omitted"] = trace.get("omitted", 0) + 1
            steps.append(self.step)
        step = self.step
        target = step if step is not None else trace
        for key, value in (("coverage", coverage), ("bestBytes", best_bytes), ("candidateBytes", candidate_bytes)):
            if value is not None:
                target[key] = value
        if step is None:
            return
        if connect_status is not None:
            step["connectStatus"] = connect_status
        if stream_error:
            step["streamError"] = True
        if timeout:
            step["timeout"] = True
        if stage:
            step["stage"] = stage
        if status is not None:
            step.update(status=status, stage="response")
        if first and self.step_start is not None and "firstBodyMs" not in step:
            step["firstBodyMs"] = elapsed(self.step_start)
        if refused:
            step["proxyCount"] += 1
        if waited is not None:
            step["backoffMs"] += waited
        if finished:
            self.end_step()
            self.step_start = None

    def finish(self, fields):
        if self.trace is None:
            return
        if self.step and self.step_start is not None:
            self.end_step()
        step = self.step or {}
        error = fields.get("relay_error")
        if step.get("status", 0) >= 400 or step.get("streamError"):
            reason = "upstream"
        # A client can close as soon as it consumes Content-Length, before
        # the watcher sees done. Preserve the relay's definitive outcome.
        elif fields.get("state") == "complete" and not error:
            reason = "complete"
        elif self.cancelled or fields.get("state") == "client_disconnected":
            reason = "cancelled"
            fields["state"] = "client_disconnected"
        elif error == "overflow_compaction_timeout" or step.get("timeout"):
            reason = "timeout"
        elif error == "inspector_proxy_connect_failed" or fields.get("network_failure_phase") == "proxy_connect":
            reason = "proxy"
        elif step and (step["stage"] != "response" or step["kind"] == "main"):
            reason = "network"
        else:
            reason = "local" if not step or step.get("candidateBytes") is not None else "summary"
        self.trace.update(durationMs=elapsed(self.started), reason=reason)
        fields["overflow_compaction_calls"] = self.calls
        fields["trace"] = self.trace
