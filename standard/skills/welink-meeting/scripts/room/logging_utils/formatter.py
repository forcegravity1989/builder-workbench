"""Logging formatters adapted from vLLM (no vllm dependency)."""

import logging
from pathlib import Path


class NewLineFormatter(logging.Formatter):
    """Adds logging prefix to newlines to align multi-line messages."""

    def __init__(
        self,
        fmt: str,
        datefmt: str | None = None,
        style: str = "%",
        *,
        use_relpath: bool = False,
        root_dir: Path | None = None,
    ):
        super().__init__(fmt, datefmt, style)
        self.use_relpath = use_relpath
        self.root_dir = root_dir

    def format(self, record: logging.LogRecord) -> str:
        def shrink_path(relpath: Path) -> str:
            parts = list(relpath.parts)
            new_parts: list[str] = []
            if parts and parts[0] == "vllm":
                parts = parts[1:]
            if parts and parts[0] == "v1":
                new_parts += parts[:2]
                parts = parts[2:]
            elif parts:
                new_parts += parts[:1]
                parts = parts[1:]
            if len(parts) > 2:
                new_parts += ["..."] + parts[-2:]
            else:
                new_parts += parts
            return "/".join(new_parts)

        if self.use_relpath and self.root_dir is not None:
            abs_path = getattr(record, "pathname", None)
            if abs_path:
                try:
                    relpath = Path(abs_path).resolve().relative_to(self.root_dir)
                except Exception:
                    relpath = Path(record.filename)
            else:
                relpath = Path(record.filename)
            record.fileinfo = shrink_path(relpath)
        else:
            record.fileinfo = record.filename

        msg = super().format(record)
        if record.message != "":
            parts = msg.split(record.message)
            msg = msg.replace("\n", "\r\n" + parts[0])
        return msg


class ColoredFormatter(NewLineFormatter):
    """Adds ANSI color codes to log levels for terminal output."""

    COLORS = {
        "DEBUG": "\033[37m",
        "INFO": "\033[32m",
        "WARNING": "\033[33m",
        "ERROR": "\033[31m",
        "CRITICAL": "\033[35m",
    }
    GREY = "\033[90m"
    RESET = "\033[0m"

    def __init__(
        self,
        fmt: str,
        datefmt: str | None = None,
        style: str = "%",
        *,
        use_relpath: bool = False,
        root_dir: Path | None = None,
    ):
        if fmt:
            fmt = fmt.replace("%(asctime)s", f"{self.GREY}%(asctime)s{self.RESET}")
            fmt = fmt.replace(
                "[%(fileinfo)s:%(lineno)d]",
                f"{self.GREY}[%(fileinfo)s:%(lineno)d]{self.RESET}",
            )
        super().__init__(
            fmt, datefmt, style, use_relpath=use_relpath, root_dir=root_dir
        )

    def format(self, record: logging.LogRecord) -> str:
        orig_levelname = record.levelname
        if (color_code := self.COLORS.get(record.levelname)) is not None:
            record.levelname = f"{color_code}{record.levelname}{self.RESET}"
        msg = super().format(record)
        record.levelname = orig_levelname
        return msg
