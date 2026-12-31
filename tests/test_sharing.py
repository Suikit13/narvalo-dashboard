"""Codes de partage, panels et tunnel public."""
import io
import json
import queue
import subprocess
import sys
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from harness import PUBLIC, ServerCase, server

URL = "https://abc.tunnelmole.net"


class FakeTunnel:
    """Processus tmole factice : sa sortie se ferme à l'arrêt."""

    def __init__(self, *lines):
        self.lines = queue.Queue()
        for line in lines:
            self.lines.put(line)
        self.stdout = iter(self.lines.get, None)
        self.terminated = False

    def poll(self):
        return 1 if self.terminated else None

    def terminate(self):
        self.terminated = True
        self.lines.put(None)


class TunnelTest(ServerCase):
    def setUp(self):
        super().setUp()
        self.started = []
        self.health = {"ok": True, "public": True, "instance": server.INSTANCE_ID}
        self.patch(TUNNEL={"proc": None, "url": None}, TUNNEL_WAIT=0.3, TUNNEL_CHECK=0.3, TUNNEL_STOP_DELAY=0.3,
                   kill_with_parent=mock.Mock(),
                   _tmole_path=lambda: self.root / "tmole.exe", _http_json=lambda *a: self.health)
        self.lines = ["Démarrage\n", URL + " is forwarding\n"]

        def popen(*_a, **_k):
            time.sleep(0.05)
            self.started.append(FakeTunnel(*self.lines))
            return self.started[-1]
        p = mock.patch.object(server.subprocess, "Popen", popen)
        p.start()
        self.addCleanup(p.stop)
        self.addCleanup(server.stop_tunnel)
        server.save_config({"follow": "Partie"})
        self.admin = self.register("admin")[2]
        self.user = self.register("user")[2]

    def share(self, action, cookie, host="localhost"):
        status, body, _ = self.request("POST", "/api/share", host, {"action": action}, cookie)
        return status, json.loads(body)

    def assert_closed_after_response(self):
        """La réponse est déjà reçue : le tunnel doit encore tourner, puis s'arrêter."""
        time.sleep(0.1)
        self.assertFalse(self.started[0].terminated)
        end = time.monotonic() + 3
        while not self.started[0].terminated and time.monotonic() < end:
            time.sleep(0.02)
        self.assertTrue(self.started[0].terminated)

    def uid(self, name):
        return next(u["id"] for u in server.load_accounts()["users"] if u["username"] == name)

    def test_health(self):
        local = json.loads(self.request("GET", "/api/health")[1])
        public = json.loads(self.request("GET", "/api/health", PUBLIC)[1])
        self.assertEqual((local["public"], local["root"]), (False, str(self.root)))
        self.assertEqual(public, {"ok": True, "public": True, "instance": server.INSTANCE_ID})

    def test_parallel_requests_start_one_verified_tunnel(self):
        urls = []
        threads = [threading.Thread(target=lambda: urls.append(server.ensure_share_tunnel())) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual((urls, len(self.started)), ([URL] * 4, 1))
        self.assertNotIn("tunnelUrl", server.read_json(server.CONFIG_FILE))
        server.kill_with_parent.assert_called_once_with(self.started[0])

    def test_unverified_or_silent_tunnel_is_stopped(self):
        for health, lines in (({"ok": True, "public": False, "instance": server.INSTANCE_ID}, self.lines),
                              ({"ok": True, "public": True, "instance": "autre"}, self.lines),
                              (["x"], self.lines), (self.health, ["Démarrage\n"])):
            self.health, self.lines = health, lines
            self.assertIsNone(server.ensure_share_tunnel())
            self.assertTrue(self.started[-1].terminated)
            self.assertIsNone(server.TUNNEL["proc"])

    def test_stored_address_is_ignored(self):
        server.write_json(server.CONFIG_FILE, {"follow": "Partie", "tunnelUrl": "https://old.tunnelmole.net"})
        self.assertEqual(server.ensure_share_tunnel(), URL)
        self.assertNotIn("tunnelUrl", server.load_config())

    def test_revoking_last_code_closes_tunnel(self):
        self.share("create", self.admin)
        self.assertEqual(self.share("revoke", self.admin, PUBLIC)[0], 200)
        self.assert_closed_after_response()

    def test_orphan_codes_dropped_at_startup(self):
        def codes():
            server.drop_orphan_codes()
            return sorted(server.load_config()["panelCodes"])
        server.save_config({"follow": "Partie", "shareCode": "C", "panelCodes": {
            "A": {"ownerId": self.uid("user")}, "B": {"ownerId": "local"}, "C": {"ownerId": "u-supprime"}}})
        accounts = server.ACCOUNTS_FILE.read_text(encoding="utf-8")
        for broken in ("{", "[]", '{"users": 1}'):
            server.ACCOUNTS_FILE.write_text(broken, encoding="utf-8")
            self.assertEqual(codes(), ["A", "B", "C"], broken)
        server.ACCOUNTS_FILE.write_text(accounts, encoding="utf-8")
        self.assertEqual(codes(), ["A", "B"])
        self.assertEqual((server.load_config()["shareCode"], server.load_config()["follow"]), (None, "Partie"))

    def test_last_code_closes_tunnel(self):
        self.assertTrue(self.share("create", self.admin)[1]["code"].endswith("@abc.tunnelmole.net"))
        self.share("create", self.user)
        self.share("revoke", self.admin)
        time.sleep(0.6)  # l'arrêt différé de cette révocation est passé : il reste un code
        self.assertFalse(self.started[0].terminated)
        status, _, _ = self.request("POST", "/api/accounts/delete", body={"id": self.uid("user")}, cookie=self.admin)
        self.assertEqual((status, server.load_config()["panelCodes"]), (200, {}))
        self.assert_closed_after_response()

    def test_code_revoked_while_tunnel_opens_stays_revoked(self):
        def health(*_a):
            server._drop_codes([self.uid("admin")])
            return self.health
        with mock.patch.object(server, "_http_json", health):
            self.share("create", self.admin)
        self.assertEqual(server.load_config()["panelCodes"], {})
        self.assertTrue(self.started[0].terminated)

    def test_local_account_only_manages_its_own_code(self):
        code = self.share("create", self.admin)[1]["base"]
        self.assertIsNone(json.loads(self.request("GET", "/api/share", cookie=self.user)[1])["code"])
        self.share("revoke", self.user)
        self.share("create", self.user)
        self.assertIn(code, server.load_config()["panelCodes"])

    def test_legacy_local_code_belongs_to_app_admin(self):
        server.save_config({"follow": "Partie", "shareCode": "NARV-OLD", "shareSession": "Partie"})
        self.share("revoke", self.user)
        self.assertEqual(json.loads(self.request("GET", "/api/share", cookie=self.user)[1])["base"], None)
        self.assertEqual(json.loads(self.request("GET", "/api/share", cookie=self.admin)[1])["base"], "NARV-OLD")
        self.share("revoke", self.admin)
        self.assertEqual(server.load_config()["panelCodes"], {})

    def test_member_removal_requires_own_panel_or_app_admin(self):
        self.register("membre")
        data = server.load_accounts()
        data["users"][2].update(panelRole="user", panelOwner=self.uid("admin"))
        server.save_accounts(data)
        remove = lambda cookie: self.request("POST", "/api/panel/member", body={"id": self.uid("membre")}, cookie=cookie)[0]
        self.assertEqual(remove(self.user), 403)
        self.share("create", self.user)  # administrateur de son propre panel
        self.assertEqual(remove(self.user), 403)
        self.assertEqual(remove(self.admin), 200)

    def test_remotes_require_app_admin(self):
        for method, path in (("GET", "/api/remotes"), ("POST", "/api/remotes"), ("POST", "/api/remote/connect"), ("POST", "/api/remote/preview")):
            body = {"id": "x"} if method == "POST" else None
            self.assertEqual(self.request(method, path, body=body, cookie=self.user)[0], 403, path)
            self.assertEqual(self.request(method, path, PUBLIC, body, self.admin)[0], 403, path)
            self.assertNotEqual(self.request(method, path, body=body, cookie=self.admin)[0], 403, path)


class KillWithParentTest(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "win32", "Windows seulement")
    def test_child_dies_with_killed_parent(self):
        parent = subprocess.Popen([sys.executable, "-B", "-c", (
            "import subprocess, sys, time; import server\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'], stdout=sys.stdout)\n"
            "server.kill_with_parent(child); print('ok', flush=True); time.sleep(30)")],
            cwd=Path(server.__file__).parent, stdout=subprocess.PIPE)
        with parent:
            self.assertEqual(parent.stdout.readline().strip(), b"ok")
            parent.kill()
            # l'enfant garde ce tube ouvert : la fin de lecture prouve qu'il est mort
            start = time.monotonic()
            parent.stdout.read()
            self.assertLess(time.monotonic() - start, 10)


class MainTest(ServerCase):
    def test_startup_cleans_and_shutdown_stops_tunnel(self):
        server.ACTIVE_JS.write_text("alert(1)", encoding="utf-8")
        server.save_config({"panelCodes": {"C": {"ownerId": "u-supprime"}}})
        tunnel, seen = FakeTunnel(), []

        def serve():
            seen.append((server.ACTIVE_JS.read_text(encoding="utf-8"), server.load_config()["panelCodes"]))
            server.TUNNEL["proc"] = tunnel
            raise KeyboardInterrupt
        httpd = mock.Mock()
        httpd.serve_forever.side_effect = serve
        self.patch(bind_servers=mock.Mock(return_value=(httpd, None)), watcher=lambda: None, ACTIVE_PORT=0, FROZEN=False,
                   TUNNEL={"proc": None, "url": None})
        with mock.patch.object(server.atexit, "register") as register, mock.patch("builtins.print"):
            self.assertEqual(server.main(["--port", "1"]), 0)
        self.assertEqual(seen, [('window.DASHBOARD_DATA = {"secret":1};\n', {})])
        self.assertTrue(tunnel.terminated)
        register.assert_called_once_with(server.stop_tunnel)


class TmoleDownloadTest(ServerCase):
    def test_truncated_download_is_refused(self):
        for length, ok in (("10", False), ("4", True)):
            res = io.BytesIO(b"tmol")
            res.headers = {"Content-Length": length}
            with mock.patch.object(server.urllib.request, "urlopen", return_value=res), \
                    mock.patch.object(server, "_tmole_hash_ok", return_value=True):
                path = server._tmole_path()
            self.assertEqual(path is not None, ok)
            self.assertEqual([p.name for p in (self.root / "data").glob("*.exe")], ["tmole.exe"] if ok else [])

    def test_wrong_hash_is_refused(self):
        res = io.BytesIO(b"tmol")
        res.headers = {"Content-Length": "4"}
        with mock.patch.object(server.urllib.request, "urlopen", return_value=res):
            path = server._tmole_path()
        self.assertIsNone(path)
        self.assertEqual(list((self.root / "data").glob("*.exe")), [])


if __name__ == "__main__":
    unittest.main()
