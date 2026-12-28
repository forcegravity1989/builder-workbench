"""Exercise two isolated Windows profiles against the patched, pinned optimizer."""
import http.client
import io
import json
from email.message import Message
from urllib.parse import urlsplit
from urllib.response import addinfourl
import os
import secrets
import socket
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request

from packet_inspector.sharing import CLIENT_HEADER, MachineSharingRole

from optimizer import stage_sharing
from optimizer_service import MonicaServer
from optimizer_sharing import sharing_control


def port():
    with socket.socket() as sock:
        sock.bind(("", 0))
        return sock.getsockname()[1]


def start(home):
    home.mkdir(exist_ok=True)
    config = home / "config.toml"
    first = not config.exists()
    if first:
        config.write_text('openai_base_url = "https://api.openai.com/v1"\n')
        (home / "port").write_text(str(port()))
    server = MonicaServer(("127.0.0.1", int((home / "port").read_text())), home, config, "test")
    if first:
        server.apply({"enabled": True, "isolatedVision": False})
        server.save_settings({**server.settings, "sharing_port": port(), "egress_port": port()})
    assert server.snapshot()["enabled"]
    return server


def probe(peer):
    remote = peer.sharing.remote
    request = Request(remote["upstream"] + "/status", headers={
        "Authorization": "Bearer " + remote["token"], CLIENT_HEADER: peer.sharing.vault.client_id})
    with remote["opener"].open(request, timeout=3) as response:
        assert response.status == 200
    peer.egress.outgoing(own_request=True).refresh_status()


def post(peer):
    worker = threading.Thread(target=peer.serve_forever, daemon=True)
    worker.start()
    conn = http.client.HTTPConnection("127.0.0.1", peer.port, timeout=12)
    try:
        conn.request("POST", urlsplit(peer.sharing.client_endpoint).path + "/responses",
                     json.dumps({"model": "gpt-5", "input": "test"}), {"Content-Type": "application/json"})
        response = conn.getresponse()
        return response.status, response.read()
    finally:
        conn.close()
        peer.shutdown()
        worker.join()


def upgrade(server):
    home = server.data_dir
    server.save_settings({k: v for k, v in server.settings.items() if k != "monica_sharing"})
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        stage_sharing(home, {"port": server.port, "key": "test"})
        assert (home / "sharing-upgrade.json").exists()
    finally:
        server.shutdown()
        worker.join()
        server.server_close()


def run(root):
    host, peer = start(root / "host"), start(root / "peer")
    links = {}
    for kind in ("quota", "exit"):
        links[kind] = sharing_control(host, dict(action="issue", kind=kind, label=kind, budget=1))["link"]
        active = sharing_control(peer, dict(action="use", kind=kind, link=links[kind]))["active"]
    probe(peer)
    upgrade(peer)
    upgrade(host)
    with patch("sharing_resume.pinned_opener", side_effect=AssertionError("startup probe")):
        peer = start(root / "peer")
    assert not any(link in json.dumps(peer.settings) for link in links.values())
    assert peer.sharing.remote["credential_id"] == active["quota"]
    assert peer.egress.peer_id == active["exit"]
    assert post(peer)[0] >= 500
    try:
        probe(peer)
    except OSError:
        pass
    else:
        raise AssertionError("offline host accepted request")
    host = start(root / "host")
    assert not host.sharing.listener and not host.egress.listener
    for row in host.sharing.vault.rows():
        assert sharing_control(host, dict(action="copy", id=row["id"]))["link"] == links[row["kind"]]
    host.server_close()
    with patch("packet_inspector.sharing.NativeAuthorization") as changed:
        changed.return_value.credentials.return_value = {"identity": "other", "mode": "apikey"}
        host = start(root / "host")
        assert not host.sharing.listener
        host.server_close()
    host = start(root / "host")
    with patch.object(host.egress, "outgoing") as outgoing:
        headers = Message()
        headers["Content-Type"] = "application/json"
        body = b'{"id":"fixture"}'
        headers["Content-Length"] = str(len(body))
        outgoing.return_value.open.return_value = addinfourl(io.BytesIO(body), headers, "https://fixture", 200)
        result = post(peer)
        assert result == (200, body), result
        outgoing.return_value.open.assert_called_once()
    probe(peer)
    for row in host.sharing.vault.rows():
        assert links[row["kind"]] == (host.sharing if row["kind"] == "quota" else host.egress).credential_link(row["id"])
    peer.server_close()
    peer = start(root / "peer")
    probe(peer)
    for server in (peer, host):
        server.apply({"enabled": False}, uninstall=True)
        server.server_close()

    def reinstall(name):
        home = root / name
        server = MonicaServer(("127.0.0.1", int((home / "port").read_text())), home, home / "config.toml", "test")
        assert not server.snapshot()["enabled"]
        server.apply({"enabled": True})
        return server

    peer, host = reinstall("peer"), reinstall("host")
    probe(peer)
    peer.server_close()
    with patch("sharing_resume.restore_quota", side_effect=OSError("locked vault")):
        peer = start(root / "peer")
    assert peer.sharing_errors == {"quota"}
    assert post(peer)[0] == 503
    assert sharing_control(peer, dict(action="read"))["active"] == active
    sharing_control(peer, dict(action="local", kind="quota"))
    assert not peer.sharing_errors
    sharing_control(peer, dict(action="forget", id=active["exit"]))
    peer.server_close()
    peer = start(root / "peer")
    assert not peer.sharing.remote and not peer.egress.peer_id
    sharing_control(peer, dict(action="use", kind="quota", id=active["quota"]))
    peer.apply({"enabled": False})
    peer.server_close()
    peer = reinstall("peer")
    assert not peer.sharing.remote
    for row in host.sharing.vault.rows():
        if not row.get("internal"):
            sharing_control(host, dict(action="forget", id=row["id"]))
    host.server_close()
    host = start(root / "host")
    assert not host.sharing.listener and not host.egress.listener
    peer.server_close()
    host.server_close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"CODEX_HOME": tmp, "HOME": tmp}), \
            patch("optimizer_service.uninstall_requested", return_value=False), \
            patch("packet_inspector.sharing.MachineSharingRole", side_effect=lambda: MachineSharingRole(secrets.token_hex())), \
            patch("packet_inspector.sharing.NativeAuthorization") as auth:
        auth.return_value.credentials.return_value = {"identity": "test", "mode": "apikey", "headers": {"Authorization": "Bearer fixture"}}
        run(Path(tmp))
    print("sharing resume OK")
