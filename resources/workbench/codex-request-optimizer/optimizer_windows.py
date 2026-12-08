"""User-owned Windows login registration and uninstall intent."""
import hashlib
import os
from pathlib import Path
import subprocess
import winreg

MARKERS = r"Software\Monica\CodexRequestOptimizer"
RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"


def uninstall_requested():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, MARKERS) as key:
            return winreg.QueryValueEx(key, "UninstallRequested")[0] == 1
    except FileNotFoundError:
        return False


def clear_uninstall():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, MARKERS, access=winreg.KEY_SET_VALUE) as key:
            winreg.DeleteValue(key, "UninstallRequested")
    except FileNotFoundError:
        pass


def run_at_login(directory, executable, enabled):
    key_name = "MonicaCodexOptimizer-" + hashlib.sha256(os.path.normcase(str(directory)).encode()).hexdigest()[:16]
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, RUN,
                            access=winreg.KEY_QUERY_VALUE | winreg.KEY_SET_VALUE) as key:
        if enabled:
            # The GUI script host starts the console-subsystem CLI invisibly at login.
            # No shell interpolation of paths. Quotes cannot occur in Windows filenames.
            script = directory / "start.vbs"
            command = subprocess.list2cmdline([str(executable), "serve", "--data-dir", str(directory)])
            data = 'CreateObject("WScript.Shell").Run "' + command.replace('"', '""') + '", 0, False\r\n'
            tmp = script.with_suffix(".new")
            tmp.write_text(data, encoding="utf-16")
            tmp.replace(script)
            script_host = Path(os.environ["SystemRoot"]) / "System32" / "wscript.exe"
            arguments = subprocess.list2cmdline([str(script_host), str(script)])
            winreg.SetValueEx(key, key_name, 0, winreg.REG_SZ, arguments)
        else:
            try:
                winreg.DeleteValue(key, key_name)
            except FileNotFoundError:
                pass
