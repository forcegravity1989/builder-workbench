"""Per-user controller for the headless Windows Codex relay."""
import argparse
import errno
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import time

from packet_inspector.locking import file_lock
from optimizer_windows import clear_uninstall, run_at_login, uninstall_requested

DEFAULTS = {"enabled": False, "budgetBytes": 1_000_000, "isolatedVision": True}


def atomic_json(path, value):
    stage = path.with_suffix(".new")
    stage.write_text(json.dumps(value), encoding="utf8")
    os.replace(stage, path)


def read_manifest(path, config):
    if not path.exists():
        return None
    state = json.loads(path.read_text(encoding="utf8"))
    if Path(state["config"]).resolve() != config:
        raise RuntimeError("优化器数据目录已用于其他 Codex 配置。")
    return state


def signature(key, nonce, body):
    return hmac.new(key.encode(), nonce.encode() + b":" + body, hashlib.sha256).hexdigest()


class Retiring(RuntimeError):
    pass


def control(state, op, patch=None, *, relaunch=False, with_build=False):
    nonce = secrets.token_hex(16)
    item = {"op": op, "patch": patch, "relaunch": relaunch, "timestamp": time.time()}
    if op == "sharing":
        item["request"] = {"action": "read"}
    if op == "apply" and os.environ.get("CODEX_CLI_PATH"):
        item["cli"] = os.environ["CODEX_CLI_PATH"]
    body = json.dumps(item).encode()
    connection = http.client.HTTPConnection("127.0.0.1", state["port"], timeout=90)
    try:
        connection.request("POST", "/monica-control", body=body, headers={
            "X-Monica-Nonce": nonce, "X-Monica-Mac": signature(state["key"], nonce, body)})
        response = connection.getresponse()
        payload = response.read(1_048_576 if op == "sharing" else 8192)
        if response.status != 200 or not hmac.compare_digest(
                signature(state["key"], nonce + "-reply", payload), response.getheader("X-Monica-Mac", "")):
            raise RuntimeError("优化器入口被其他服务占用。")
        value = json.loads(payload)
        if "error" in value:
            raise RuntimeError(value["error"])
        if with_build and value.get("retiring"):
            raise Retiring("优化器正在完成已有请求并切换，请稍后重试。")
        return (value["result"], value["build"]) if with_build else value["result"]
    finally:
        connection.close()


def installed_command(directory):
    source = Path(sys.executable)
    with source.open("rb") as stream:
        tag = hashlib.file_digest(stream, "sha256").hexdigest()
    target = directory / "bin" / tag / source.name
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        staging = target.with_suffix(".new")
        shutil.copyfile(source, staging)
        os.replace(staging, target)
    with target.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != tag:
            raise RuntimeError("优化器程序校验失败。")
    return target


def command_line(executable, directory):
    # Keep config paths and the control token out of the Run value.
    return [str(executable), "serve", "--data-dir", str(directory)]


