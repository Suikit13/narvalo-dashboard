"""Script de partage public (share.py)."""
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import harness  # noqa: F401  (ajoute scripts/ au chemin)
import share


class ShareScriptTest(unittest.TestCase):
    def test_public_check_requires_our_instance_seen_as_public(self):
        for answer, instance, ok in (
            ({"ok": True, "public": True, "instance": "a"}, "a", True),
            ({"ok": True, "public": False, "instance": "a"}, "a", False),
            ({"ok": True, "public": True, "instance": "b"}, "a", False),
            ({"ok": True, "public": True}, None, False),
            (["x"], "a", False),
        ):
            res = io.BytesIO(json.dumps(answer).encode())
            with mock.patch.object(share.urllib.request, "urlopen", return_value=res) as urlopen:
                self.assertIs(share.public_check("https://x.tunnelmole.net/", instance), ok, answer)
            self.assertEqual(urlopen.call_args[0][0].full_url, "https://x.tunnelmole.net/api/health")

    def test_url_belongs_to_provider(self):
        tm, lhr = "https://a.tunnelmole.net", "https://a.lhr.life"
        self.assertTrue(share.URL_RE["tunnelmole"].search(tm) and share.URL_RE["localhostrun"].search(lhr))
        self.assertFalse(share.URL_RE["tunnelmole"].search(lhr) or share.URL_RE["localhostrun"].search(tm))

    def test_ssh_keeps_host_key(self):
        with mock.patch.object(share, "find_ssh", return_value="ssh"):
            cmd = share.tunnel_command("localhostrun", 8765)
        self.assertIn("StrictHostKeyChecking=accept-new", cmd)
        self.assertIn(f'UserKnownHostsFile="{share.KNOWN_HOSTS.as_posix()}"', cmd)

    def test_truncated_download_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            res = io.BytesIO(b"tmol")
            res.headers = {"Content-Length": "10"}
            with mock.patch.multiple(share, TOOLS_DIR=Path(tmp), TMOLE=Path(tmp) / "tmole.exe", log=lambda *a: None), \
                    mock.patch.object(share.urllib.request, "urlopen", return_value=res):
                self.assertIsNone(share.ensure_tmole())
            self.assertEqual(list(Path(tmp).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
