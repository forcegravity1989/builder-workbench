"""Date and time slot helpers for meeting room booking."""

from datetime import date, datetime, timedelta

WEEKDAY_INDEX = {
    "monday": 0,
    "tuesday": 1,
    "wednesday": 2,
    "thursday": 3,
    "friday": 4,
    "saturday": 5,
    "sunday": 6,
}

VALID_WEEKDAYS = frozenset(WEEKDAY_INDEX.keys())

_DATE_FORMATS = ("%Y/%m/%d", "%Y-%m-%d")


def time_to_index(
    start_hour: int,
    start_minute: int,
    end_hour: int,
    end_minute: int,
) -> list[int]:
    """Convert a time range to data-index list (30-minute slots)."""
    indices: list[int] = []
    current_hour = start_hour
    current_minute = start_minute

    while current_hour < end_hour or (
        current_hour == end_hour and current_minute < end_minute
    ):
        index = current_hour * 2 + current_minute // 30
        indices.append(index)
        current_minute += 30
        if current_minute >= 60:
            current_minute -= 60
            current_hour += 1

    return indices


def resolve_target_date(weekday: str, *, today: date | None = None) -> str:
    """Return target date YYYY/MM/DD for the given weekday.

    Uses current calendar week first; if that weekday is before today, adds 7 days.
    """
    weekday_key = weekday.lower()
    if weekday_key not in WEEKDAY_INDEX:
        raise ValueError(f"Invalid weekday: {weekday}")

    today = today or date.today()
    week_start = today - timedelta(days=today.weekday())
    candidate = week_start + timedelta(days=WEEKDAY_INDEX[weekday_key])
    if candidate < today:
        candidate += timedelta(days=7)
    return candidate.strftime("%Y/%m/%d")


def parse_target_date(date_str: str, *, today: date | None = None) -> str:
    """Parse --date YYYY/MM/DD or YYYY-MM-DD; must be >= today.

    Accepts both slash and ISO hyphen forms; always returns YYYY/MM/DD.
    """
    today = today or date.today()
    parsed = None
    for fmt in _DATE_FORMATS:
        try:
            parsed = datetime.strptime(date_str, fmt).date()
            break
        except ValueError:
            continue
    if parsed is None:
        raise ValueError(
            f"Invalid date format: {date_str!r}, expected YYYY/MM/DD or YYYY-MM-DD"
        )

    if parsed < today:
        raise ValueError(f"Date {date_str} is before today ({today:%Y/%m/%d})")
    return parsed.strftime("%Y/%m/%d")


def parse_time_hm(time_str: str) -> tuple[int, int]:
    """Parse HH:MM into hour and minute."""
    parts = time_str.split(":")
    if len(parts) != 2:
        raise ValueError(f"Invalid time format: {time_str!r}, expected HH:MM")
    return int(parts[0]), int(parts[1])
