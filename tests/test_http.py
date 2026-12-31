"""Limites HTTP, comptes, analyses et écoute du port."""
import errno
import json
import socket
import unittest
from unittest import mock

from harness import PUBLIC, ServerCase, server


class HttpTest(ServerCase):
    def setUp(self):
        super().setUp()
        self.patch(LOGIN_FAILURES={}, FAILED_EXTRACTIONS=set())
        sleep = mock.patch("time.sleep")
        sleep.start()
        self.addCleanup(sleep.stop)
        self.admin = self.register("admin")[2]
        self.user = self.register("user")[2]

    def login(self, name, password, host=PUBLIC):
        return self.request("POST", "/api/auth/login", host, {"username": name, "password": password})

    def test_security_headers_on_every_response(self):
        for path in ("/assets/app.js", "/api/health", "/absent"):
            with server.urllib.request.build_opener(type("Any", (server.urllib.request.HTTPErrorProcessor,), {
                    "http_response": lambda self, req, res: res})).open(f"http://127.0.0.1:{self.httpd.server_port}{path}") as res:
                self.assertEqual(res.headers["X-Content-Type-Options"], "nosniff")
                self.assertEqual(res.headers["Content-Security-Policy"],
                                 "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")

    def test_json_body_limit(self):
        self.assertEqual(server.DashboardHandler.timeout, 60)
        big = {"username": "x" * 70_000}
        for path in ("/api/auth/login", "/api/auth/register", "/api/accounts", "/api/share"):
            self.assertEqual(self.request("POST", path, body=big, cookie=self.admin)[0], 413, path)
        self.assertNotEqual(self.request("POST", "/api/import", body=big, cookie=self.admin)[0], 413)

    def test_origin(self):
        def post(origin, host="localhost:8765", **extra):
            return self.request("POST", "/api/auth/logout", host, headers={"Origin": origin, **extra})[0]
        for origin in ("null", "", "https://evil.test", "http://localhost:3000", "https://evil.tunnelmole.net"):
            self.assertEqual(post(origin), 403, origin)
        self.assertEqual(post("http://localhost:8765"), 200)
        self.assertEqual(post("https://" + PUBLIC, PUBLIC), 200)
        self.assertEqual(post("https://" + PUBLIC, "localhost", **{"X-Forwarded-Host": PUBLIC}), 200)
        self.assertEqual(self.request("POST", "/api/auth/logout")[0], 200)

    def test_public_login_throttle(self):
        for _ in range(5):
            self.assertEqual(self.login("user", "faux")[0], 401)
        with mock.patch.object(server, "_check_password", side_effect=AssertionError("PBKDF2 calculé")):
            self.assertEqual(self.login("user", "test")[0], 429)
        self.assertEqual(self.login("admin", "test")[0], 200)
        uid, fails = next(iter(server.LOGIN_FAILURES.items()))
        self.assertGreater(fails["until"], server.time.time() + 20)
        self.assertEqual(self.login("user", "faux", "localhost")[0], 401)
        self.assertEqual(self.login("user", "test", "localhost")[0], 200)
        self.assertNotIn(uid, server.LOGIN_FAILURES)
        self.assertEqual(self.login("user", "test")[0], 200)

    def test_password_change_closes_other_sessions(self):
        ids = {u["username"]: u["id"] for u in server.load_accounts()["users"]}
        other = self.login("admin", "test")[2]
        for name, role in (("user", "user"), ("admin", "app_admin")):
            body = {"id": ids[name], "username": name, "password": "nouveau", "role": role}
            self.assertEqual(self.request("POST", "/api/accounts", body=body, cookie=self.admin)[0], 200)
        logged = [json.loads(self.request("GET", "/api/auth/me", cookie=c)[1])["authenticated"] for c in (self.user, other, self.admin)]
        self.assertEqual(logged, [False, False, True])

    def test_state_requires_login_and_hides_log(self):
        server.STATE["error"] = r"C:\Users\nom"
        self.assertEqual(self.request("GET", "/api/state")[0], 401)
        for host, cookie, raw in (("localhost", self.admin, True), (PUBLIC, self.admin, False), ("localhost", self.user, False)):
            status, body, _ = self.request("GET", "/api/state", host, cookie=cookie)
            self.assertEqual((status, json.loads(body)["error"] == server.STATE["error"]), (200, raw))

    def test_private_files_never_served(self):
        for path in ("/data/accounts.json", "/data/", "/scripts/", "/assets/", "/%64ata/accounts.json", "/assets/../data/accounts.json"):
            for method in ("GET", "HEAD"):
                for host in ("localhost", PUBLIC):
                    self.assertEqual(self.request(method, path, host, cookie=self.admin)[0], 404, path)
        self.assertEqual(self.request("GET", "/assets/app.js")[0], 200)


