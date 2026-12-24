"""Launch the repository's verification command on a private Windows desktop."""
import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
import json
import re
import shutil
import subprocess
import sys
import uuid


class StartupInfo(c.Structure):
    _fields_ = [
        ("cb", w.DWORD), ("reserved", w.LPWSTR), ("desktop", w.LPWSTR),
        ("title", w.LPWSTR), ("window", w.DWORD * 8), ("show", w.WORD),
        ("size", w.WORD), ("data", c.c_void_p), ("streams", w.HANDLE * 3)
    ]


class ProcessInfo(c.Structure):
    _fields_ = [("process", w.HANDLE), ("thread", w.HANDLE),
                ("pid", w.DWORD), ("tid", w.DWORD)]


def run():
    sys.stderr.reconfigure(encoding="utf-8")
    root = Path(__file__).resolve().parents[2]
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js unavailable")
    args = [node, ".claude/skills/workbench-start/scripts/run-bw-verification.mjs",
            "--root", ".", "--config", "tests/monica-e2e/playwright.config.ts"]
    if len(sys.argv) > 2:
        raise SystemExit("Usage: python tests/monica-e2e/run-windows.py [case-id|matrix-id|domain]")
    subprocess.run([node, "tests/monica-e2e/inventory.mjs"], cwd=root, check=True)
    if len(sys.argv) == 2:
        selector = sys.argv[1]
        inventory = root / ".bw/runtime/verification/monica-e2e/inventory.json"
        cases = json.loads(inventory.read_text(encoding="utf-8"))
        ids = [case["id"] for case in cases if selector in (
            case["id"], case["id"].split("-")[0], Path(case["file"]).parts[0])]
        if not ids:
            raise SystemExit("没有匹配的用例，检查编号或业务域")
        args.extend(["--grep", "(?:" + "|".join(map(re.escape, ids)) + ") · "])
    user = c.WinDLL("user32", use_last_error=True)
    kernel = c.WinDLL("kernel32", use_last_error=True)
    user.CreateDesktopW.restype = w.HANDLE
    name = "MonicaE2E" + uuid.uuid4().hex
    desktop = user.CreateDesktopW(name, None, None, 0, 0xF01FF, None)
    if not desktop:
        raise c.WinError(c.get_last_error())
    try:
        startup = StartupInfo(cb=c.sizeof(StartupInfo), desktop=name)
        child = ProcessInfo()
        command = c.create_unicode_buffer(subprocess.list2cmdline(args))
        if not kernel.CreateProcessW(node, command, None, None, True, 0, None,
                                     str(root), c.byref(startup), c.byref(child)):
            raise c.WinError(c.get_last_error())
        process = w.HANDLE(child.process)
        kernel.CloseHandle(w.HANDLE(child.thread))
        try:
            code = w.DWORD()
            if kernel.WaitForSingleObject(process, -1) != 0:
                raise c.WinError(c.get_last_error())
            if not kernel.GetExitCodeProcess(process, c.byref(code)):
                raise c.WinError(c.get_last_error())
            return code.value
        finally:
            kernel.CloseHandle(process)
    finally:
        user.CloseDesktop(w.HANDLE(desktop))


if __name__ == "__main__":
    sys.exit(run())
