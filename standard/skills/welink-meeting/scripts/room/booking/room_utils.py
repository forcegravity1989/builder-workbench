"""Room token extraction and preference sorting for meeting room booking."""

from __future__ import annotations

import re

_ALPHANUM_PATTERN = re.compile(r"^([A-Z]+)(\d+)$")
_TRAILING_PAREN_SUFFIX = re.compile(r"[\(（][^)）]*[\)）]$")


def extract_room_token(name: str) -> str:
    """Strip trailing description in parentheses, return last '-' segment."""
    text = _TRAILING_PAREN_SUFFIX.sub("", name.strip())
    parts = text.rsplit("-", 1)
    return parts[-1].strip() if parts else text.strip()


def normalize_room_token(token: str) -> str:
    """Uppercase, strip trailing R, strip leading zeros for pure numeric tokens."""
    normalized = token.strip().upper()
    if normalized.endswith("R"):
        normalized = normalized[:-1]
    if normalized.isdigit():
        normalized = str(int(normalized))
    return normalized


def _parse_alphanum(token: str) -> tuple[str, int] | None:
    match = _ALPHANUM_PATTERN.fullmatch(token)
    if not match:
        return None
    return match.group(1), int(match.group(2))


def room_preference_key(room_name: str, preferred: str) -> tuple[int, int, str]:
    """Sort key for room preference; lower values are higher priority."""
    pref_norm = normalize_room_token(preferred)
    cand_norm = normalize_room_token(extract_room_token(room_name))

    if cand_norm == pref_norm:
        return (0, 0, cand_norm)

    pref_alnum = _parse_alphanum(pref_norm)
    cand_alnum = _parse_alphanum(cand_norm)
    if pref_alnum and cand_alnum and pref_alnum[0] == cand_alnum[0]:
        return (1, abs(pref_alnum[1] - cand_alnum[1]), cand_norm)

    if pref_norm.isdigit() and cand_norm.isdigit():
        return (1, abs(int(pref_norm) - int(cand_norm)), cand_norm)

    return (1, 999, cand_norm)