class ExtractionTest(ServerCase):
    def setUp(self):
        super().setUp()
        self.patch(FAILED_EXTRACTIONS=set())
        folder = self.root / "game"
        folder.mkdir()
        for name in ("A_autosave_0", "A_autosave_1", "B_autosave_0"):
            (folder / f"{name}.sav").write_text("x", encoding="utf-8")
        server.save_config({"savesDir": str(folder), "follow": "A", "panelCodes": {"NARV-1": {"ownerId": "u", "session": "A"}}})
        index = server.ensure_index()
        self.ids = {e["name"]: e["id"] for e in index["saves"]}
        index["active"] = self.ids["A_autosave_0"]
        server.write_json(server.INDEX_FILE, index)

    def compare(self, a, b, public):
        return server.api_compare(self.ids[a], self.ids[b], public)[0]

    def test_public_compare_limited_to_active_session(self):
        names = lambda public: sorted(s["name"] for s in server.api_compare_options(public)["saves"])
        self.assertEqual(names(True), ["A_autosave_0", "A_autosave_1"])
        self.assertEqual(len(names(False)), 3)
        self.patch(run_extraction=mock.Mock(return_value=(False, "log")))
        self.assertEqual(self.compare("B_autosave_0", "A_autosave_0", True), 404)
        self.assertEqual(self.compare("B_autosave_0", "A_autosave_0", False), 500)

    def test_compare_routes_apply_public_limit(self):
        cookie = self.register("admin")[2]
        a, b = self.ids["A_autosave_0"], self.ids["B_autosave_0"]
        self.patch(run_extraction=mock.Mock(return_value=(False, "log")))
        for host, count, status in ((PUBLIC, 2, 404), ("localhost", 3, 500)):
            saves = json.loads(self.request("GET", "/api/compare/options", host, cookie=cookie)[1])["saves"]
            self.assertEqual(len(saves), count)
            self.assertEqual(self.request("GET", f"/api/compare?a={b}&b={a}", host, cookie=cookie)[0], status)

    def test_import_holds_extraction_lock(self):
        held = []

        def run(*_a, **_k):
            held.append(server.EXTRACT_LOCK.locked())
            return False, "log"
        self.patch(run_extraction=run)
        self.assertEqual(server.api_import("a.sav", b"x" * 1000)[0], 500)
        self.assertEqual((held, server.EXTRACT_LOCK.locked()), ([True], False))

    def test_public_compare_without_session_shows_only_active(self):
        index = {"active": "x", "saves": [{"id": "x"}, {"id": "y"}, {"id": "z", "session": "B"}]}
        self.assertEqual([s["id"] for s in server._visible_saves(index, True)], ["x"])

    def test_one_extraction_at_a_time(self):
        server.STATE["error"] = "avant"
        with server.EXTRACT_LOCK:
            self.assertEqual(self.compare("A_autosave_0", "A_autosave_1", True), 503)
            status, body = server.share_data_by_code("NARV-1", "A_autosave_0")
            self.assertEqual((status, json.loads(body)["error"]), (503, server.EXTRACT_BUSY))
            self.assertFalse(server.ensure_follow(server.read_json(server.INDEX_FILE)))
        self.assertEqual((server.STATE["error"], server.STATE["extracting"]), ("avant", None))

    def test_failed_extraction_not_retried_and_outside_lock(self):
        def run(*_a, **_k):
            self.assertFalse(server.LOCK.locked())
            return False, "log"
        self.patch(run_extraction=mock.Mock(side_effect=run))
        for _ in range(2):
            self.assertEqual(server.share_data_by_code("NARV-1", "A_autosave_0")[0], 500)
            self.assertEqual(self.compare("A_autosave_0", "A_autosave_1", True), 500)
        self.assertEqual(server.run_extraction.call_count, 1)
        self.compare("A_autosave_0", "A_autosave_1", False)
        self.assertEqual(server.run_extraction.call_count, 2)

    def test_shared_data_sent_whole(self):
        d = server.snapshot_dir(self.ids["A_autosave_0"])
        d.mkdir(parents=True)
        raw = b'{"a": "' + b"x" * 200_000 + b'"}'
        (d / "dashboard-data.json").write_bytes(raw)
        (d / "dashboard-data.js").write_bytes(b"")
        self.assertEqual(self.request("GET", "/api/share/NARV-1/data?name=A_autosave_0", PUBLIC)[1], raw)


class BindTest(ServerCase):
    def test_port_is_exclusive(self):
        with self.assertRaises(OSError):
            server.DashboardServer(("127.0.0.1", self.httpd.server_port), server.DashboardHandler)

    def test_ipv6_port_taken_or_unavailable(self):
        for code, taken in ((errno.EADDRINUSE, True), (errno.EACCES, True), (errno.EADDRNOTAVAIL, False)):
            v4 = mock.Mock()
            self.patch(DashboardServer=mock.Mock(return_value=v4), DashboardServerV6=mock.Mock(side_effect=OSError(code, "x")))
            if taken:
                with self.assertRaises(OSError):
                    server.bind_servers(1)
                v4.server_close.assert_called_once()
            else:
                self.assertEqual(server.bind_servers(1), (v4, None))

    def test_real_ipv6_conflict(self):
        try:
            other = socket.create_server(("::1", 0), family=socket.AF_INET6)
        except OSError:
            self.skipTest("IPv6 indisponible")
        with other, self.assertRaises(OSError):
            server.bind_servers(other.getsockname()[1])


if __name__ == "__main__":
    unittest.main()
