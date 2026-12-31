"""Accès aux données et création du premier compte. Lancer : python -m unittest discover tests"""
import json
import sys
import unittest

from harness import PUBLIC, ServerCase, server

DATA_URLS = [
    "/assets/data/dashboard-data.json",
    "/assets/%64ata/dashboard-data.json",
    "/assets//data/dashboard-data.json",
]
if sys.platform == "win32":
    DATA_URLS += [
        "/assets/DATA/dashboard-data.json",
        "/assets/data./dashboard-data.json",
        "/assets/data::$INDEX_ALLOCATION/dashboard-data.json",
    ]


class AccessTest(ServerCase):
    def test_data_requires_login(self):
        for host in ("localhost", PUBLIC):
            for method in ("GET", "HEAD"):
                for url in DATA_URLS:
                    with self.subTest(host=host, method=method, url=url):
                        self.assertEqual(self.request(method, url, host)[0], 404)

    def test_data_served_after_login(self):
        cookie = self.register("admin")[2]
        for host in ("localhost", PUBLIC):
            status, body, _ = self.request("GET", DATA_URLS[0], host, cookie=cookie)
            self.assertEqual((status, body), (200, b'{"secret": 1}'))

    def test_other_assets_stay_public(self):
        self.assertEqual(self.request("GET", "/assets/app.js", PUBLIC)[0], 200)

    def test_first_account_only_from_local_machine(self):
        self.assertEqual(self.register("visiteur", PUBLIC)[0], 403)
        self.assertEqual(server.load_accounts()["users"], [])

        status, body, _ = self.register("admin")
        self.assertEqual((status, json.loads(body)["user"]["role"]), (200, "app_admin"))
        status, body, _ = self.register("visiteur", PUBLIC)
        self.assertEqual((status, json.loads(body)["user"]["role"]), (200, "user"))


if __name__ == "__main__":
    unittest.main()
