"""Emplacement du dossier Docs de Satisfactory (recettes, objets), quel que soit le disque d'installation."""
import json
import os
import re
from pathlib import Path

DOCS = Path("CommunityResources") / "Docs"
DEFAULT_STEAM = Path(r"C:\Program Files (x86)\Steam")
EPIC_MANIFESTS = Path(os.environ.get("PROGRAMDATA", r"C:\ProgramData")) / "Epic" / "EpicGamesLauncher" / "Data" / "Manifests"
NOT_FOUND = "Fichiers Docs du jeu introuvables"


def _steam_root() -> Path:
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as key:
            return Path(winreg.QueryValueEx(key, "SteamPath")[0])
    except (ImportError, OSError):
        return DEFAULT_STEAM


def _read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _steam_games(root: Path) -> list:
    vdf = _read(root / "steamapps" / "libraryfolders.vdf")
    libraries = [root] + [Path(p.replace("\\\\", "\\")) for p in re.findall(r'"path"\s+"([^"]+)"', vdf)]
    return [lib / "steamapps" / "common" / "Satisfactory" for lib in libraries]


def _epic_games(manifests: Path) -> list:
    games = []
    for item in sorted(manifests.glob("*.item")):
        try:
            data = json.loads(_read(item))
        except ValueError:
            continue
        if isinstance(data, dict) and str(data.get("DisplayName", "")).startswith("Satisfactory") and data.get("InstallLocation"):
            games.append(Path(data["InstallLocation"]))
    return games


def find_docs_dir() -> Path:
    """Dossier Docs du jeu. SATISFACTORY_DOCS l'impose ; sinon Steam (toutes ses bibliothèques), puis Epic."""
    forced = os.environ.get("SATISFACTORY_DOCS")
    if forced:
        candidates = [Path(forced)]
    else:
        candidates = [game / DOCS for game in _steam_games(_steam_root()) + _epic_games(EPIC_MANIFESTS)]
    for docs in candidates:
        if (docs / "en-US.json").is_file():
            return docs
    searched = " ; ".join(str(c) for c in dict.fromkeys(candidates))
    raise FileNotFoundError(f"{NOT_FOUND} (en-US.json). Dossiers essayés : {searched}")
