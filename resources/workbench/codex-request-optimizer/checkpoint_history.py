"""Verified summary checkpoints. No retained input or executable catalogs on disk."""
import hashlib
import json
import math
import time

from request_activity import ClientGone, check_connected, diagnostic_entry

VERSION = 3
MAX_NODES = 8
MAX_ROW = 4 * 1024 * 1024
CATALOG_TYPES = {"additional_tools", "tool_definition"}


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def identities(headers, value, thread):
    # The log-friendly thread label can be truncated or redacted. Bind the
    # cache to full identifiers, including a child thread sharing a session.
    ids = [headers.get(k) for k in ("session_id", "x-codex-thread-id",
                                   "x-codex-session-id", "x-openai-conversation-id")]
    sources = [value.get("metadata"), value.get("client_metadata")]
    for raw in (headers.get("x-codex-turn-metadata"), headers.get("x-codex-client-metadata"),
                (value.get("client_metadata") or {}).get("x-codex-turn-metadata")
                if isinstance(value.get("client_metadata"), dict) else None):
        if isinstance(raw, str):
            try:
                sources.append(json.loads(raw))
            except ValueError:
                pass
    for source in sources:
        if isinstance(source, dict):
            ids.extend(source.get(k) for k in ("conversation_id", "conversation.id", "thread_id",
                                               "thread.id", "session_id"))
    legacy = thread if all(i is None or i == thread for i in ids) else [thread, ids]
    explicit = [headers.get("thread-id"), headers.get("x-codex-thread-id")]
    for source in sources:
        if isinstance(source, dict):
            explicit.extend(source.get(k) for k in ("thread_id", "thread.id"))
    full = sorted({v for v in explicit if isinstance(v, str) and v.strip()})
    # Never import a session-only row into a separately identified child.
    current = full or sorted({v for v in ids if isinstance(v, str) and v.strip()}) or [thread]
    return current, legacy if not full or all(i in ids for i in full) else None


def legacy_scope(checkpoint, kind):
    # Format 3 encoded request kind only in this digest. Only drop
    # request-local trace labels, never metadata nested inside history.
    fields = {k: v for k, v in checkpoint.items() if k != "input"}
    for name in ("metadata", "client_metadata"):
        meta = fields.get(name)
        if not isinstance(meta, dict):
            continue
        meta = dict(meta)
        for key in ("trace_id", "turn_id", "request_id"):
            if isinstance(meta.get(key), str):
                meta.pop(key)
        if name == "client_metadata" and "x-codex-turn-metadata" in meta:
            # _checkpoint_request always writes an encoded object here.
            turn = json.loads(meta["x-codex-turn-metadata"])
            for key in ("turn_id", "trace_id", "request_id"):
                if isinstance(turn.get(key), str):
                    turn.pop(key)
            meta["x-codex-turn-metadata"] = turn
        if meta:
            fields[name] = meta
        else:
            fields.pop(name)
    return digest([VERSION, kind, fields])


def null_reasoning(item):
    return item.get("type") == "reasoning" and "content" in item and item["content"] is None


def message_fields(item):
    # Codex may serialize an absent reasoning payload as null after resume.
    if null_reasoning(item):
        return {k: v for k, v in item.items() if k != "content"}
    return message_fields_v1(item)


def message_fields_v1(item):
    if item.get("type") != "message" and not ("role" in item and "content" in item):
        return item
    fields = {k: v for k, v in item.items() if k not in ("id", "status")}
    metadata = fields.get("metadata")
    if isinstance(metadata, dict):
        remaining = {k: v for k, v in metadata.items()
                     if k not in ("trace_id", "turn_id", "request_id") or not isinstance(v, str)}
        if remaining:
            fields["metadata"] = remaining
        else:
            fields.pop("metadata")
    return fields


def rebuild_reason(cache, old):
    if cache == "not_found":
        return "missing"
    if cache == "expired":
        return "expired"
    if cache in ("invalid", "invalid_native"):
        return "corrupt"
    if cache == "unavailable":
        return "unavailable"
    return "legacy" if old else "unmatched"


