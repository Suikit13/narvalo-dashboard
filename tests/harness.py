"""Serveur de test isolé : dossiers temporaires, aucun dossier de jeu, aucune analyse ni processus réel."""
import http.client
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import server

PUBLIC = "demo.tunnelmole.net"


class ServerCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = root = Path(tmp.name)
        data = root / "assets" / "data"
        saves = root / "data" / "saves"
        data.mkdir(parents=True)
        saves.mkdir(parents=True)
        (data / "dashboard-data.json").write_text('{"secret": 1}', encoding="utf-8")
        (root / "assets" / "app.js").write_text("ok", encoding="utf-8")
        self.patch(ROOT=root, ACTIVE_JS=data / "dashboard-data.js", ACTIVE_JSON=data / "dashboard-data.json",
                   SAVES_DIR=saves, FAILED_DIR=saves / "_failed", SERVER_LOG=saves / "server.log",
                   INDEX_FILE=saves / "index.json", CACHE_DIR=root / "data" / "cache",
                   CONFIG_FILE=root / "data" / "config.json", REMOTES_FILE=root / "data" / "remotes.json",
                   ACCOUNTS_FILE=root / "data" / "accounts.json", SESSIONS={},
                   STATE={"generation": 0, "extracting": None, "error": None, "message": ""},
                   default_saves_dir=lambda: None,
                   run_extraction=mock.Mock(side_effect=AssertionError("analyse réelle")))
        popen = mock.patch.object(server.subprocess, "Popen", side_effect=AssertionError("processus réel"))
        popen.start()
        self.addCleanup(popen.stop)
        self.httpd = server.DashboardServer(("127.0.0.1", 0), server.DashboardHandler)
        self.addCleanup(self.httpd.server_close)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.shutdown)

    def patch(self, **values):
        p = mock.patch.multiple(server, **values)
        p.start()
        self.addCleanup(p.stop)

    def request(self, method, path, host="localhost", body=None, cookie=None, headers=None):
        headers = {"Host": host, **(headers or {})}
        if cookie:
            headers["Cookie"] = cookie
        conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=10)
        self.addCleanup(conn.close)
        conn.request(method, path, json.dumps(body) if body else None, headers)
        res = conn.getresponse()
        return res.status, res.read(), (res.getheader("Set-Cookie") or "").split(";")[0]

    def register(self, name, host="localhost"):
        return self.request("POST", "/api/auth/register", host, {"username": name, "password": "test"})
