"""Traductions : l'interface traduite doit le rester quand la page change (nécessite node)."""
import json
import shutil
import subprocess
import unittest
from pathlib import Path

I18N = Path(__file__).resolve().parent.parent / "assets" / "js" / "i18n.js"

# DOM minimal : une liste de nœuds de texte, relue par apply() à chaque passage
SCRIPT = """
const fs = require('fs');
const [file, lang, texts] = [process.argv[1], process.argv[2], JSON.parse(process.argv[3])];
const nodes = texts.map((t) => ({ nodeValue: t, parentNode: { nodeName: 'SPAN', closest: () => null } }));
global.window = {};
global.NodeFilter = { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 };
global.localStorage = { getItem: () => lang };
global.document = {
  documentElement: {}, body: { querySelectorAll: () => [] }, addEventListener() {},
  createTreeWalker() { let i = 0; return { nextNode: () => nodes[i++] || null }; }
};
(0, eval)(fs.readFileSync(file, 'utf8'));
const passes = [];
for (let i = 0; i < 4; i++) { window.I18N.apply(); passes.push(nodes.map((n) => n.nodeValue)); }
console.log(JSON.stringify(passes));
"""


@unittest.skipUnless(shutil.which("node"), "node absent")
class I18nTest(unittest.TestCase):
    def passes(self, lang, texts):
        out = subprocess.run(["node", "-e", SCRIPT, str(I18N), lang, json.dumps(texts)],
                             capture_output=True, text=True, encoding="utf-8", check=True).stdout
        return json.loads(out)

    def test_translation_survives_repeated_passes(self):
        for lang, expected in (("en", ["Diagnostics", "Power"]), ("de", ["Diagnose", "Strom"])):
            for texts in self.passes(lang, ["Diagnostic", "Électricité"]):
                self.assertEqual(texts, expected)

    def test_unknown_text_is_left_alone(self):
        self.assertEqual(self.passes("en", ["Narvalo_autosave_1.sav"])[-1], ["Narvalo_autosave_1.sav"])


if __name__ == "__main__":
    unittest.main()