class History:
    """One incremental hash per history, snapshots only at candidate cuts."""

    def __init__(self, value, cuts, *, legacy=False, key=None, fields=message_fields):
        self.fields = None if legacy else fields
        self.key = key
        self.entry = diagnostic_entry() if key is not None else None
        self.items = value["input"]
        self.cuts = set(cuts)
        self.positions = []
        self.counts = [0]
        self.first_null = len(self.items) + 1
        for i, item in enumerate(self.items, 1):
            if item.get("type") not in CATALOG_TYPES:
                self.positions.append(i)
                if i < self.first_null and null_reasoning(item):
                    self.first_null = i
            self.counts.append(len(self.positions))
        self.prefix = hashlib.sha256()
        self.catalog = hashlib.sha256(canonical(value.get("tools")))
        self.initial_catalog = self.catalog.copy()
        self.index = 0
        self.snapshots = {}
        self.matches = []
        self.replaced = None

    def diagnose(self, nodes, count, fingerprint):
        if self.entry is None:
            return
        _, record, samples = self.entry
        try:
            samples.observe(self, nodes, count, fingerprint, record)
        except ClientGone:
            raise
        except Exception:
            # An optional measurement must never change checkpoint selection or saving.
            pass

    def advance(self, boundary):
        if boundary < self.index:
            # An earlier fallback can advance to a new cut below a rejected one.
            self.index = 0
            self.prefix = hashlib.sha256()
            self.catalog = self.initial_catalog.copy()
        while self.index < boundary:
            if self.index % 64 == 0:
                check_connected()
            item = self.items[self.index]
            self.index += 1
            if item.get("type") in CATALOG_TYPES:
                self.catalog.update(canonical([self.index, item]))
            else:
                # Canonical JSON objects delimited by LF cannot overlap.
                self.prefix.update(canonical(self.fields(item) if self.fields else item) + b"\n")
        self.snapshots[boundary] = self.prefix.hexdigest(), self.catalog.hexdigest()

    def node(self, scope, covered, summary):
        if covered not in self.snapshots:
            self.advance(covered)
        fingerprint, catalog = self.snapshots[covered]
        self.diagnose((), self.counts[covered], fingerprint)
        return dict(scope=scope, covered=covered, count=self.counts[covered],
                    fingerprint=fingerprint, catalog=catalog, summary=summary)

    def select(self, nodes, previous_scope=None):
        matches = self.matches = []
        self.replaced = None
        rejected = []
        reason = "not_found"
        for node in sorted(nodes, key=lambda n: n["count"]):
            count = node["count"]
            if count >= len(self.positions):
                reason = "out_of_range"
                continue
            boundary = self.positions[count - 1]
            if boundary not in self.cuts:
                reason = "invalid_cut"
                continue
            self.advance(boundary)
            fingerprint, catalog = self.snapshots[boundary]
            if fingerprint != node["fingerprint"]:
                reason = "prefix_mismatch"
                if boundary >= self.first_null and previous_scope is not None and node["scope"] == previous_scope:
                    rejected.append((boundary, node, catalog == node["catalog"]))
                continue
            matches.append((boundary, node, catalog == node["catalog"]))
        # Only recheck older checkpoints that could improve the best verified cut.
        previous = None
        for boundary, node, exact in rejected:
            if matches and boundary <= matches[-1][0]:
                continue
            if previous is None:
                previous = History({"input": self.items}, self.cuts, fields=message_fields_v1)
            previous.advance(boundary)
            if previous.snapshots[boundary][0] == node["fingerprint"]:
                matches.append((boundary, node, exact))
        selected = matches[-1][1] if matches else None
        if selected and previous_scope is not None and selected["scope"] == previous_scope:
            self.replaced = selected["checksum"]
        if nodes:
            self.diagnose(nodes, selected["count"] if selected else 0,
                          self.snapshots[matches[-1][0]][0] if selected else None)
        if not matches:
            return 0, None, reason, "rebuild"
        boundary, node, exact = matches[-1]
        fallback = any(n["count"] > node["count"] for n in nodes)
        return boundary, node["summary"], reason if fallback else "hit", (
            "fallback" if fallback else "exact" if exact else "normalized")


def unpack(key, row, cutoff):
    scope, covered, fingerprint, raw, updated = row
    if not isinstance(updated, (int, float)) or not math.isfinite(updated) or updated < cutoff:
        return [], "expired"
    if type(covered) is not int or covered <= 0:
        return [], "invalid"
    try:
        data = json.loads(raw)
        if isinstance(data, list) and data and all(isinstance(i, dict) for i in data):
            return [], "legacy"
        if data["version"] != VERSION or not 0 < len(data["nodes"]) <= MAX_NODES:
            return [], "invalid"
        nodes = []
        for entry in data["nodes"]:
            fields = {k: entry[k] for k in ("scope", "covered", "count", "fingerprint", "catalog", "summary")}
            if (entry["checksum"] == digest([VERSION, key, fields])
                    and type(fields["count"]) is int and 0 < fields["count"] <= fields["covered"]
                    and fields["summary"].strip() and math.isfinite(entry["updated"])
                    and entry["updated"] >= cutoff):
                nodes.append(entry)
        last = data["nodes"][-1]
        if (scope, covered, fingerprint) != (last["scope"], last["covered"], last["fingerprint"]):
            return [], "invalid"
        return nodes, "current" if nodes else "invalid"
    except (TypeError, KeyError, ValueError, AttributeError, OverflowError, RecursionError):
        return [], "invalid"


def checkpoint(key, fields, updated):
    return dict(fields, updated=updated, checksum=digest([VERSION, key, fields]))


def pack(key, nodes, fields):
    # Keep a recent pair and thin the densest older intervals for rollbacks.
    entry = checkpoint(key, fields, time.time())
    nodes = [n for n in nodes if n["checksum"] != entry["checksum"] and
             (n["scope"], n["fingerprint"]) != (entry["scope"], entry["fingerprint"])]
    nodes.append(entry)
    while nodes:
        raw = canonical(dict(version=VERSION, nodes=nodes))
        if len(nodes) <= MAX_NODES and len(raw) <= MAX_ROW:
            return raw, entry["updated"]
        if len(nodes) <= 3:
            nodes.pop(0)
        else:
            index = min(range(1, len(nodes) - 2),
                        key=lambda i: abs(nodes[i + 1]["count"] - nodes[i - 1]["count"]))
            nodes.pop(index)
    return None
