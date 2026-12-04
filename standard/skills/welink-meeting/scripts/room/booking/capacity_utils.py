"""Capacity tier constants and parsing for WeLink advanced search."""

from __future__ import annotations

# CLI 代号 → UI 文案映射。WeLink 高级搜索单选下拉，四档。
CAPACITY_TIERS = {
    "any": "不限容量",
    "lt10": "小于10人",
    "10-20": "10-20人",
    "gt20": "大于20人",
}

CAPACITY_UI_OPTIONS = frozenset(CAPACITY_TIERS.values())
VALID_CAPACITIES = frozenset(CAPACITY_TIERS.keys())

# 全集归一阈值：三档全选等价于 `any`，走跳过 trigger 快路径。
_ALL_CONCRETE_TIERS = {"lt10", "10-20", "gt20"}


class CapacityError(ValueError):
    """Raised when the ``--capacity`` argument fails validation."""


def parse_capacity_arg(values: list[str]) -> list[str]:
    """Validate the ``--capacity`` CLI list and normalize the full set to ``["any"]``.

    Accepted form: a list of tier strings (from argparse ``nargs='+'``), e.g.
    ``["any"]``, ``["lt10"]``, ``["10-20", "gt20"]``.

    Strict validation:
      - empty list rejected
      - empty / whitespace-only segment rejected
      - unknown tier values rejected
      - duplicate tiers rejected
      - ``any`` cannot combine with concrete tiers

    Normalization: when the union of concrete tiers equals the full set
    ``{lt10, 10-20, gt20}``, the result collapses to ``["any"]`` so the
    caller can take the fast path (skip the capacity dropdown entirely).
    The returned list preserves the input order otherwise.
    """
    if values is None:
        return ["any"]

    if not values:
        raise CapacityError("capacity tier must not be empty")

    parts: list[str] = []
    for idx, raw in enumerate(values):
        if raw is None:
            raise CapacityError(
                f"capacity tier must not be None (segment {idx + 1})"
            )
        tier = raw.strip()
        if not tier:
            raise CapacityError(
                f"capacity tier must not be empty (segment {idx + 1})"
            )
        parts.append(tier)

    for tier in parts:
        if tier not in VALID_CAPACITIES:
            raise CapacityError(
                f"invalid capacity tier: {tier!r} "
                f"(expected one of {sorted(VALID_CAPACITIES)})"
            )

    seen: set[str] = set()
    for tier in parts:
        if tier in seen:
            raise CapacityError(f"duplicate capacity tier: {tier!r}")
        seen.add(tier)

    if "any" in parts and len(parts) > 1:
        raise CapacityError(
            "'any' cannot combine with other capacity tiers"
        )

    concrete = [t for t in parts if t != "any"]
    if set(concrete) == _ALL_CONCRETE_TIERS:
        return ["any"]

    return parts