def ensure_running(state, directory, executable):
    try:
        return control(state, "get", with_build=True)
    except ConnectionRefusedError:
        pass
    # Detached PyInstaller children must unpack independently of the short-lived controller.
    child = subprocess.Popen(command_line(executable, directory),
                             env={**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"},
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP,
                             close_fds=True, cwd=directory)
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        try:
            return control(state, "get", with_build=True)
        except ConnectionRefusedError:
            if child.poll() is not None:
                break
            time.sleep(0.15)
    raise RuntimeError("本机优化服务未能启动，请检查端口和组件。")


def occupied_port(exc):
    return exc.errno in {errno.EADDRINUSE, errno.EACCES} or getattr(exc, "winerror", 0) in {10048, 10013}


def service(directory):
    from optimizer_service import MonicaServer
    state = json.loads((directory / "controller.json").read_text(encoding="utf8"))
    restart = False
    with file_lock(directory / "running.lock", blocking=False):
        try:
            server = MonicaServer(("127.0.0.1", state["port"]), directory, Path(state["config"]), state["key"])
        except OSError as exc:
            if occupied_port(exc):
                restore_offline(directory, Path(state["config"]))
            raise
        try:
            server.serve_forever(poll_interval=.3)
        finally:
            server.server_close()
            restart = server.relaunch
    if restart:
        executable = Path((directory / "next-program").read_text(encoding="utf8"))
        if executable.parent.parent != directory / "bin" or executable.name != Path(sys.executable).name:
            raise RuntimeError("无效的优化器升级路径。")
        subprocess.Popen(command_line(executable, directory), cwd=directory,
                         env={**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"},
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)


def preferences(directory):
    settings = directory / "settings.json"
    if not settings.exists():
        return dict(DEFAULTS)
    saved = json.loads(settings.read_text(encoding="utf8"))
    return {**DEFAULTS, "budgetBytes": saved.get("budget_bytes", DEFAULTS["budgetBytes"]),
            "isolatedVision": saved.get("monica_vision_preference", True)}


def restore_offline(directory, config, *, clear_choices=False):
    from contextlib import nullcontext
    from packet_inspector.config_link import ConfigLink
    from packet_inspector.image_config import ImageToolConfig
    from packet_inspector.sharing_config import SharedProvider

    link = ConfigLink(config, directory / "codex-link.json")
    SharedProvider(link, directory / "sharing-provider.json").restore()
    image = ImageToolConfig(link, directory, lambda: "")
    change = image.change("native") if image.mode() != "native" else nullcontext()
    with change:
        if link._state():
            link.restore()
    settings = directory / "settings.json"
    if settings.exists():
        value = json.loads(settings.read_text(encoding="utf8"))
        if clear_choices:
            value["monica_sharing"] = {}
        value.update(auto_detect_providers=False, image_analysis_mode="native", image_isolation_enabled=False)
        atomic_json(settings, value)
    run_at_login(directory, None, False)
    return preferences(directory)


def stage_sharing(directory, state):
    # Only a running legacy build knows which saved credentials were selected.
    path = directory / "sharing-upgrade.json"
    path.unlink(missing_ok=True)
    settings = json.loads((directory / "settings.json").read_text(encoding="utf8"))
    if "monica_sharing" in settings:
        return
    try:
        status = control(state, "sharing")
    except (RuntimeError, OSError, http.client.HTTPException):
        return  # Builds predating LAN sharing have no such operation.
    # Legacy status cannot prove which account authorized publishing a link.
    active = status.get("active") if isinstance(status, dict) else None
    if isinstance(active, dict):
        atomic_json(path, {kind: active.get(kind) for kind in ("quota", "exit")})


def controller(args):
    directory = args.data_dir.resolve()
    config = args.config.resolve()
    patch = {key: value for key, value in (
        ("enabled", args.enabled), ("budgetBytes", args.budget_bytes),
        ("isolatedVision", args.isolated_vision)) if value is not None}
    if "budgetBytes" in patch and not 50_001 <= patch["budgetBytes"] <= 134_217_728:
        raise RuntimeError("请求上限超出有效范围。")
    if args.command == "get" and patch:
        raise RuntimeError("读取状态不接受写入参数。")
    with file_lock(directory / "control.lock"):
        manifest = directory / "controller.json"
        state = read_manifest(manifest, config)
        if not state and args.command == "get":
            return dict(DEFAULTS)
        if not state and patch.get("enabled") is not True:
            return preferences(directory)
        if not state:
            with socket.socket() as test:
                test.bind(("127.0.0.1", 0))
                port = test.getsockname()[1]
            state = {"config": str(config), "port": port, "key": secrets.token_hex(32)}
            atomic_json(manifest, state)
        if args.command == "get":
            try:
                with file_lock(directory / "running.lock", blocking=False):
                    with socket.socket() as probe:
                        probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                        try:
                            probe.bind(("127.0.0.1", state["port"]))
                        except OSError as exc:
                            if not occupied_port(exc):
                                raise
                            return restore_offline(directory, config)
            except BlockingIOError:
                pass
        if patch == {"enabled": False}:
            try:
                with file_lock(directory / "running.lock", blocking=False):
                    return restore_offline(directory, config, clear_choices=True)
            except BlockingIOError:
                pass  # Our live service still owns the files; let its control lock serialize the edit.
        if patch.get("enabled") is True:
            clear_uninstall()
        deadline = time.monotonic() + 10
        while True:
            try:
                live = control(state, "get", with_build=True)
                break
            except (ConnectionRefusedError, ConnectionResetError, http.client.RemoteDisconnected):
                live = None
                break
            except Retiring:
                if time.monotonic() > deadline:
                    raise
                time.sleep(.15)
        if not live and patch.get("enabled") is not True:
            prefs = preferences(directory)
            settings_path = directory / "settings.json"
            if not settings_path.exists() or not json.loads(settings_path.read_text(encoding="utf8")).get("auto_detect_providers"):
                return prefs
        executable = installed_command(directory)
        previous, build = live if live else ensure_running(state, directory, executable)
        if build != executable.parent.name:
            if previous["enabled"]:
                run_at_login(directory, executable, True)
            staged = directory / "next-program.new"
            staged.write_text(str(executable), encoding="utf8")
            staged.replace(directory / "next-program")
            if previous["enabled"]:
                stage_sharing(directory, state)
            try:
                control(state, "retire", relaunch=True)
            except Exception:
                (directory / "sharing-upgrade.json").unlink(missing_ok=True)
                raise
            if args.command != "get":
                raise RuntimeError("优化器正在完成已有请求并升级，请稍后重试。")
        if args.command == "get":
            return previous
        desired = {**previous, **patch}
        if desired["enabled"]:
            run_at_login(directory, executable, True)
        try:
            result = control(state, "apply", patch)
        except Exception:
            if not previous["enabled"]:
                run_at_login(directory, executable, False)
                if not control(state, "get")["enabled"]:
                    control(state, "retire")
            raise
        if not result["enabled"]:
            run_at_login(directory, executable, False)
            control(state, "retire")
        return result


def boolean(value):
    if value not in {"true", "false"}:
        raise argparse.ArgumentTypeError("expected true or false")
    return value == "true"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("get", "apply", "serve"))
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--config", type=Path)
    parser.add_argument("--enabled", type=boolean)
    parser.add_argument("--isolated-vision", type=boolean)
    parser.add_argument("--budget-bytes", type=int)
    args = parser.parse_args()
    if args.command == "serve":
        try:
            service(args.data_dir.resolve())
        except Exception as exc:
            import traceback
            # Record only code locations/types; auth/config strings and request bodies
            # never belong in startup diagnostics.
            frames = traceback.extract_tb(exc.__traceback__)
            note = {"type": type(exc).__name__, "frames": [f"{Path(f.filename).name}:{f.lineno}" for f in frames[-8:]]}
            if isinstance(exc, ModuleNotFoundError):
                note["module"] = exc.name
            atomic_json(args.data_dir / "startup-failure.json", note)
            raise
    elif args.config:
        print(json.dumps(controller(args), separators=(",", ":")))
    else:
        parser.error("--config is required")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, ValueError) as exc:
        # The control plane only emits curated messages; filesystem and parser
        # exceptions can include paths or configuration content.
        message = str(exc) if type(exc) is RuntimeError else "无法读取或应用 Codex 请求优化设置。"
        sys.stderr.buffer.write((message + "\n").encode("utf8"))
        raise SystemExit(1)
