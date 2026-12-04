"""WeLink meeting room auto-booking entry point.

Usage examples::

    python book_metting_room.py \\
        --institute 南京 --region 南京 --building N15 --floor 3 \\
        --date 2026/12/08 --start-time 14:00 --end-time 15:00

    python book_metting_room.py \\
        --institute 上海 --region 上海 --building "练秋湖 A1 栋" --floor 6 \\
        --date 2026/12/10 --start-time 14:00 --end-time 15:00

    python book_metting_room.py \\
        --institute 深圳 --region G --building G1 --floor 3 \\
        --date 2026/12/11 --start-time 18:00 --end-time 19:00

    python book_metting_room.py \\
        --institute 北京 --region 北京 --building Q1 --floor 2 \\
        --room C02 --date 2026/12/07 --start-time 10:00 --end-time 11:00

Shenzhen G-zone: building G1 + floor 3 is combined to G1-3F automatically.

`--date` is required (YYYY/MM/DD or YYYY-MM-DD, today or later). The script does not pick a weekday by itself.

Theme:
    --theme: optional meeting subject; default empty skips theme fill
"""

from __future__ import annotations

import sys

from booking.cli import parse_args
from logging_utils import ensure_utf8_stdio, init_logging


def main(argv: list[str] | None = None) -> bool:
    ensure_utf8_stdio()
    config = parse_args(argv)
    logger = init_logging(config.log_level)

    try:
        config.apply_region_adapters(logger)
        config.validate()
    except ValueError as exc:
        logger.error("%s", exc)
        return False

    logger.info("Target date: %s", config.target_date)

    from booking.booker import MeetingRoomBooker

    # Login stays in the persistent browser window. The script does not type a password.
    booker = MeetingRoomBooker(config, logger)
    return booker.run()


if __name__ == "__main__":
    success = main()
    sys.exit(0 if success else 1)
