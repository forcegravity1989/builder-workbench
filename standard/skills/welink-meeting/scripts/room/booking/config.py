"""Booking configuration dataclass."""

from dataclasses import dataclass, field

from booking.datetime_utils import (
    VALID_WEEKDAYS,
    parse_target_date,
    parse_time_hm,
    resolve_target_date,
    time_to_index,
)

@dataclass
class BookingConfig:
    institute: str = "南京"
    region: str = "南京"
    building: str = "N2"
    floor: str = "3"
    room: str | None = None
    start_time: str = "16:00"
    end_time: str = "18:00"
    weekday: str = "tuesday"
    explicit_date: str | None = None
    theme: str = ""
    capacity_tiers: list[str] = field(default_factory=lambda: ["any"])
    add_video_meeting: bool = False
    log_level: str = "INFO"
    hold_seconds: int = 60

    _target_date: str = field(default="", init=False, repr=False)

    def apply_region_adapters(self, logger) -> None:
        """Apply Shenzhen G-zone building name composition."""
        if self.institute == "深圳" and self.region == "G" and "-" not in self.building:
            original = self.building
            self.building = f"{self.building}-{self.floor}F"
            logger.info(
                "Shenzhen G-zone: combined building %s + floor %s -> %s",
                original,
                self.floor,
                self.building,
            )

    def validate(self) -> None:
        """Validate configuration; raises ValueError on invalid input."""
        try:
            floor_int = int(self.floor)
        except ValueError as exc:
            raise ValueError(f"Floor must be numeric, got: {self.floor!r}") from exc

        if floor_int < 1 or floor_int > 10:
            raise ValueError(f"Floor {self.floor} is outside normal range (1-10)")

        if self.explicit_date:
            self._target_date = parse_target_date(self.explicit_date)
        else:
            weekday = self.weekday.lower()
            if weekday not in VALID_WEEKDAYS:
                raise ValueError(
                    f"Weekday must be one of {sorted(VALID_WEEKDAYS)}, got: {weekday!r}"
                )
            self._target_date = resolve_target_date(weekday)

        start_hour, start_minute = parse_time_hm(self.start_time)
        end_hour, end_minute = parse_time_hm(self.end_time)
        if start_minute not in (0, 30) or end_minute not in (0, 30):
            raise ValueError("会议室时段只能是整点或半点，例如 16:00–18:00")
        if (end_hour, end_minute) <= (start_hour, start_minute):
            raise ValueError("结束时间必须晚于开始时间")

        if self.hold_seconds < 0:
            raise ValueError("hold_seconds must be non-negative")

        if not self.capacity_tiers:
            raise ValueError("capacity_tiers must not be empty")
        for tier in self.capacity_tiers:
            if tier not in {"any", "lt10", "10-20", "gt20"}:
                raise ValueError(
                    f"invalid capacity tier: {tier!r} "
                    f"(expected any/lt10/10-20/gt20)"
                )

        if self.room is not None:
            stripped = self.room.strip()
            if not stripped:
                raise ValueError("room must be non-empty when provided")
            self.room = stripped

    @property
    def target_date(self) -> str:
        if not self._target_date:
            self.validate()
        return self._target_date

    @property
    def time_indices(self) -> list[int]:
        sh, sm = parse_time_hm(self.start_time)
        eh, em = parse_time_hm(self.end_time)
        return time_to_index(sh, sm, eh, em)

    @property
    def floor_int(self) -> int:
        return int(self.floor)
