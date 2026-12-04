"""Meeting room booking package."""

__all__ = [
    "BookingConfig",
    "BookingError",
    "MeetingRoomBooker",
    "parse_args",
]


def __getattr__(name: str):
    if name == "BookingConfig":
        from booking.config import BookingConfig

        return BookingConfig
    if name == "BookingError":
        from booking.booker import BookingError

        return BookingError
    if name == "MeetingRoomBooker":
        from booking.booker import MeetingRoomBooker

        return MeetingRoomBooker
    if name == "parse_args":
        from booking.cli import parse_args

        return parse_args
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
