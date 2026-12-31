"""Recherche du dossier Docs du jeu dans les bibliothèques Steam et Epic."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import harness  # noqa: F401  (ajoute scripts/ au chemin)
import game_docs
import server


class GameDocsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.steam, self.epic = self.root / "Steam", self.root / "Manifests"
        (self.steam / "steamapps").mkdir(parents=True)
        self.epic.mkdir()
        for p in (mock.patch.object(game_docs, "_steam_root", lambda: self.steam), mock.patch.object(game_docs, "EPIC_MANIFESTS", self.epic),
                  mock.patch.dict(os.environ)):
            p.start()
            self.addCleanup(p.stop)
        os.environ.pop("SATISFACTORY_DOCS", None)

    def install(self, game):
        docs = game / "CommunityResources" / "Docs"
        docs.mkdir(parents=True)
        (docs / "en-US.json").write_text("[]", encoding="utf-16")
        return docs

    def test_second_steam_library(self):
        library = self.root / "Jeux" / "SteamLibrary"
        escaped = str(library).replace("\\", "\\\\")
        (self.steam / "steamapps" / "libraryfolders.vdf").write_text(f'"libraryfolders"\n{{\n"1"\n{{\n"path"\t\t"{escaped}"\n}}\n}}', encoding="utf-8")
        docs = self.install(library / "steamapps" / "common" / "Satisfactory")
        self.assertEqual(game_docs.find_docs_dir(), docs)

    def test_epic_install(self):
        game = self.root / "Epic" / "SatisfactoryEarlyAccess"
        (self.epic / "a.item").write_text("pas du json", encoding="utf-8")
        (self.epic / "b.item").write_text(json.dumps({"DisplayName": "Satisfactory", "InstallLocation": str(game)}), encoding="utf-8")
        docs = self.install(game)
        self.assertEqual(game_docs.find_docs_dir(), docs)

    def test_forced_folder(self):
        docs = self.install(self.root / "copie")
        os.environ["SATISFACTORY_DOCS"] = str(docs)
        self.assertEqual(game_docs.find_docs_dir(), docs)

    def test_missing_docs_are_explained(self):
        with self.assertRaises(FileNotFoundError) as ctx:
            game_docs.find_docs_dir()
        self.assertIn(str(self.steam), str(ctx.exception))
        message = server.classify_import_error(f"Traceback\nFileNotFoundError: {ctx.exception}")[0]
        self.assertIn("SATISFACTORY_DOCS", message)


if __name__ == "__main__":
    unittest.main()
