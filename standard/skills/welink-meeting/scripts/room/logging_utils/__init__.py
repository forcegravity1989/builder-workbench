"""Meeting helper logging setup."""

import logging
import sys
from pathlib import Path

from logging_utils.formatter import ColoredFormatter

_LOGGER_NAME = "meeting_helper"
_SCRIPTS_ROOT = Path(__file__).resolve().parent.parent
_FMT = "%(asctime)s %(levelname)s [%(fileinfo)s:%(lineno)d] %(message)s"
_DATEFMT = "%Y-%m-%d %H:%M:%S"


def ensure_utf8_stdio() -> None:
    """Force UTF-8 on stdout/stderr so CLI capture layers decode Chinese correctly."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def init_logging(level: str = "INFO") -> logging.Logger:
    """Configure meeting_helper logger with vLLM-style colored console output."""
    ensure_utf8_stdio()
    logger = logging.getLogger(_LOGGER_NAME)
    level_upper = level.upper()
    logger.setLevel(level_upper)

    if getattr(logger, "_meeting_helper_logging_setup_done", False):
        return logger

    handler = logging.StreamHandler()
    handler.setLevel(level_upper)
    handler.setFormatter(
        ColoredFormatter(
            _FMT,
            datefmt=_DATEFMT,
            use_relpath=(level_upper == "DEBUG"),
            root_dir=_SCRIPTS_ROOT,
        )
    )
    logger.addHandler(handler)
    logger.propagate = False
    setattr(logger, "_meeting_helper_logging_setup_done", True)
    return logger
