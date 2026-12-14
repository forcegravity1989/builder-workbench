"""Build the Windows x64 headless optimizer using the reviewed upstream commit."""

from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
UPSTREAM = "https://github.com/qzz1008-glitch/codex-request-optimizer.git"
REVISION = "d9fa3ad908a28727676c43525bcb9d6c9470440b"


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def main():
    if sys.platform != "win32" or sys.version_info[:2] != (3, 12):
        raise SystemExit("The optimizer build needs 64-bit Windows Python 3.12")
    with tempfile.TemporaryDirectory(prefix="monica-codex-build-") as temp:
        work = Path(temp)
        source = work / "upstream"
        run("git", "init", "-q", str(source))
        run("git", "-C", str(source), "fetch", "--depth=1", UPSTREAM, REVISION)
        run("git", "-C", str(source), "-c", "core.autocrlf=false", "checkout", "-q", "--detach", REVISION)
        run("git", "-C", str(source), "apply", str(ROOT / "upstream.patch"))
        package = source / "packet_inspector"
        relay = package / "server.py"
        text = relay.read_text(encoding="utf8")
        trigger = "trigger_size = usage_trigger_size(body, dict(self.headers.items()), self.command, suffix, len(outbound_body), budget)"
        if text.count(trigger) != 1:
            raise RuntimeError("Review the upstream usage trigger before updating the pin")
        route = 'upstream = route["upstream"]'
        if text.count(route) != 1:
            raise RuntimeError("Review upstream per-request route selection before updating the pin")
        diagnose = "        packet_id = None\n        capture_meta = {}"
        update = "        def update(**fields):"
        send = "            response = open_attempt(0, UPSTREAM_READ_TIMEOUT_SECONDS)"
        if any(text.count(anchor) != 1 for anchor in (diagnose, update, send)):
            raise RuntimeError("Review diagnostics hooks before updating the pin")
        relay.write_text(text.replace(trigger, trigger + " if budget == DEFAULT_BUDGET_BYTES else None").replace(
            route, "upstream = self.server.source_upstream(route)").replace(
            diagnose, "        self.begin_monica_diagnostics(body, writes_responses, response_path, image_worker, prefix)\n" + diagnose).replace(
            update, update + "\n            self.update_monica_diagnostics(fields)").replace(
            send, "            update(monica_next_hop_bytes=len(outbound_body))\n" + send), encoding="utf8")
        providers = package / "providers.py"
        text = providers.read_text(encoding="utf8")
        get_applied = 'present, value = _get(data, record["keys"])'
        if text.count(get_applied) != 1:
            raise RuntimeError("Review provider restoration before updating the pin")
        original_id = "        standardize(document, data, parent, original_upstream, native, primary=path == primary, excluded=excluded)"
        if text.count(original_id) != 1:
            raise RuntimeError("Review upstream provider identity handling before updating the pin")
        text = text.replace(original_id, "        # Monica changes routes without changing Codex account/provider identities.")
        providers.write_text(text.replace(get_applied, get_applied.replace("_get(data,", "_get(document,")), encoding="utf8")
        for name in ("isolated_image_tool.ps1", "compress_image.ps1"):
            if (package / name).read_bytes().replace(b"\r\n", b"\n") != (ROOT / name).read_bytes().replace(b"\r\n", b"\n"):
                raise RuntimeError(f"Pinned upstream differs from reviewed resource: {name}")
        run(sys.executable, "-m", "venv", str(work / "venv"))
        python = work / "venv/Scripts/python.exe"
        run(python, "-m", "pip", "install", "-r", str(source / "requirements-dev.txt"))
        run(python, "-m", "PyInstaller", "--clean", "--noconfirm", "--onefile", "--console",
            "--noupx", "--name", "monica-codex-optimizer", "--paths", str(source),
            "--collect-submodules", "zstandard", "--hidden-import", "zstandard.backend_c",
            "--exclude-module", "webview", "--exclude-module", "tkinter",
            # These three source assets are read eagerly by upstream remote_control
            # when importing server.py, including on the Windows-only relay path.
            "--add-data", f"{package / 'image_names.py'};packet_inspector",
            "--add-data", f"{package / 'linux_image_control.py'};packet_inspector",
            "--add-data", f"{package / 'provider_migration_worker.py'};packet_inspector",
            "--add-data", f"{package / 'update_channel.json'};packet_inspector",
            "--add-data", f"{ROOT / 'isolated_image_tool.ps1'};packet_inspector",
            "--add-data", f"{ROOT / 'compress_image.ps1'};packet_inspector",
            "--add-data", f"{ROOT / 'LICENSE'};licenses/upstream",
            str(ROOT / "optimizer.py"), cwd=work)
        output = ROOT / "bin"
        output.mkdir(exist_ok=True)
        shutil.copy2(work / "dist/monica-codex-optimizer.exe", output)
        manifest_code = (
            "import importlib.metadata as m,pathlib,sys;"
            "print((pathlib.Path(sys.base_prefix)/'LICENSE.txt').read_text(encoding='utf8'));"
            "[(print(d.metadata['Name'], d.version),print(d.locate_file(f).read_text(encoding='utf8',"
            "errors='replace'))) for d in m.distributions() for f in (d.files or []) if "
            "('.dist-info/' in f.as_posix() and ('license' in f.name.lower() or 'copying' in f.name.lower()))]"
        )
        with (output / "THIRD_PARTY_NOTICES.txt").open("w", encoding="utf8") as stream:
            run(python, "-X", "utf8", "-c", manifest_code, stdout=stream)
        print(output)


if __name__ == "__main__":
    main()
