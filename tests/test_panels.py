"""Connexion : le premier panneau autorisé s'ouvre (nécessite node)."""
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parent.parent / "assets" / "js" / "app.js"

# applyAuth seul, avec trois boutons d'onglet ; renvoie l'onglet ouvert et les panneaux affichés
SCRIPT = """
const [source, tabs] = [process.argv[1], JSON.parse(process.argv[2])];
let opened = null, panelsCleared = false;
const button = (name, active) => ({ hidden: false, style: {}, getAttribute: () => name, click() { opened = name; }, active });
const buttons = [button('overview', true), button('power'), button('sim')];
const panel = { classList: { remove() { panelsCleared = true; } } };
const user = {};
const $ = (sel) => sel === '.tab-btn.is-active' ? buttons.find((b) => b.active) : sel === '.tab-btn[data-tab]' ? buttons[0] : sel === '#meta-user' ? user : null;
const $$ = (sel) => sel === '.tab-panel' ? [panel] : buttons;
const TAB_LABELS = {};
const authState = { authenticated: true, role: 'user', username: 'x', tabs };
eval(source + '; applyAuth();');
console.log(JSON.stringify([opened, panelsCleared]));
"""


@unittest.skipUnless(shutil.which("node"), "node absent")
class FirstPanelTest(unittest.TestCase):
    def login(self, tabs):
        source = re.search(r"^  function applyAuth\(\) \{.*?^  \}", APP.read_text(encoding="utf-8"), re.S | re.M)[0]
        out = subprocess.run(["node", "-e", SCRIPT, source, json.dumps(tabs)], capture_output=True, text=True, encoding="utf-8", check=True).stdout
        return json.loads(out)

    def test_opens_first_allowed_panel(self):
        self.assertEqual(self.login(["sim", "power"]), ["power", False])

    def test_keeps_overview_when_allowed(self):
        self.assertEqual(self.login(["overview", "sim"]), [None, False])

    def test_no_panel_at_all(self):
        self.assertEqual(self.login([]), [None, True])


if __name__ == "__main__":
    unittest.main()
