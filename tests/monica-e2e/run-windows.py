"""Launch the repository's verification command on a private Windows desktop."""
import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
import json
import os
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


def select_cases(cases, selectors):
    """Use an explicit case ID for multi-process, long or dedicated desktop checks."""
    selected = {} if selectors else dict.fromkeys(case["id"] for case in cases)
    for selector in selectors:
        matches = [case["id"] for case in cases
                   if selector in (case["id"], Path(case["file"]).parts[0])
                   or any(point.split("/")[0] == selector for point in case["points"])]
        if not matches:
            raise SystemExit(f"没有匹配的用例，检查编号或业务域：{selector}")
        selected.update(dict.fromkeys(matches))
    network = {case["id"] for case in cases if case["环境"] == "企业网络专机"}
    authorized = {
        "M117-04": ("MONICA_E2E_CURSOR_TEST", "authorized-resigned-network"),
        "M140-03": ("MONICA_E2E_W3_TEST", "authorized-pair"),
        "M106-02": ("MONICA_E2E_REVIEW_TEST", "authorized-two-machines"),
    }
    if (network | set(authorized)).intersection(selectors):
        case = selectors[0]
        if len(selectors) != 1 or case not in authorized or os.environ.get("MONICA_E2E_CASE") != case:
            raise SystemExit("联网验证只能在授权专机单独运行，见专项验证 README。")
        key, value = authorized[case]
        if os.environ.get(key) != value:
            raise SystemExit(f"{case} 缺少对应的专机授权设置，见专项验证 README。")
    scripts = {case["id"] for case in cases if case["环境"] == "普通脚本"}
    if scripts.intersection(selected):
        print("普通脚本请通过 script.config.ts 独立运行：" + ", ".join(sorted(scripts.intersection(selected))), flush=True)
        if scripts.intersection(selectors) or "scripts" in selectors:
            raise SystemExit("请分开指定普通脚本和真机用例")
        selected = {key: None for key in selected if key not in scripts}
    installed = {case["id"] for case in cases if case["环境"] in ("隔离安装版", "离线命令行专机")}
    if installed.intersection(selectors) or "isolated" in selectors:
        raise SystemExit("此用例使用独立测试机和 isolated.config.ts")
    if installed.intersection(selected):
        print("仅限断网虚拟机，已省略断网专机用例 " + ", ".join(sorted(installed.intersection(selected))), flush=True)
    selected = {key: None for key in selected if key not in installed}
    paired = {case["id"] for case in cases if case["环境"] in ("本机双进程", "本机三进程")} | {"M106-02"}
    long_running = {case["id"] for case in cases if case["环境"] == "自然到期"}
    dedicated = {case["id"] for case in cases if case["环境"] in ("专用剪贴板", "本机克隆", "企业网络专机")}
    special = paired | long_running | dedicated
    explicit = special.intersection(selectors)
    omitted = special.intersection(selected) - explicit
    if omitted:
        print("未启用多进程、自然到期或专用环境用例，请单独指定 " + ", ".join(sorted(omitted)), flush=True)
    ids = [case for case in selected if case not in omitted]
    if not ids:
        raise SystemExit("没有匹配的默认用例")
    return "(?:" + "|".join(map(re.escape, ids)) + ") · ", bool(explicit & paired)


def run():
    sys.stderr.reconfigure(encoding="utf-8")
    root = Path(__file__).resolve().parents[2]
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js unavailable")
    args = [node, ".claude/skills/workbench-start/scripts/run-bw-verification.mjs",
            "--root", ".", "--config", "tests/monica-e2e/playwright.config.ts"]
    subprocess.run([node, "tests/monica-e2e/inventory.mjs"], cwd=root, check=True)
    inventory = root / ".bw/runtime/verification/monica-e2e/inventory.json"
    cases = json.loads(inventory.read_text(encoding="utf-8"))
    pattern, paired = select_cases(cases, sys.argv[1:])
    os.environ["MONICA_E2E_PAIRED"] = "1" if paired else "0"
    os.environ["MONICA_E2E_EXPIRY"] = "1" if any(
        case["环境"] == "自然到期" and case["id"] in sys.argv[1:] for case in cases
    ) else "0"
    args.extend(["--grep", pattern])
    user = c.WinDLL("user32", use_last_error=True)
    kernel = c.WinDLL("kernel32", use_last_error=True)
    user.CreateDesktopW.restype = w.HANDLE
    name = "MonicaE2E" + uuid.uuid4().hex
    desktop = user.CreateDesktopW(name, None, None, 0, 0xF01FF, None)
    if not desktop:
        raise c.WinError(c.get_last_error())
    try:
        os.environ["MONICA_E2E_PRIVATE_DESKTOP"] = "1"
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
