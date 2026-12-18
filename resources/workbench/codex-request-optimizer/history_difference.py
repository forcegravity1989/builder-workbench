"""Process-local observations only. Never used to accept a checkpoint."""
from collections import OrderedDict
import struct
import threading

from checkpoint_history import canonical, message_fields
from request_activity import check_connected


MAX_PREFIX = 4096
MAX_ITEMS = 8192
MAX_KEYS = 64
TYPES = frozenset(("message", "reasoning", "function_call", "function_call_output",
                   "custom_tool_call", "custom_tool_call_output", "compaction",
                   "web_search_call", "local_shell_call", "tool_search_call",
                   "tool_search_output", "image_generation_call"))
FIELDS = ("type", "role", "content", "id", "status", "metadata", "phase", "summary",
          "encrypted_content", "internal_chat_message_metadata_passthrough", "call_id",
          "name", "arguments", "output", "input", "namespace", "action", "other")
IDS = {name: i for i, name in enumerate(FIELDS[:-1])}
PAIR = struct.Struct("=Bq")


def signature(item):
    # String hashes are local to the interpreter. Keep nested JSON order independent.
    fields = message_fields(item)
    parts = []
    other = {}
    for name, value in fields.items():
        index = IDS.get(name)
        if index is None:
            other[name] = value
        else:
            token = hash(value) if isinstance(value, str) else ~hash(canonical(value))
            parts.append(PAIR.pack(index, token))
    if other:
        parts.append(PAIR.pack(len(IDS), hash(canonical(other))))
    kind = fields.get("type")
    return kind if kind in TYPES else "other", b"".join(sorted(parts))


def collect(history, start, stop):
    for index in range(start, stop):
        if index % 64 == 0:
            check_connected()
        yield signature(history.items[history.positions[index] - 1])


def compare(history, rows):
    for i, (kind, current) in enumerate(collect(history, 0, len(rows))):
        previous_kind, previous = rows[i]
        if previous != current:
            old = dict(PAIR.iter_unpack(previous))
            new = dict(PAIR.iter_unpack(current))
            names = [name for k, name in enumerate(FIELDS) if old.get(k) != new.get(k)]
            return dict(reason="changed", item=i + 1, inputItem=history.positions[i],
                        previousType=previous_kind, currentType=kind, fields=names)
    return dict(reason="unresolved")


class Samples:
    def __init__(self):
        self.lock = threading.Lock()
        self.samples = OrderedDict()
        self.total = 0
        self.closed = False

    def close(self):
        with self.lock:
            self.closed = True
            self.samples.clear()
            self.total = 0

    def observe(self, history, nodes, count, fingerprint, record):
        key = history.key
        with self.lock:
            if self.closed:
                return
            saved, rows = self.samples.get(key, (None, ()))
            if rows:
                self.samples.move_to_end(key)
        # Compare at most one rejected branch. A shorter verified prefix may
        # belong to a different edit, so don't skip it without proof.
        longest = max((n["count"] for n in nodes), default=0)
        if longest > count:
            candidate = next((n for n in nodes if n["count"] > count
                              and n["fingerprint"] == saved), None)
            length = candidate["count"] if candidate else longest
            if length >= len(history.positions):
                diff = dict(reason="out_of_range")
            elif history.positions[length - 1] not in history.cuts:
                diff = dict(reason="invalid_cut")
            elif length > MAX_PREFIX:
                diff = dict(reason="limit")
            elif not candidate:
                diff = dict(reason="no_baseline")
            else:
                diff = compare(history, rows)
            record["difference"] = dict(diff, checkpointItems=length)
        if not count or count > MAX_PREFIX or saved == fingerprint:
            return
        # Extend only if this request verified the previous sample, including
        # intermediate checkpoints produced during the same compaction.
        if len(rows) >= count or (rows and history.snapshots.get(
                history.positions[len(rows) - 1], (None,))[0] != saved):
            rows = ()
        updated = rows + tuple(collect(history, len(rows), count))
        with self.lock:
            if self.closed:
                return
            _, replaced = self.samples.pop(key, (None, ()))
            self.total += count - len(replaced)
            self.samples[key] = fingerprint, updated
            while self.total > MAX_ITEMS or len(self.samples) > MAX_KEYS:
                _, (_, removed) = self.samples.popitem(last=False)
                self.total -= len(removed)
