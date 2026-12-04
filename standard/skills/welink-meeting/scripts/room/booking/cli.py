"""Command-line argument parsing."""

import argparse

from booking.capacity_utils import VALID_CAPACITIES, parse_capacity_arg
from booking.config import BookingConfig
from booking.datetime_utils import VALID_WEEKDAYS


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="WeLink meeting room auto-booking",
    )
    parser.add_argument("--institute", required=True, help="City or institute")
    parser.add_argument("--region", required=True, help="Region; domestic default equals institute")
    parser.add_argument("--building", required=True, help="Building")
    parser.add_argument("--floor", required=True, help="Floor number")
    parser.add_argument(
        "--room",
        default=None,
        help="Preferred room token, e.g. C02R / 10 / A04",
    )
    parser.add_argument("--start-time", required=True, help="Start time HH:MM on the hour or half hour")
    parser.add_argument("--end-time", required=True, help="End time HH:MM on the hour or half hour")
    parser.add_argument(
        "--weekday",
        default="tuesday",
        choices=sorted(VALID_WEEKDAYS),
        help="Unused. Pass --date.",
    )
    parser.add_argument(
        "--date",
        required=True,
        help="Target date YYYY/MM/DD or YYYY-MM-DD",
    )
    parser.add_argument(
        "--theme", default="", help="Meeting subject (empty to skip)"
    )
    parser.add_argument(
        "--capacity",
        nargs="+",
        default=["any"],
        help=(
            "Room capacity tier(s): one or more space-separated tokens from "
            f"{sorted(VALID_CAPACITIES)}. Examples: `--capacity 10-20` (single tier), "
            "`--capacity 10-20 gt20` (cross-tier, e.g. '>10 people'), "
            "`--capacity lt10 10-20 gt20` (full set, normalizes to `any`). "
            "Omit the flag entirely for `any` (unlimited)."
        ),
    )
    parser.add_argument(
        "--add-video-meeting",
        action="store_true",
        help="Check '追加视频会议' before final booking",
    )
    parser.add_argument(
        "--log-level",
        default="INFO",
        choices=["DEBUG", "INFO", "WARNING", "ERROR"],
        help="Log level",
    )
    parser.add_argument(
        "--hold-seconds",
        type=int,
        default=60,
        help="Seconds to keep browser open after booking",
    )
    return parser


def parse_args(argv: list[str] | None = None) -> BookingConfig:
    parser = build_parser()
    args = parser.parse_args(argv)

    # `--capacity` is `nargs='+'`; validate + normalize the full set to `["any"]`.
    capacity_tiers = parse_capacity_arg(args.capacity)

    common_kwargs = dict(
        institute=args.institute,
        region=args.region,
        building=args.building,
        floor=args.floor,
        room=args.room,
        start_time=args.start_time,
        end_time=args.end_time,
        weekday=args.weekday,
        theme=args.theme,
        capacity_tiers=capacity_tiers,
        add_video_meeting=args.add_video_meeting,
        log_level=args.log_level,
        hold_seconds=args.hold_seconds,
        explicit_date=args.date,
    )
    return BookingConfig(**common_kwargs)
