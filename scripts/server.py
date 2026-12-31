#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Serveur local du dashboard Satisfactory.

- Sert le dashboard sur http://localhost:8765 (accessible uniquement depuis cette machine).
- Expose /api/saves, /api/import et /api/activate pour importer des sauvegardes .sav,
  recalculer les données avec scripts/extract_dashboard.py et basculer entre les saves.
- Les sauvegardes importées et leurs données sont conservées dans data/saves/<id>/.

Usage :
    python scripts/server.py
    python scripts/server.py --open
    python scripts/server.py --port 8765 --open
"""

from __future__ import annotations

import argparse
import atexit
import errno
import hashlib
import http.client
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
FROZEN = bool(getattr(sys, "frozen", False))
# Version exécutable sans console : les messages vont dans data/app.log au lieu d'un écran absent
if sys.stdout is None or sys.stderr is None:
    try:
        _log_dir = ROOT / "data"
        _log_dir.mkdir(parents=True, exist_ok=True)
        _log = open(_log_dir / "app.log", "a", encoding="utf-8", buffering=1)
        sys.stdout = _log
        sys.stderr = _log
    except Exception:
        pass
SAVES_DIR = ROOT / "data" / "saves"
FAILED_DIR = SAVES_DIR / "_failed"
SERVER_LOG = SAVES_DIR / "server.log"
INDEX_FILE = SAVES_DIR / "index.json"
ACTIVE_JS = ROOT / "assets" / "data" / "dashboard-data.js"
ACTIVE_JSON = ROOT / "assets" / "data" / "dashboard-data.json"
EXTRACT = ROOT / "scripts" / "extract_dashboard.py"
MAX_UPLOAD = 150 * 1024 * 1024
MAX_JSON = 64 * 1024
DEFAULT_PORT = 8765
LOCK = threading.Lock()
EXTRACT_LOCK = threading.Lock()  # une seule analyse à la fois ; jamais attendu en tenant LOCK
EXTRACT_BUSY = "Une analyse est déjà en cours : réessayez dans un instant."
FAILED_EXTRACTIONS = set()  # (id, mtime) des analyses échouées, à ne pas relancer pour une requête publique
CONFIG_FILE = ROOT / "data" / "config.json"
CACHE_DIR = ROOT / "data" / "cache"
STATE = {"generation": 0, "extracting": None, "error": None, "message": ""}


# ---------------------------------------------------------------------------
# Index des sauvegardes et snapshots de données
# ---------------------------------------------------------------------------

def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def active_data() -> dict:
    return read_json(ACTIVE_JSON, {}) or {}


def entry_from_active(sid: str, source_name: str | None = None, imported_at: str | None = None,
                      is_original: bool = False) -> dict:
    data = active_data()
    meta = data.get("meta", {})
    summary = data.get("summary", {})
    return {
        "id": sid,
        "name": meta.get("saveName") or source_name or sid,
        "sourceFile": meta.get("sourceFile") or source_name or "",
        "saveDate": meta.get("saveDate") or "",
        "saveVersion": meta.get("saveVersion"),
        "buildVersion": meta.get("buildVersion"),
        "playHours": meta.get("playHours") or 0,
        "importedAt": imported_at or datetime.now().astimezone().isoformat(timespec="seconds"),
        "isOriginal": bool(is_original),
        "resourceCount": summary.get("resourcesConsumed") or 0,
        "productionMW": summary.get("productionMW") or 0,
        "consumptionMW": summary.get("consumptionMW") or 0,
        "fixedBuildings": summary.get("fixedBuildings") or 0,
        "mapPoints": summary.get("mapPoints") or 0,
    }


def snapshot_dir(sid: str) -> Path:
    safe = "".join(ch for ch in sid if ch.isalnum() or ch in "-_")
    # les sauvegardes du dossier de jeu sont analysées dans un cache, jamais copiées dans data/saves
    return (CACHE_DIR if sid.startswith("f-") else SAVES_DIR) / safe


def save_snapshot(sid: str):
    d = snapshot_dir(sid)
    d.mkdir(parents=True, exist_ok=True)
    if ACTIVE_JS.exists():
        shutil.copyfile(ACTIVE_JS, d / "dashboard-data.js")
    if ACTIVE_JSON.exists():
        shutil.copyfile(ACTIVE_JSON, d / "dashboard-data.json")


def snapshot_exists(sid: str) -> bool:
    d = snapshot_dir(sid)
    return (d / "dashboard-data.js").exists() and (d / "dashboard-data.json").exists()


def write_data_files(folder: Path, data: dict, allow_nan: bool = True):
    """Écrit dashboard-data.json/.js à partir de données déjà décodées (même format que extract_dashboard.py).
    allow_nan=False : ValueError, sans rien écrire, si elles contiennent NaN ou Infinity (illisibles par JSON.parse)."""
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=allow_nan)
    raw_json = payload.encode("utf-8")
    raw_js = ("window.DASHBOARD_DATA = " + payload.replace("</", "<\\/") + ";\n").encode("utf-8")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "dashboard-data.json").write_bytes(raw_json)
    (folder / "dashboard-data.js").write_bytes(raw_js)


def rebuild_active_js():
    """Régénère le .js actif depuis le .json : celui d'une ancienne version peut venir d'un dashboard distant."""
    if not ACTIVE_JS.exists() and not ACTIVE_JSON.exists():
        return
    data = read_json(ACTIVE_JSON)
    if isinstance(data, dict):
        write_data_files(ACTIVE_JS.parent, data)
    else:
        ACTIVE_JS.unlink(missing_ok=True)
        ACTIVE_JSON.unlink(missing_ok=True)


def activate_snapshot(sid: str):
    d = snapshot_dir(sid)
    if not snapshot_exists(sid):
        raise FileNotFoundError(f"snapshot introuvable pour {sid}")
    # "original" peut avoir été archivé depuis un dashboard distant : même traitement
    remote = sid.startswith("r-")
    if remote or sid == "original":
        data = read_json(d / "dashboard-data.json")
        try:
            if not isinstance(data, dict):
                raise ValueError("objet JSON attendu")
            write_data_files(ACTIVE_JS.parent, data, allow_nan=not remote)
        except ValueError as exc:
            if remote:
                shutil.rmtree(d, ignore_errors=True)
            raise FileNotFoundError(f"snapshot illisible pour {sid}") from exc
        return
    ACTIVE_JS.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(d / "dashboard-data.js", ACTIVE_JS)
    shutil.copyfile(d / "dashboard-data.json", ACTIVE_JSON)


def ensure_index() -> dict:
    """Crée l'index au premier lancement en archivant les données actuelles comme save d'origine."""
    SAVES_DIR.mkdir(parents=True, exist_ok=True)
    index = read_json(INDEX_FILE)
    if not isinstance(index, dict) or not isinstance(index.get("saves"), list):
        index = {"active": "original", "saves": []}
    sync_folder(index)
    if not any(s.get("id") == "original" for s in index["saves"]):
        if ACTIVE_JSON.exists() and not any(e.get("folder") for e in index["saves"]):
            save_snapshot("original")
            entry = entry_from_active("original", is_original=True)
            index["saves"].append(entry)
            if not any(s.get("id") == index.get("active") for s in index["saves"]):
                index["active"] = "original"
            write_json(INDEX_FILE, index)
    return index


def log_server(message: str):
    try:
        SAVES_DIR.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().astimezone().isoformat(timespec="seconds")
        with SERVER_LOG.open("a", encoding="utf-8") as f:
            f.write(f"[{stamp}] {message}\n")
    except Exception:
        pass


def run_extraction_inprocess(save_path: Path, source_name: str | None = None, out_dir: Path | None = None):
    """Version exécutable : l'analyse tourne dans le processus même (pas d'interpréteur Python séparé)."""
    import io
    import contextlib
    import importlib
    sys.path.insert(0, str(ROOT / "scripts"))
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            mod = importlib.import_module("extract_dashboard")
            generated = datetime.now().astimezone().isoformat(timespec="seconds")
            mod.build_dashboard(Path(save_path), mod.find_docs_dir(), generated, None, source_name=source_name,
                                out_dir=Path(out_dir) if out_dir else None)
        return True, buf.getvalue()
    except Exception as exc:
        import traceback
        return False, buf.getvalue() + "\n" + traceback.format_exc()


def classify_import_error(log: str) -> tuple[str, str]:
    """Transforme le journal technique en message clair pour l'utilisateur."""
    low = (log or "").lower()
    detail = ""
    for line in reversed((log or "").splitlines()):
        line = line.strip()
        if line and not line.startswith("File ") and not line.startswith("Traceback") and not line.startswith("~~~") and not line.startswith("^"):
            detail = line[:240]
            break
    if "fichiers docs du jeu introuvables" in low:
        return ("Les fichiers du jeu nécessaires à l'analyse (recettes, objets) sont introuvables. Installez Satisfactory sur cet "
                "ordinateur ou vérifiez ses fichiers dans Steam ou Epic. S'il est ailleurs, indiquez son dossier "
                "CommunityResources\\Docs dans la variable d'environnement SATISFACTORY_DOCS.", detail)
    if "unknown saveheaderversion" in low or "saveheader" in low or "unknown save version" in low:
        return ("Ce fichier n'est pas une sauvegarde Satisfactory valide : son en-tête n'est pas reconnu. "
                "Il s'agit probablement d'un fichier d'un autre jeu renommé en .sav, ou d'un fichier corrompu.", detail)
    if "unsupported save version" in low or "save version" in low:
        return ("Cette sauvegarde utilise une version de format non prise en charge par le module d'analyse "
                "satisfactory_save 0.11.0 (souvent une sauvegarde d'une version plus récente du jeu).", detail)
    if "decompress" in low or "zlib" in low or "oodle" in low or "chunk" in low or "unexpected end" in low:
        return ("Le contenu de la sauvegarde n'a pas pu être décompressé : le fichier est probablement corrompu "
                "ou incomplet (copie interrompue, téléchargement partiel).", detail)
    if "access violation" in low or "unknown property" in low or "unreal" in low or "deserialize" in low or "class" in low:
        return ("La sauvegarde n'a pas pu être interprétée : elle provient probablement d'une version moddée ou "
                "plus récente du jeu, avec des données que le parseur ne connaît pas.", detail)
    return ("L'analyse de la sauvegarde a échoué. Causes possibles : fichier corrompu, sauvegarde moddée ou "
            "version du jeu plus récente que le parseur satisfactory_save 0.11.0.", detail)


def run_extraction(save_path: Path, source_name: str | None = None, out_dir: Path | None = None):
    """Lance l'extraction complète (environ 10-30 s) et renvoie (ok, log)."""
    if FROZEN:
        return run_extraction_inprocess(save_path, source_name, out_dir)
    cmd = [sys.executable, str(EXTRACT), "--save", str(save_path)]
    if source_name:
        cmd += ["--source-name", source_name]
    if out_dir:
        cmd += ["--out-dir", str(out_dir)]
    try:
        cp = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True,
                            encoding="utf-8", errors="replace", timeout=300)
    except subprocess.TimeoutExpired:
        return False, "Delai depasse pendant l'analyse de la sauvegarde (300 s)."
    except Exception as exc:
        return False, f"Impossible de lancer l'analyse : {exc}"
    log = ((cp.stdout or "") + ("\n" + cp.stderr if cp.stderr else "")).strip()
    if len(log) > 6000:
        log = log[-6000:]
    return cp.returncode == 0, log


# ---------------------------------------------------------------------------
# Comparateur de sauvegardes (lecture seule)
# ---------------------------------------------------------------------------

def _snap_meta(index, sid):
    for s in index["saves"]:
        if s["id"] == sid:
            return s
    return None


def _visible_saves(index: dict, public: bool) -> list:
    """Sauvegardes comparables : depuis l'URL publique, seulement la partie de la sauvegarde active."""
    if not public:
        return index["saves"]
    session = (_snap_meta(index, index.get("active")) or {}).get("session")
    return [s for s in index["saves"] if s["id"] == index.get("active") or (session and s.get("session") == session)]


def api_compare_options(public: bool = False) -> dict:
    with LOCK:
        index = ensure_index()
        out = []
        for s in _visible_saves(index, public):
            out.append({k: s.get(k) for k in ("id", "name", "saveDate", "playHours", "importedAt")} | {"session": s.get("session"), "folder": bool(s.get("folder")), "dateKey": s.get("dateKey")})
        return {"ok": True, "saves": out}


def _line_lengths(d):
    out = {}
    for g, L in d["map"]["lines"].items():
        total = 0.0
        for pl in L.get("paths", []):
            for i in range(0, len(pl) - 2, 2):
                total += ((pl[i + 2] - pl[i]) ** 2 + (pl[i + 3] - pl[i + 1]) ** 2) ** 0.5
        out[g] = {"count": L.get("count", 0), "length": round(total)}
    return out


def api_compare(a_id: str, b_id: str, public: bool = False) -> tuple[int, dict]:
    with LOCK:
        index = ensure_index()
    index["saves"] = _visible_saves(index, public)
    for sid in (a_id, b_id):
        if not sid:
            return 404, {"ok": False, "error": "Sauvegarde manquante."}
        entry = _snap_meta(index, sid)
        if entry is None:
            return 404, {"ok": False, "error": f"Sauvegarde inconnue : {sid}"}
        if not snapshot_exists(sid) and entry.get("folder"):
            # sauvegarde du dossier jamais analysée : on le fait à la demande (10 à 30 s)
            failed = public and (sid, entry.get("mtime")) in FAILED_EXTRACTIONS
            done = False if failed else extract_entry(entry, activate=False)
            if done is None:
                return 503, {"ok": False, "error": EXTRACT_BUSY}
            if not done:
                return 500, {"ok": False, "error": f"Impossible d'analyser {entry.get('name')}."}
        if not snapshot_exists(sid) and entry.get("remoteSave"):
            with LOCK:
                rem = next((x for x in load_remotes() if x["id"] == entry.get("remote")), None)
            if rem is None or not fetch_remote_snapshot(rem, entry.get("name"), sid, keep=(a_id, b_id)):
                return 502, {"ok": False, "error": f"Sauvegarde distante indisponible : {entry.get('name')}"}
    A = read_json(snapshot_dir(a_id) / "dashboard-data.json")
    B = read_json(snapshot_dir(b_id) / "dashboard-data.json")
    CAP = 4000

    def machines(d):
        m = d["map"]
        infos = m["infos"]
        v3 = m.get("v3") or {}
        out = {}
        for layer in ("machines", "generators"):
            P = m["layers"][layer]["points"]
            V = v3.get(layer) or []
            for i in range(0, len(P), 3):
                inf = infos[P[i + 2]]
                z = V[i // 3][0] if i // 3 < len(V) else None
                out[(inf.get("cls"), P[i], P[i + 1], z)] = {"x": P[i], "y": P[i + 1], "z": z, "info": inf}
        return out

    def points(d, layer):
        L = d["map"]["layers"][layer]
        classes = L.get("classes") or []
        P = L["points"]
        V = (d["map"].get("v3") or {}).get(layer) or []
        out = {}
        for i in range(0, len(P), 3):
            z = V[i // 3][0] if i // 3 < len(V) else None  # sans l'altitude, les étages se confondent
            cls = classes[P[i + 2]]["cls"] if classes and P[i + 2] < len(classes) else str(P[i + 2])
            out[(cls, P[i], P[i + 1], z)] = (P[i], P[i + 1])
        return out

    def named_counts(d, layer):
        L = d["map"]["layers"][layer]
        return {c["cls"]: c["name"] for c in (L.get("classes") or [])}

    def flat(d, key, name):
        # e[3] numérote v3.sizes dans l'ordre de découverte de chaque fichier : comparer les dimensions, pas ce numéro
        v3 = d["map"].get("v3") or {}
        return {(name, *e[:3], *v3["sizes"][e[3]]): (e[0], e[1]) for e in v3.get(key, [])}

    def layer_diff(pa, pb, names):
        added = [k for k in pb if k not in pa and not str(k[0]).startswith(("BP_Locomotive", "BP_FreightWagon", "BP_Truck", "BP_Train"))]
        removed = [k for k in pa if k not in pb and not str(k[0]).startswith(("BP_Locomotive", "BP_FreightWagon", "BP_Truck", "BP_Train"))]
        by_class = {}
        for k in added:
            c = by_class.setdefault(k[0], {"cls": k[0], "name": names.get(k[0], k[0]), "added": 0, "removed": 0})
            c["added"] += 1
        for k in removed:
            c = by_class.setdefault(k[0], {"cls": k[0], "name": names.get(k[0], k[0]), "added": 0, "removed": 0})
            c["removed"] += 1
        rows = sorted(by_class.values(), key=lambda r: -(r["added"] + r["removed"]))
        return {
            "added": len(added), "removed": len(removed),
            "addedPts": [pb[k] for k in added[:CAP]], "removedPts": [pa[k] for k in removed[:CAP]],
            "rows": rows[:60],
        }

    ma, mb = machines(A), machines(B)
    added, removed, modified = [], [], []
    for k, v in mb.items():
        if k not in ma:
            added.append(v)
    for k, v in ma.items():
        if k not in mb:
            removed.append(v)
        else:
            ia, ib = v["info"], mb[k]["info"]
            ch = []
            for f, label in (("recipe", "Recette"), ("potential", "Horloge"), ("boost", "Bonus"), ("active", "État")):
                va, vb = ia.get(f), ib.get(f)
                if f == "active":
                    va, vb = bool(va), bool(vb)
                if va != vb and not (va in (None, 1.0, 1) and vb in (None, 1.0, 1)):
                    ch.append([label, va, vb])
            if ch:
                modified.append({"x": v["x"], "y": v["y"], "z": v["z"], "name": ib.get("name"), "cls": ib.get("cls"), "changes": ch})

    def item_amounts(d):
        prod, cons = {}, {}
        for r in d["resources"]["recipes"]:
            for o in r["outputs"]:
                prod[o["key"]] = prod.get(o["key"], 0.0) + o["amount"]
        for c in d["resources"]["consumption"]:
            cons[c["key"]] = {"amount": c["total"], "name": c["name"], "icon": c.get("icon"), "unit": c["unit"]}
        names = {}
        for r in d["resources"]["recipes"]:
            for o in r["outputs"]:
                names[o["key"]] = o
        return prod, cons, names

    pa, ca, na = item_amounts(A)
    pb, cb, nb = item_amounts(B)
    prod_changes = []
    for k in set(pa) | set(pb):
        va, vb = pa.get(k, 0.0), pb.get(k, 0.0)
        if abs(vb - va) > 0.05:
            meta = nb.get(k) or na.get(k) or {}
            prod_changes.append({"key": k, "name": meta.get("name", k), "icon": meta.get("icon"), "unit": meta.get("unit", "u/min"), "a": va, "b": vb})
    prod_changes.sort(key=lambda r: -abs(r["b"] - r["a"]))
    cons_changes = []
    for k in set(ca) | set(cb):
        va = ca.get(k, {}).get("amount", 0.0)
        vb = cb.get(k, {}).get("amount", 0.0)
        if abs(vb - va) > 0.05:
            meta = cb.get(k) or ca.get(k) or {}
            cons_changes.append({"key": k, "name": meta.get("name", k), "icon": meta.get("icon"), "unit": meta.get("unit", "u/min"), "a": va, "b": vb})
    cons_changes.sort(key=lambda r: -abs(r["b"] - r["a"]))

    names_a = {c["name"] for c in A["map"]["clusters"]}
    names_b = {c["name"] for c in B["map"]["clusters"]}

    def summary(d):
        S, E, R = d["summary"], d["electricity"], d["resources"]
        return {
            "productionMW": S["productionMW"], "consumptionMW": S["consumptionMW"], "balanceMW": S["balanceMW"],
            "usagePct": S["usagePct"], "inputMaxMW": S.get("inputMaxMW"), "generatorActive": S["generatorActive"],
            "generatorCount": S["generatorCount"], "consumerActive": S["consumerActive"], "consumerCount": S["consumerCount"],
            "batteryMWh": S["batteryMWh"], "activeRecipeMachines": S["activeRecipeMachines"], "transformTotal": S["transformTotal"],
            "mapPoints": S["mapPoints"], "wires": S["wires"], "resourcesConsumed": S["resourcesConsumed"],
            "recipes": len(R["recipes"]), "clusters": len(d["map"]["clusters"]),
        }

    res = {
        "ok": True,
        "a": {"id": a_id, "name": (_snap_meta(index, a_id) or {}).get("name", a_id), "saveDate": A["meta"].get("saveDate")},
        "b": {"id": b_id, "name": (_snap_meta(index, b_id) or {}).get("name", b_id), "saveDate": B["meta"].get("saveDate")},
        "summary": {"a": summary(A), "b": summary(B)},
        "machines": {
            "added": [{"x": v["x"], "y": v["y"], "z": v["z"], "name": v["info"].get("name"), "recipe": v["info"].get("recipe"), "type": v["info"].get("type")} for v in added[:CAP]],
            "removed": [{"x": v["x"], "y": v["y"], "z": v["z"], "name": v["info"].get("name"), "recipe": v["info"].get("recipe"), "type": v["info"].get("type")} for v in removed[:CAP]],
            "modified": modified[:CAP], "addedCount": len(added), "removedCount": len(removed), "modifiedCount": len(modified),
        },
        "layers": {
            "foundations": layer_diff(flat(A, "foundations", "Fondation"), flat(B, "foundations", "Fondation"), {}),
            "walls": layer_diff(flat(A, "walls", "Mur / toit"), flat(B, "walls", "Mur / toit"), {}),
            "power": layer_diff(points(A, "power"), points(B, "power"), named_counts(A, "power") | named_counts(B, "power")),
            "logistics": layer_diff(points(A, "logistics"), points(B, "logistics"), named_counts(A, "logistics") | named_counts(B, "logistics")),
            "transport": layer_diff(points(A, "transport"), points(B, "transport"), named_counts(A, "transport") | named_counts(B, "transport")),
        },
        "lines": {"a": _line_lengths(A), "b": _line_lengths(B)},
        "production": prod_changes[:40], "consumption": cons_changes[:40],
        "clusters": {"new": sorted(names_b - names_a), "gone": sorted(names_a - names_b), "a": sorted(names_a), "b": sorted(names_b)},
    }
    return 200, res


# ---------------------------------------------------------------------------
# Dossier de sauvegardes du jeu : parties, suivi de la plus récente, actualisation automatique
# ---------------------------------------------------------------------------

def load_config() -> dict:
    cfg = read_json(CONFIG_FILE, {}) or {}
    cfg.setdefault("savesDir", None)
    cfg.setdefault("follow", None)
    cfg.setdefault("pin", None)
    cfg.pop("tunnelUrl", None)  # anciennes versions : l'adresse du tunnel ne vit plus qu'en mémoire
    return cfg


def save_config(cfg: dict):
    write_json(CONFIG_FILE, cfg)


def default_saves_dir():
    base = Path(os.environ.get("LOCALAPPDATA", "")) / "FactoryGame" / "Saved" / "SaveGames"
    if not base.is_dir():
        return None
    dirs = [d for d in base.iterdir() if d.is_dir() and any(d.glob("*.sav"))]
    dirs.sort(key=lambda d: max((f.stat().st_mtime for f in d.glob("*.sav")), default=0), reverse=True)
    return dirs[0] if dirs else None


def parse_save_name(stem: str, mtime: float):
    """(partie, date ISO) d'après le nom de fichier <partie>_<AAAAMMJJ-HHMMSS>.sav ou <partie>_autosave_N.sav."""
    stem = stem.replace("_CALCULATOR", "")
    m = re.match(r"^(.*)_autosave_(\d+)(?:_continue)?$", stem)
    if m:
        return m.group(1), datetime.fromtimestamp(mtime).astimezone().isoformat(timespec="seconds")
    m = re.match(r"^(.*)_(\d{8})-(\d{6})(?:_CALCULATOR)?$", stem)
    if m:
        try:
            dt = datetime.strptime(m.group(2) + m.group(3), "%Y%m%d%H%M%S").astimezone()
            return m.group(1), dt.isoformat(timespec="seconds")
        except ValueError:
            pass
    return stem.rsplit("_", 1)[0] if "_" in stem else stem, datetime.fromtimestamp(mtime).astimezone().isoformat(timespec="seconds")


def scan_folder(saves_dir: Path) -> list:
    out = []
    for f in sorted(saves_dir.glob("*.sav")):
        st = f.stat()
        session, date = parse_save_name(f.stem, st.st_mtime)
        out.append({
            "id": "f-" + hashlib.sha1(str(f).encode("utf-8")).hexdigest()[:16],
            "folder": True, "path": str(f), "name": f.stem, "session": session, "saveDate": date,
            "mtime": st.st_mtime, "size": st.st_size, "playHours": 0, "sourceFile": f.name, "dateKey": date,
        })
    out.sort(key=lambda e: (e["dateKey"], e["mtime"]))
    return out


def sync_folder(index: dict) -> dict:
    """Ajoute / met à jour dans l'index les sauvegardes du dossier configuré. Retourne la configuration."""
    cfg = load_config()
    saves_dir = Path(cfg["savesDir"]) if cfg.get("savesDir") else default_saves_dir()
    if saves_dir is None or not saves_dir.is_dir():
        STATE["message"] = "Aucun dossier de sauvegardes Satisfactory trouvé."
        return cfg
    cfg["savesDir"] = str(saves_dir)
    entries = scan_folder(saves_dir)
    if not any(e["session"] == cfg.get("follow") for e in entries):
        # par défaut : la partie dont la sauvegarde est la plus récente
        cfg["follow"] = entries[-1]["session"] if entries else None
        save_config(cfg)
    keep = [e for e in index["saves"] if not e.get("folder")]
    by_id = {e["id"]: e for e in keep}
    for e in entries:
        old = next((x for x in index["saves"] if x.get("id") == e["id"]), None)
        if old and (old.get("mtime") != e["mtime"] or old.get("size") != e["size"] or old.get("session") != e["session"]):
            old = None
        if old and "dateKey" not in old:
            old = None
        if old and old.get("mtime") == e["mtime"] and old.get("size") == e["size"]:
            keep.append(old)
        else:
            keep.append(e)
    index["saves"] = keep
    STATE["message"] = f"{len(entries)} sauvegardes, {len(set(e['session'] for e in entries))} parties"
    return cfg


def extract_entry(entry: dict, activate: bool = True):
    """Analyse une sauvegarde du dossier (cache) et, si demandé, en fait la sauvegarde active.
    True : réussie, False : échouée, None : une autre analyse est en cours (rien n'a été fait)."""
    sid = entry["id"]
    if not EXTRACT_LOCK.acquire(blocking=False):
        return None
    try:
        STATE["extracting"] = entry.get("name")
        ok, log = run_extraction(Path(entry["path"]), source_name=entry.get("sourceFile"), out_dir=snapshot_dir(sid))
    finally:
        STATE["extracting"] = None
        EXTRACT_LOCK.release()
    if not ok:
        STATE["error"] = log[-500:]
        FAILED_EXTRACTIONS.add((sid, entry.get("mtime")))
        return False
    STATE["error"] = None
    FAILED_EXTRACTIONS.discard((sid, entry.get("mtime")))
    data = read_json(snapshot_dir(sid) / "dashboard-data.json", {}) or {}
    meta = data.get("meta", {})
    summary = data.get("summary", {})
    entry.update({
        "name": meta.get("saveName") or entry.get("name"), "saveDate": meta.get("saveDate") or entry.get("saveDate"),
        "playHours": meta.get("playHours") or 0, "productionMW": summary.get("productionMW") or 0,
        "consumptionMW": summary.get("consumptionMW") or 0, "mapPoints": summary.get("mapPoints") or 0,
    })
    if activate:
        activate_snapshot(sid)
    return True


def latest_of(index: dict, session: str):
    c = [e for e in index["saves"] if e.get("folder") and e.get("session") == session]
    return max(c, key=lambda e: (e.get("dateKey") or e["saveDate"], e["mtime"])) if c else None


def ensure_follow(index: dict) -> bool:
    """Vérifie que la sauvegarde active est bien la plus récente de la partie suivie. True si elle vient de changer."""
    cfg = sync_folder(index)
    # un dashboard distant est suivi : il fournit la sauvegarde active, la partie locale reste en veille
    if any(r.get("follow") for r in load_remotes()):
        return False
    session = cfg.get("follow")
    if not session:
        return False
    latest = latest_of(index, session)
    if latest is None:
        return False
    if cfg.get("pin"):
        pinned = next((e for e in index["saves"] if e.get("id") == cfg["pin"]), None)
        if pinned is not None:
            latest = pinned
    changed = False
    if index.get("active") != latest["id"] or not snapshot_exists(latest["id"]) or latest.get("loadedMtime") != latest["mtime"]:
        if not extract_entry(latest, activate=True):
            return False
        latest["loadedMtime"] = latest["mtime"]
        index["active"] = latest["id"]
        write_json(INDEX_FILE, index)
        changed = True
        log_server(f"Partie suivie : {session} · sauvegarde {latest['name']}")
    elif not ACTIVE_JSON.exists():
        activate_snapshot(latest["id"])
    return changed


def folder_summary(index: dict, public: bool) -> dict:
    cfg = load_config()
    groups = {}
    for e in index["saves"]:
        if not e.get("folder"):
            continue
        g = groups.setdefault(e["session"], {"session": e["session"], "count": 0, "saves": []})
        g["count"] += 1
        g["saves"].append({"id": e["id"], "name": e["name"], "saveDate": e["saveDate"], "dateKey": e.get("dateKey") or e["saveDate"], "ready": snapshot_exists(e["id"])})
    sessions = sorted(groups.values(), key=lambda g: max(x["dateKey"] for x in g["saves"]), reverse=True)
    for g in sessions:
        g["saves"].sort(key=lambda x: (x["dateKey"], x["name"]))
        g["latest"] = g["saves"][-1]["name"]
        g["latestDate"] = g["saves"][-1]["saveDate"]
    follow = cfg.get("follow")
    if public:
        return {"ok": True, "public": True, "follow": follow,
                "latest": next((g["latest"] for g in sessions if g["session"] == follow), None),
                "latestDate": next((g["latestDate"] for g in sessions if g["session"] == follow), None)}
    for g in sessions:
        g["saves"] = g["saves"][-40:]
    return {"ok": True, "follow": follow, "savesDir": cfg.get("savesDir"), "sessions": sessions}


def api_state(details: bool) -> dict:
    """État du serveur ; le journal d'erreur brut est réservé à l'administrateur local (details)."""
    with LOCK:
        index = ensure_index()
    entry = next((e for e in index["saves"] if e.get("id") == index.get("active")), None) or {}
    out = {"ok": True, "generation": STATE["generation"], "extracting": STATE["extracting"],
           "error": STATE["error"] if details or not STATE["error"] else "Une analyse a échoué.",
           "active": {"id": entry.get("id"), "name": entry.get("name"), "session": entry.get("session"), "saveDate": entry.get("saveDate")},
           "follow": load_config().get("follow"), "pin": load_config().get("pin")}
    try:
        pub = (ROOT / "data" / "public_url.txt").read_text(encoding="utf-8").strip()
        if pub:
            out["publicUrl"] = pub
    except Exception:
        pass
    return out


def api_follow(session: str, pin: str | None = None) -> tuple[int, dict]:
    with LOCK:
        index = ensure_index()
        cfg = load_config()
        if not any(e.get("folder") and e.get("session") == session for e in index["saves"]):
            return 404, {"ok": False, "error": f"Partie introuvable : {session}"}
        cfg["follow"] = session
        cfg["pin"] = pin or None
        save_config(cfg)
        latest = latest_of(index, session)
        if pin:
            latest = next((e for e in index["saves"] if e.get("id") == pin), latest)
        done = extract_entry(latest, activate=True)
        if done is None:
            return 503, {"ok": False, "error": EXTRACT_BUSY}
        if not done:
            return 500, {"ok": False, "error": "Impossible d'analyser la sauvegarde la plus récente.", "log": STATE["error"]}
        latest["loadedMtime"] = latest["mtime"]
        index["active"] = latest["id"]
        write_json(INDEX_FILE, index)
        STATE["generation"] += 1
        return 200, {"ok": True, "follow": session, "active": latest["id"], "save": {k: latest.get(k) for k in ("id", "name", "saveDate", "session")}}


def watcher():
    """Toutes les 10 s : nouvelle sauvegarde dans la partie suivie -> analyse et rechargement du dashboard."""
    import time as _time
    while True:
        _time.sleep(10)
        try:
            changed = False
            with LOCK:
                index = read_json(INDEX_FILE)
                if isinstance(index, dict) and ensure_follow(index):
                    changed = True
            if changed:
                STATE["generation"] += 1
                log_server("Nouvelle sauvegarde détectée : dashboard actualisé")
            remotes_sync_all()
        except Exception as exc:
            log_server(f"Surveillance du dossier de sauvegardes : {exc}")



# ---------------------------------------------------------------------------
# Tunnel public automatique (Tunnelmole) : plus besoin de lancer l'adresse à la main
# ---------------------------------------------------------------------------

TUNNEL = {"proc": None, "url": None}
TUNNEL_LOCK = threading.Lock()  # un seul démarrage de tunnel à la fois
TUNNEL_WAIT = 25
TUNNEL_CHECK = 15
TUNNEL_STOP_DELAY = 2  # laisse le tunnel transmettre la réponse avant sa fermeture
INSTANCE_ID = secrets.token_hex(16)  # identifie ce processus dans /api/health
ACTIVE_PORT = DEFAULT_PORT


TMOLE_SHA256 = "f9215c75c66c5ee3f00821cbd1f07b7b5c3f98abc50ea97453221e2ad268bc06"


def _tmole_hash_ok(path: Path) -> bool:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest() == TMOLE_SHA256
    except Exception:
        return False


def _tmole_path() -> Path | None:
    for cand in (ROOT / "tools" / "tmole.exe", ROOT / "data" / "tmole.exe", SAVES_DIR.parent / "tmole.exe"):
        if cand.exists() and cand.stat().st_size > 1_000_000 and _tmole_hash_ok(cand):
            return cand
    target = ROOT / "data" / "tmole.exe"
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".download.exe")
    try:
        req = urllib.request.Request("https://tunnelmole.com/downloads/tmole.exe", headers={"User-Agent": "NarvaloDashboard/2.0"})
        with urllib.request.urlopen(req, timeout=180) as r, tmp.open("wb") as f:
            shutil.copyfileobj(r, f)
            total = int(r.headers.get("Content-Length") or 0)
            if total and f.tell() != total:
                raise OSError("téléchargement incomplet")
        if not _tmole_hash_ok(tmp):
            raise OSError("empreinte SHA-256 incorrecte")
        os.replace(tmp, target)
        return target
    except Exception as exc:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        log_server(f"Téléchargement Tunnelmole impossible : {exc}")
        return None


_JOB = None  # objet Job Windows, gardé ouvert pendant toute la vie du processus


def kill_with_parent(proc: subprocess.Popen):
    """Windows : fait arrêter proc par le système quand ce processus se termine, même tué (fermeture de la console)."""
    global _JOB
    if os.name != "nt":
        return
    import ctypes
    from ctypes import wintypes

    class ExtendedLimits(ctypes.Structure):  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64), ("LimitFlags", wintypes.DWORD),
                    ("MinimumWorkingSetSize", ctypes.c_size_t), ("MaximumWorkingSetSize", ctypes.c_size_t),
                    ("ActiveProcessLimit", wintypes.DWORD), ("Affinity", ctypes.c_size_t),
                    ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD),
                    ("IoInfo", ctypes.c_uint64 * 6), ("MemoryLimits", ctypes.c_size_t * 4)]
    try:
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        k32.CreateJobObjectW.restype = wintypes.HANDLE
        k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        k32.SetInformationJobObject.restype = wintypes.BOOL
        k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        k32.AssignProcessToJobObject.restype = wintypes.BOOL
        if _JOB is None:
            job = k32.CreateJobObjectW(None, None)
            limits = ExtendedLimits(LimitFlags=0x2000)  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            # 9 : JobObjectExtendedLimitInformation
            if not job or not k32.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
                raise ctypes.WinError(ctypes.get_last_error())
            _JOB = job
        if not k32.AssignProcessToJobObject(_JOB, int(proc._handle)):
            raise ctypes.WinError(ctypes.get_last_error())
    except Exception as exc:
        log_server(f"Tunnel non lié à la fermeture du serveur : {exc}")


def tunnel_url() -> str | None:
    """Adresse publique du tunnel lancé par ce serveur, s'il tourne encore."""
    proc = TUNNEL["proc"]
    return TUNNEL["url"] if proc is not None and proc.poll() is None else None


def stop_tunnel():
    proc = TUNNEL["proc"]
    TUNNEL["proc"] = TUNNEL["url"] = None
    if proc is not None and proc.poll() is None:
        try:
            proc.terminate()
        except Exception as exc:
            log_server(f"Arrêt du tunnel impossible : {exc}")


def stop_unused_tunnel():
    """Ferme l'adresse publique dès qu'aucun code de partage ne l'utilise."""
    with LOCK:
        if not _panel_codes():
            stop_tunnel()


def stop_unused_tunnel_later():
    """À appeler une fois la réponse envoyée : elle peut elle-même passer par le tunnel."""
    timer = threading.Timer(TUNNEL_STOP_DELAY, stop_unused_tunnel)
    timer.daemon = True
    timer.start()


def _tunnel_verified(url: str, proc) -> bool:
    """Vrai si l'adresse mène bien à ce serveur et que ses requêtes y sont traitées comme publiques."""
    end = time.monotonic() + TUNNEL_CHECK
    while time.monotonic() < end and proc.poll() is None:
        try:
            health = _http_json(url + "/api/health", 5)
            if health.get("instance") == INSTANCE_ID and health.get("public") is True:
                return True
        except Exception:
            pass
        time.sleep(1)
    return False


def ensure_share_tunnel() -> str | None:
    """Démarre Tunnelmole en arrière-plan si besoin et retourne l'adresse publique du dashboard."""
    with TUNNEL_LOCK:
        return tunnel_url() or _start_tunnel()


def _start_tunnel() -> str | None:
    exe = _tmole_path()
    if exe is None:
        return None
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    try:
        proc = subprocess.Popen([str(exe), str(ACTIVE_PORT)], cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace", creationflags=creationflags)
    except Exception as exc:
        log_server(f"Lancement Tunnelmole impossible : {exc}")
        return None
    TUNNEL["proc"] = proc
    kill_with_parent(proc)
    found, done = [], threading.Event()

    def reader():
        # lit jusqu'au bout : vider la sortie du tunnel évite de bloquer le processus
        try:
            for line in proc.stdout:
                m = None if found else re.search(r"https://[a-zA-Z0-9-]+\.tunnelmole\.net", line)
                if m:
                    found.append(m.group(0))
                    done.set()
        except Exception:
            pass
        done.set()
    threading.Thread(target=reader, daemon=True).start()
    done.wait(TUNNEL_WAIT)
    if not found or not _tunnel_verified(found[0], proc):
        log_server("Tunnel public abandonné : adresse absente ou non vérifiée.")
        stop_tunnel()
        return None
    TUNNEL["url"] = found[0]
    return tunnel_url()


def _full_share_code(base: str, url: str | None) -> str:
    if not url:
        return base
    host = urllib.parse.urlsplit(url).netloc
    return base + "@" + host


def _split_share_code(code: str) -> tuple[str, str | None]:
    raw = (code or "").strip()
    if "@" in raw:
        base, host = raw.split("@", 1)
        return base.strip().upper(), (host.strip().rstrip("/") or None)
    return raw.upper(), None



# ---------------------------------------------------------------------------
# Partage par code : un autre dashboard (invité) reçoit toutes les sauvegardes de la partie suivie
# ---------------------------------------------------------------------------

SHARE_API_PREFIX = "/api/share/"
REMOTES_FILE = ROOT / "data" / "remotes.json"
HTTP_TIMEOUT = 25
MAX_REMOTE_META = 5 * 1024 * 1024
MAX_REMOTE_DATA = 200 * 1024 * 1024
MAX_REMOTE_SAVES = 2000
MAX_REMOTE_SNAPSHOTS = 20


def _share_cfg() -> dict:
    cfg = load_config()
    if not cfg.get("shareCode"):
        cfg["shareCode"] = None
        cfg["shareSession"] = None
    return cfg


def _panel_codes() -> dict:
    cfg = load_config()
    codes = cfg.get("panelCodes")
    if not isinstance(codes, dict):
        codes = {}
        if cfg.get("shareCode"):
            codes[cfg["shareCode"]] = {"ownerId": "local", "ownerName": "admin local", "session": cfg.get("shareSession")}
            cfg["panelCodes"] = codes
            save_config(cfg)
    return codes


def _owner_key(au: dict) -> tuple[str, str]:
    return str(au.get("uid")), str(au.get("username"))


def _owner_ids(au: dict) -> list:
    """Propriétaires gérés par ce compte. "local" (anciennes versions) revient aux administrateurs de l'application."""
    return [str(au.get("uid"))] + (["local"] if au.get("role") == "app_admin" else [])


def _drop_codes(owners: list):
    """Retire les codes de partage de ces propriétaires (LOCK doit être tenu)."""
    codes = {c: v for c, v in _panel_codes().items() if v.get("ownerId") not in owners}
    cfg = load_config()
    cfg["panelCodes"] = codes
    if cfg.get("shareCode") not in codes:
        cfg["shareCode"] = None
        cfg["shareSession"] = None
    save_config(cfg)


def drop_orphan_codes():
    """Retire les codes dont le compte n'existe plus, laissés par d'anciennes versions (LOCK doit être tenu)."""
    if ACCOUNTS_FILE.exists():
        data = read_json(ACCOUNTS_FILE)
        if not isinstance(data, dict) or not isinstance(data.get("users"), list):
            return  # fichier illisible : dans le doute, ne rien retirer
    known = {"local"} | {u.get("id") for u in load_accounts()["users"]}
    orphans = [v.get("ownerId") for v in _panel_codes().values() if v.get("ownerId") not in known]
    if orphans:
        _drop_codes(orphans)


def _session_for_share() -> str:
    return load_config().get("follow")


def api_share_state(au: dict) -> dict:
    codes = _panel_codes()
    owner, owner_name = _owner_key(au)
    owners = _owner_ids(au)
    mine = next(((c, v) for o in owners for c, v in codes.items() if v.get("ownerId") == o), None)
    members = []
    with LOCK:
        data = load_accounts()
        for u in data["users"]:
            if u.get("panelOwner") in owners and u.get("panelRole") == "user":
                members.append({"id": u["id"], "username": u["username"]})
    info = {"role": au.get("role"), "panelRole": au.get("panelRole"), "panelOwner": au.get("panelOwner"), "panelOwnerName": au.get("panelOwnerName")}
    if au.get("panelRole") == "user":
        info["joinedPanel"] = au.get("panelOwnerName") or "un autre panel"
    return {"ok": True, "code": _full_share_code(mine[0], tunnel_url()) if mine else None, "base": mine[0] if mine else None,
            "session": mine[1].get("session") if mine else None, "url": tunnel_url(),
            "owner": owner, "ownerName": owner_name, "members": members, "panel": info}


def api_share_create(au: dict) -> tuple[int, dict]:
    with LOCK:
        session = _session_for_share()
        if not session:
            return 400, {"ok": False, "error": "Aucune partie suivie à partager."}
        owner, owner_name = _owner_key(au)
        data = load_accounts()
        me = next((u for u in data["users"] if u["id"] == owner), None)
        if me is None:
            return 404, {"ok": False, "error": "Compte introuvable."}
        # celui qui partage devient administrateur de son panel (sans devenir administrateur de l'application)
        me["panelRole"] = "admin"
        me["panelOwner"] = me["id"]
        me["panelOwnerName"] = me["username"]
        save_accounts(data)
        _drop_codes(_owner_ids(au))
        cfg = load_config()
        codes = cfg["panelCodes"]
        code = "NARV-" + secrets.token_hex(2).upper() + "-" + secrets.token_hex(2).upper()
        codes[code] = {"ownerId": owner, "ownerName": owner_name, "session": session,
                       "createdAt": datetime.now().astimezone().isoformat(timespec="seconds")}
        cfg["panelCodes"] = codes
        cfg["shareCode"] = code
        cfg["shareSession"] = session
        save_config(cfg)
    url = ensure_share_tunnel()
    stop_unused_tunnel()  # le code a pu être révoqué pendant l'ouverture
    full = _full_share_code(code, url)
    return 200, {"ok": True, "code": full, "base": code, "session": session, "owner": owner, "ownerName": owner_name, "url": url}


def api_share_revoke(au: dict) -> tuple[int, dict]:
    with LOCK:
        _drop_codes(_owner_ids(au))
    return 200, {"ok": True}


def api_panel_join(au: dict, req: dict) -> tuple[int, dict]:
    code = _share_base((req.get("code") or "").strip())
    codes = _panel_codes()
    entry = next((v for c, v in codes.items() if c.upper() == code), None) if code else None
    if entry is None:
        return 404, {"ok": False, "error": "Code d'accès incorrect ou désactivé."}
    owner = entry.get("ownerId")
    if owner == au.get("uid"):
        return 400, {"ok": False, "error": "C'est votre propre code de partage."}
    with LOCK:
        data = load_accounts()
        me = next((u for u in data["users"] if u["id"] == au.get("uid")), None)
        if me is None:
            return 404, {"ok": False, "error": "Compte introuvable."}
        owner_name = entry.get("ownerName") or "le propriétaire"
        if owner != "local":
            owner_u = next((u for u in data["users"] if u["id"] == owner), None)
            if owner_u is not None:
                owner_u["panelRole"] = "admin"
                owner_u["panelOwner"] = owner_u["id"]
                owner_u["panelOwnerName"] = owner_u["username"]
                owner_name = owner_u["username"]
        me["panelRole"] = "user"
        me["panelOwner"] = owner
        me["panelOwnerName"] = owner_name
        save_accounts(data)
        return 200, {"ok": True, "panelRole": "user", "panelOwner": owner, "panelOwnerName": owner_name,
                     "message": f"Vous êtes maintenant utilisateur du panel de {owner_name}."}


def api_panel_member(au: dict, req: dict) -> tuple[int, dict]:
    uid = str(req.get("id") or "")
    if au.get("panelRole") != "admin" and au.get("role") != "app_admin":
        return 403, {"ok": False, "error": "Seul l'administrateur du panel peut gérer ses membres."}
    with LOCK:
        data = load_accounts()
        target = next((u for u in data["users"] if u["id"] == uid), None)
        if target is None:
            return 404, {"ok": False, "error": "Compte introuvable."}
        if target.get("panelOwner") != au.get("uid") and au.get("role") != "app_admin":
            return 403, {"ok": False, "error": "Ce compte n'appartient pas à votre panel."}
        target["panelRole"] = None
        target["panelOwner"] = None
        target["panelOwnerName"] = None
        save_accounts(data)
        return 200, {"ok": True}


def _share_entry(code: str):
    base, _host = _split_share_code(code)
    codes = _panel_codes()
    return next((v for c, v in codes.items() if secrets.compare_digest(c.upper(), base)), None)


def _share_base(code: str) -> str:
    return _split_share_code(code)[0]


def share_meta_by_code(code: str) -> tuple[int, dict]:
    entry = _share_entry(code)
    if entry is None:
        return 404, {"ok": False, "error": "Code d'accès incorrect ou désactivé."}
    session = entry.get("session")
    with LOCK:
        index = ensure_index()
    saves = []
    for e in index["saves"]:
        if e.get("folder") and e.get("session") == session:
            saves.append({"name": e["name"], "saveDate": e.get("saveDate"), "dateKey": e.get("dateKey") or e.get("saveDate"), "playHours": e.get("playHours") or 0})
    saves.sort(key=lambda x: (x["dateKey"] or "", x["name"]))
    return 200, {"ok": True, "owner": session, "saves": saves, "latest": saves[-1]["name"] if saves else None}


def share_data_by_code(code: str, name: str) -> tuple[int, bytes | str]:
    entry = _share_entry(code)
    if entry is None:
        return 404, json.dumps({"ok": False, "error": "Code d'accès incorrect ou désactivé."})
    session = entry.get("session")
    with LOCK:
        index = ensure_index()
        e = next((x for x in index["saves"] if x.get("folder") and x.get("session") == session and x.get("name") == name), None)
        if e is None:
            return 404, json.dumps({"ok": False, "error": "Sauvegarde introuvable."})
    if not snapshot_exists(e["id"]):
        done = False if (e["id"], e.get("mtime")) in FAILED_EXTRACTIONS else extract_entry(e, activate=False)
        if done is None:
            return 503, json.dumps({"ok": False, "error": EXTRACT_BUSY})
        if not done:
            return 500, json.dumps({"ok": False, "error": "Analyse impossible."})
    raw = (snapshot_dir(e["id"]) / "dashboard-data.json").read_bytes()
    return 200, raw


# --- côté invité : miroir des sauvegardes d'un autre dashboard -------------------------------

def load_remotes() -> list:
    data = read_json(REMOTES_FILE, [])
    return data if isinstance(data, list) else []


def save_remotes(items: list):
    write_json(REMOTES_FILE, items)


def _reject_constant(name: str):
    raise ValueError(f"valeur JSON interdite : {name}")


def _http_json(url: str, duration: float = 30):
    return json.loads(_http_bytes(url, MAX_REMOTE_META, duration, HTTP_TIMEOUT).decode("utf-8"), parse_constant=_reject_constant)


def _http_bytes(url: str, limit: int = MAX_REMOTE_DATA, duration: float = 300, wait: float = 60) -> bytes:
    """GET borné en taille et en durée totale. http.client ne suit aucune redirection."""
    u = urllib.parse.urlsplit(url)
    cls = {"https": http.client.HTTPSConnection, "http": http.client.HTTPConnection}[u.scheme]
    end = time.monotonic() + duration
    conn = cls(u.netloc, timeout=min(wait, duration))
    timer = None
    try:
        conn.connect()
        # le délai du socket repart à chaque octet reçu : seule sa coupure borne la durée totale
        timer = threading.Timer(max(0, end - time.monotonic()), conn.sock.shutdown, (socket.SHUT_RDWR,))
        timer.daemon = True
        timer.start()
        conn.request("GET", (u.path or "/") + ("?" + u.query if u.query else ""), headers={"User-Agent": "NarvaloDashboard/1.0"})
        res = conn.getresponse()
        if res.status != 200:
            raise OSError(f"réponse HTTP {res.status}")
        chunks, size = [], 0
        while chunk := res.read(256 * 1024):
            size += len(chunk)
            if size > limit:
                raise OSError("réponse trop volumineuse")
            chunks.append(chunk)
        if time.monotonic() >= end:
            raise TimeoutError("réponse trop lente")
        return b"".join(chunks)
    finally:
        if timer is not None:
            timer.cancel()
        conn.close()


def _remote_meta(url: str, code: str) -> dict:
    """Métadonnées d'un dashboard distant, réduites aux champs attendus."""
    meta = _http_json(f"{url}/api/share/{urllib.parse.quote(code)}")
    if not isinstance(meta, dict):
        raise ValueError("métadonnées distantes invalides")

    def text(v):
        return v[:300] if isinstance(v, str) else None

    saves = {}
    announced = meta.get("saves") if isinstance(meta.get("saves"), list) else []
    for sv in announced[-MAX_REMOTE_SAVES:]:  # les plus récentes sont à la fin
        if isinstance(sv, dict) and isinstance(sv.get("name"), str) and 0 < len(sv["name"]) <= 300:
            hours = sv.get("playHours")
            saves[sv["name"]] = {"name": sv["name"], "saveDate": text(sv.get("saveDate")), "dateKey": text(sv.get("dateKey")),
                                 "playHours": hours if isinstance(hours, (int, float)) and 0 <= hours < 1e9 else 0}  # exclut NaN et Infinity
    latest = text(meta.get("latest"))
    return {"ok": meta.get("ok") is True, "error": text(meta.get("error")), "owner": text(meta.get("owner")),
            "saves": list(saves.values()), "latest": latest if latest in saves else None}


def purge_remote_snapshots(rid: str, keep=()):
    """Supprime les données reçues d'un dashboard distant, sauf les identifiants à garder."""
    for d in SAVES_DIR.glob(f"r-{rid[:8]}-*"):
        if d.name not in keep and d.is_dir():
            shutil.rmtree(d, ignore_errors=True)


def trim_remote_snapshots(remote: dict, keep=()):
    """Garde les 20 snapshots écrits le plus récemment d'un dashboard distant (LOCK doit être tenu).
    La sauvegarde active, la dernière annoncée et celles de keep passent en premier."""
    keep = {*keep, (read_json(INDEX_FILE, {}) or {}).get("active"), _remote_sid(remote["id"], remote.get("latest") or "")}

    def rank(d: Path):
        f = d / "dashboard-data.json"
        return d.name in keep, f.stat().st_mtime if f.exists() else 0

    dirs = sorted((d for d in SAVES_DIR.glob(f"r-{remote['id'][:8]}-*") if d.is_dir()), key=rank, reverse=True)
    for d in dirs[MAX_REMOTE_SNAPSHOTS:]:
        shutil.rmtree(d, ignore_errors=True)


def _remote_sid(rid: str, name: str) -> str:
    return "r-" + rid[:8] + "-" + hashlib.sha1(name.encode("utf-8")).hexdigest()[:10]


def fetch_remote_snapshot(remote: dict, name: str, sid: str, keep=()) -> bool:
    base = remote["url"].rstrip("/")
    try:
        data = json.loads(_http_bytes(f"{base}/api/share/{urllib.parse.quote(remote['code'])}/data?name={urllib.parse.quote(name)}").decode("utf-8"))
        if not isinstance(data, dict):
            return False
        with LOCK:
            # retiré pendant le téléchargement : ne rien laisser sur le disque
            current = next((r for r in load_remotes() if r.get("id") == remote["id"]), None)
            if current is None:
                return False
            write_data_files(snapshot_dir(sid), data, allow_nan=False)
            trim_remote_snapshots(current, {sid, *keep})
    except Exception:
        return False
    return True


def sync_remote(remote: dict) -> bool:
    """Télécharge les métadonnées et la dernière sauvegarde d'un dashboard distant. True si la dernière a changé.
    Aucun verrou n'est tenu pendant les appels réseau (sinon interblocage si l'adresse pointe vers ce serveur)."""
    base = remote["url"].rstrip("/")
    try:
        meta = _remote_meta(base, remote["code"])
    except Exception:
        return False
    if not meta["ok"]:
        return False
    session = "Distant · " + (meta["owner"] or remote["url"])
    latest_name = meta["latest"]
    if latest_name:
        sid_latest = _remote_sid(remote["id"], latest_name)
        if not snapshot_exists(sid_latest):
            fetch_remote_snapshot(remote, latest_name, sid_latest)
    changed = False
    with LOCK:
        # l'utilisateur a pu retirer ce dashboard ou changer de suivi pendant les appels réseau
        items = load_remotes()
        current = next((it for it in items if it.get("id") == remote["id"]), None)
        if current is None:
            return False
        current.update({"owner": meta["owner"], "savesCount": len(meta["saves"]), "latest": latest_name, "session": session,
                        "lastSync": datetime.now().astimezone().isoformat(timespec="seconds")})
        remote = current
        index = ensure_index()
        keep = [e for e in index["saves"] if e.get("remote") != remote["id"]]
        sids = set()
        for sv in meta["saves"]:
            sid = _remote_sid(remote["id"], sv["name"])
            sids.add(sid)
            keep.append({"id": sid, "name": sv["name"], "sourceFile": sv["name"], "saveDate": sv.get("saveDate"), "dateKey": sv.get("dateKey"),
                         "playHours": sv.get("playHours") or 0, "importedAt": remote["lastSync"], "role": "remote", "remote": remote["id"],
                         "session": session, "folder": False, "remoteSave": True})
        index["saves"] = keep
        purge_remote_snapshots(remote["id"], sids)
        if latest_name and remote.get("follow") and (remote.get("activatedLatest") != latest_name or index.get("active") != _remote_sid(remote["id"], latest_name)
                                                     or not ACTIVE_JSON.exists()):
            sid_latest = _remote_sid(remote["id"], latest_name)
            try:
                activate_snapshot(sid_latest)
                index["active"] = sid_latest
                remote["activatedLatest"] = latest_name
                changed = True
            except FileNotFoundError:
                pass  # pas encore reçue ou illisible : redemandée au prochain cycle
        write_json(INDEX_FILE, index)
        save_remotes(items)
        trim_remote_snapshots(remote)
    return changed


def api_remotes_list() -> dict:
    return {"ok": True, "remotes": load_remotes()}


def api_remote_preview(req: dict) -> tuple[int, dict]:
    code = (req.get("code") or "").strip()
    base, host = _split_share_code(code)
    url = ("https://" + host) if host else (req.get("url") or "").strip().rstrip("/")
    if not url:
        return 400, {"ok": False, "error": "Ce code ne contient pas d'adresse : utilisez le code complet copié depuis le Partage de l'owner (format NARV-XXXX-XXXX@adresse)."}
    try:
        meta = _remote_meta(url, base)
    except Exception:
        return 502, {"ok": False, "error": "Dashboard owner injoignable. L'owner doit être connecté avec son application ouverte."}
    if not meta.get("ok"):
        return 400, {"ok": False, "error": meta.get("error") or "Code refusé par le dashboard owner."}
    return 200, {"ok": True, "owner": meta.get("owner"), "saves": len(meta.get("saves", [])), "latest": meta.get("latest"), "url": url}


def api_remote_connect(req: dict) -> tuple[int, dict]:
    code = (req.get("code") or "").strip()
    base, host = _split_share_code(code)
    url = ("https://" + host) if host else (req.get("url") or "").strip().rstrip("/")
    code = base
    if not url:
        return 400, {"ok": False, "error": "Code incomplet : copiez le code complet depuis le Partage de l'owner."}
    if not re.match(r"^https?://[A-Za-z0-9_.:\-]+(/[A-Za-z0-9_./\-]*)?$", url):
        return 400, {"ok": False, "error": "Adresse invalide : indiquez l'adresse du dashboard (ex. https://mon-dashboard.tunnelmole.net)."}
    if not code:
        return 400, {"ok": False, "error": "Code d'accès manquant."}
    try:
        meta = _remote_meta(url, code)
    except Exception:
        return 502, {"ok": False, "error": "Dashboard distant injoignable à cette adresse."}
    if not meta.get("ok"):
        return 400, {"ok": False, "error": meta.get("error") or "Code d'accès refusé par le dashboard distant."}
    if not meta.get("saves"):
        return 400, {"ok": False, "error": "Ce dashboard n'a encore aucune sauvegarde à partager."}
    with LOCK:
        items = load_remotes()
        existing = next((r for r in items if r["url"].rstrip("/") == url and r["code"] == code), None)
        if existing is None:
            existing = {"id": secrets.token_hex(6), "url": url, "code": code, "createdAt": datetime.now().astimezone().isoformat(timespec="seconds")}
            items.append(existing)
        for r in items:
            if r is not existing:
                r["follow"] = False
        existing["follow"] = True
        existing["activatedLatest"] = None
        save_remotes(items)
    changed = sync_remote(existing)
    if changed:
        STATE["generation"] += 1
    existing = next((r for r in load_remotes() if r["id"] == existing["id"]), existing)
    return 200, {"ok": True, "remote": existing, "saves": len(meta.get("saves", []))}


def api_remote_action(req: dict) -> tuple[int, dict]:
    rid = str(req.get("id") or "")
    action = str(req.get("action") or "")
    with LOCK:
        items = load_remotes()
        r = next((x for x in items if x["id"] == rid), None)
        if r is None:
            return 404, {"ok": False, "error": "Dashboard distant introuvable."}
        if action == "remove":
            items = [x for x in items if x["id"] != rid]
            save_remotes(items)
            with_rem = rid
        else:
            with_rem = None
            for x in items:
                x["follow"] = (x["id"] == rid)
                if x["id"] == rid:
                    x["activatedLatest"] = None
            save_remotes(items)
    if action == "remove":
        with LOCK:
            index = ensure_index()
            index["saves"] = [e for e in index["saves"] if e.get("remote") != with_rem]
            write_json(INDEX_FILE, index)
            purge_remote_snapshots(with_rem)
        return 200, {"ok": True}
    if action == "follow":
        changed = sync_remote(r)
        if changed:
            STATE["generation"] += 1
        return 200, {"ok": True, "follow": rid, "changed": changed}
    return 400, {"ok": False, "error": "Action inconnue."}


def remotes_sync_all():
    items = load_remotes()
    if not items:
        return False
    changed = False
    for r in items:
        try:
            if sync_remote(r):
                changed = True
        except Exception as exc:
            log_server(f"Sync distant : {exc}")
    if changed:
        STATE["generation"] += 1
    return changed



# ---------------------------------------------------------------------------
# Comptes et accès par panneau
# ---------------------------------------------------------------------------

ALL_TABS = ["overview", "power", "resources", "map", "diag", "flows", "sim", "logistics", "planner", "compare", "inventory", "poles"]
ACCOUNTS_FILE = ROOT / "data" / "accounts.json"
SESSIONS = {}  # jeton -> {"username": ..., "exp": timestamp}
SESSION_COOKIE = "narvalo_session"
LOGIN_FAILURES = {}  # uid -> {"count": échecs publics de suite, "until": timestamp}


def _hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return "pbkdf2$" + salt.hex() + "$" + dk.hex()


def _check_password(password: str, stored: str) -> bool:
    try:
        _, salt, dk = stored.split("$")
        calc = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 120_000)
        return secrets.compare_digest(calc.hex(), dk)
    except Exception:
        return False


def load_accounts() -> dict:
    data = read_json(ACCOUNTS_FILE, None)
    if not isinstance(data, dict) or not isinstance(data.get("users"), list):
        data = {"users": []}
    return data


def save_accounts(data: dict):
    write_json(ACCOUNTS_FILE, data)


DEFAULT_TABS = ["overview", "power", "resources", "map", "diag", "flows", "sim", "logistics", "planner", "compare", "inventory", "poles"]


def app_role(user: dict) -> str:
    return "app_admin" if str(user.get("role", "")).lower() in ("admin", "app_admin") else "user"


def user_public(u: dict) -> dict:
    role = app_role(u)
    return {"id": u.get("id"), "username": u.get("username"), "role": role,
            "tabs": list(ALL_TABS) if role == "app_admin" else (clean_tabs(u.get("tabs")) or list(DEFAULT_TABS)),
            "panelRole": u.get("panelRole"), "panelOwner": u.get("panelOwner"), "panelOwnerName": u.get("panelOwnerName"),
            "createdAt": u.get("createdAt"), "lastLogin": u.get("lastLogin")}


def clean_tabs(tabs) -> list:
    if tabs == "all" or tabs is True:
        return list(ALL_TABS)
    if not isinstance(tabs, (list, tuple)):
        return []
    return [t for t in ALL_TABS if t in tabs]


def api_accounts_list() -> dict:
    with LOCK:
        data = load_accounts()
        users = [user_public(u) for u in data["users"]]
        return {"ok": True, "users": users, "tabs": ALL_TABS}


def _drop_sessions(uid: str, keep: str | None = None):
    for tok in [t for t, v in list(SESSIONS.items()) if v.get("uid") == uid and t != keep]:
        SESSIONS.pop(tok, None)


def api_accounts_save(req: dict, token: str | None = None) -> tuple[int, dict]:
    username = (req.get("username") or "").strip()
    if not re.match(r"^[A-Za-z0-9_. -]{3,32}$", username):
        return 400, {"ok": False, "error": "Identifiant invalide : 3 à 32 caractères, lettres, chiffres, espace, point, tiret ou souligné."}
    password = req.get("password") or ""
    tabs = clean_tabs(req.get("tabs"))
    role = "app_admin" if str(req.get("role") or "") in ("admin", "app_admin") else "user"
    if req.get("tabs") == "all":
        tabs = list(ALL_TABS)
    with LOCK:
        data = load_accounts()
        existing = next((u for u in data["users"] if u.get("id") == req.get("id")), None)
        dup = next((u for u in data["users"] if u.get("username", "").lower() == username.lower() and u is not existing), None)
        if dup:
            return 409, {"ok": False, "error": "Un compte porte déjà cet identifiant."}
        if existing is None:
            if len(password) < 4:
                return 400, {"ok": False, "error": "Mot de passe trop court (4 caractères minimum)."}
            existing = {"id": "u-" + secrets.token_hex(6), "username": username, "createdAt": datetime.now().astimezone().isoformat(timespec="seconds"),
                        "panelRole": None, "panelOwner": None}
            data["users"].append(existing)
        else:
            existing["username"] = username
            if password:
                if len(password) < 4:
                    return 400, {"ok": False, "error": "Mot de passe trop court (4 caractères minimum)."}
                existing["pw"] = _hash_password(password)
        if "pw" not in existing:
            existing["pw"] = _hash_password(password)
        existing["tabs"] = tabs or list(DEFAULT_TABS)
        existing["role"] = role
        save_accounts(data)
        if password:
            # l'administrateur qui change son propre mot de passe garde sa session en cours
            _drop_sessions(existing["id"], keep=token)
        return 200, {"ok": True, "user": user_public(existing)}


def api_accounts_delete(uid: str) -> tuple[int, dict]:
    with LOCK:
        data = load_accounts()
        before = len(data["users"])
        data["users"] = [u for u in data["users"] if u.get("id") != uid]
        if len(data["users"]) == before:
            return 404, {"ok": False, "error": "Compte introuvable."}
        save_accounts(data)
        _drop_sessions(uid)
        _drop_codes([uid])
    return 200, {"ok": True}


def api_login(req: dict, public: bool = False) -> tuple[int, dict]:
    import time as _time
    username = (req.get("username") or "").strip()
    password = req.get("password") or ""
    with LOCK:
        data = load_accounts()
        user = next((u for u in data["users"] if u.get("username", "").lower() == username.lower()), None)
        fails = LOGIN_FAILURES.setdefault(user["id"], {"count": 0, "until": 0}) if user and public else None
        if fails and _time.time() < fails["until"]:
            return 429, {"ok": False, "error": "Trop d'essais : patientez quelques minutes avant de réessayer."}
        ok = bool(user and _check_password(password, user.get("pw", "")))
        if fails and not ok:
            fails["count"] += 1
            if fails["count"] >= 5:
                fails["until"] = _time.time() + min(300, 2 ** fails["count"])
        if ok:
            LOGIN_FAILURES.pop(user["id"], None)
            user["lastLogin"] = datetime.now().astimezone().isoformat(timespec="seconds")
            save_accounts(data)
            token = secrets.token_urlsafe(32)
            SESSIONS[token] = {"uid": user["id"], "username": user["username"], "exp": _time.time() + 7 * 86400}
            up = user_public(user)
            return 200, {"ok": True, "token": token, "user": up}
    _time.sleep(0.8)
    return 401, {"ok": False, "error": "Identifiant ou mot de passe incorrect."}


def api_register(req: dict, public: bool) -> tuple[int, dict]:
    username = (req.get("username") or "").strip()
    password = req.get("password") or ""
    if not re.match(r"^[A-Za-z0-9_. -]{3,32}$", username):
        return 400, {"ok": False, "error": "Identifiant invalide : 3 à 32 caractères (lettres, chiffres, espace, point, tiret, souligné)."}
    if len(password) < 4:
        return 400, {"ok": False, "error": "Mot de passe trop court (4 caractères minimum)."}
    with LOCK:
        data = load_accounts()
        if any(u.get("username", "").lower() == username.lower() for u in data["users"]):
            return 409, {"ok": False, "error": "Cet identifiant est déjà pris."}
        first = len(data["users"]) == 0
        if first and public:
            return 403, {"ok": False, "error": "Le premier compte (administrateur) doit être créé depuis la machine qui héberge le dashboard."}
        u = {"id": "u-" + secrets.token_hex(6), "username": username, "pw": _hash_password(password),
             "role": "app_admin" if first else "user",
             "tabs": list(ALL_TABS) if first else list(DEFAULT_TABS), "panelRole": None, "panelOwner": None,
             "createdAt": datetime.now().astimezone().isoformat(timespec="seconds")}
        data["users"].append(u)
        save_accounts(data)
    st, res = api_login({"username": username, "password": password})
    if st == 200:
        res["firstAccount"] = first
    return st, res


def session_user(token: str | None) -> dict | None:
    import time as _time
    if not token:
        return None
    v = SESSIONS.get(token)
    if not v or v.get("exp", 0) < _time.time():
        SESSIONS.pop(token, None)
        return None
    with LOCK:
        data = load_accounts()
        u = next((x for x in data["users"] if x.get("id") == v.get("uid")), None)
    if u is None:
        return None
    up = user_public(u)
    return {"username": u["username"], "role": up["role"], "tabs": up["tabs"], "uid": u["id"],
            "panelRole": u.get("panelRole"), "panelOwner": u.get("panelOwner"), "panelOwnerName": u.get("panelOwnerName")}


# ---------------------------------------------------------------------------
# Requêtes API
# ---------------------------------------------------------------------------

def api_saves() -> dict:
    with LOCK:
        index = ensure_index()
        saves = []
        for s in index["saves"]:
            clean = {k: v for k, v in s.items() if k not in ("uploadedFile",)}
            clean["available"] = snapshot_exists(s["id"])
            saves.append(clean)
        return {"ok": True, "active": index.get("active"), "saves": saves}


def api_import(filename: str, body: bytes) -> tuple[int, dict]:
    filename = Path(filename or "sauvegarde.sav").name
    if not filename.lower().endswith(".sav"):
        return 400, {"ok": False, "error": "Le fichier doit avoir l'extension .sav."}
    if len(body) < 1000:
        return 400, {"ok": False, "error": "Fichier vide ou trop petit pour être une sauvegarde Satisfactory."}
    sid = time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(2)
    sdir = snapshot_dir(sid)
    sdir.mkdir(parents=True, exist_ok=True)
    sav_path = sdir / "save.sav"
    sav_path.write_bytes(body)
    # EXTRACT_LOCK d'abord : on attend la fin d'une analyse en cours sans bloquer le reste du serveur
    with EXTRACT_LOCK, LOCK:
        ok, log = run_extraction(sav_path, source_name=filename)
        if not ok or not ACTIVE_JSON.exists():
            # On conserve le fichier refusé et son journal pour diagnostic (hors index des saves).
            FAILED_DIR.mkdir(parents=True, exist_ok=True)
            fail_dir = FAILED_DIR / sid
            try:
                sdir.rename(fail_dir)
            except Exception:
                fail_dir = sdir
            try:
                (fail_dir / "log.txt").write_text(log or "(journal vide)", encoding="utf-8")
                write_json(fail_dir / "meta.json", {
                    "filename": filename, "size": len(body), "failedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
                    "reason": classify_import_error(log)[0], "detail": classify_import_error(log)[1],
                })
            except Exception:
                pass
            friendly, detail = classify_import_error(log)
            log_server(f"IMPORT FAILED file={filename!r} size={len(body)} dir={fail_dir.name} detail={detail!r}")
            return 500, {
                "ok": False,
                "error": friendly,
                "detail": detail,
                "log": log[-6000:],
                "failedId": sid,
                "keptFile": f"data/saves/_failed/{fail_dir.name}/save.sav",
            }
        log_server(f"IMPORT OK file={filename!r} size={len(body)} id={sid}")
        save_snapshot(sid)
        index = ensure_index()
        entry = entry_from_active(sid, source_name=filename, imported_at=datetime.now().astimezone().isoformat(timespec="seconds"))
        entry["sourceFile"] = filename
        index["saves"] = [s for s in index["saves"] if s.get("id") != sid]
        index["saves"].insert(0, entry)
        index["active"] = sid
        write_json(INDEX_FILE, index)
        return 200, {"ok": True, "id": sid, "save": entry, "log": log[-2000:]}


def api_activate(sid: str) -> tuple[int, dict]:
    if not sid:
        return 400, {"ok": False, "error": "Identifiant de sauvegarde manquant."}
    with LOCK:
        index = ensure_index()
        entry = next((s for s in index["saves"] if s.get("id") == sid), None)
        if entry is None:
            return 404, {"ok": False, "error": "Sauvegarde introuvable dans l'index."}
        if entry.get("folder"):
            # afficher une sauvegarde précise : on la fixe, sinon le suivi revient à la plus récente
            cfg = load_config()
            le = latest_of(index, entry.get("session") or "")
            if le and entry.get("id") == le["id"]:
                cfg["pin"] = None
            else:
                cfg["pin"] = sid
            cfg["follow"] = entry.get("session")
            save_config(cfg)
        if entry.get("folder") and not snapshot_exists(sid):
            done = extract_entry(entry, activate=False)
            if done is None:
                return 503, {"ok": False, "error": EXTRACT_BUSY}
            if not done:
                return 500, {"ok": False, "error": "Impossible d'analyser cette sauvegarde.", "log": STATE["error"]}
            le = latest_of(index, entry.get("session") or "")
            if le and entry.get("id") == le["id"]:
                entry["loadedMtime"] = entry.get("mtime")
        elif not snapshot_exists(sid):
            # snapshot absent : on retente l'extraction depuis le fichier .sav conservé
            sav_path = snapshot_dir(sid) / "save.sav"
            if not sav_path.exists():
                return 404, {"ok": False, "error": "Les données de cette sauvegarde sont introuvables."}
            if not EXTRACT_LOCK.acquire(blocking=False):
                return 503, {"ok": False, "error": EXTRACT_BUSY}
            try:
                ok, log = run_extraction(sav_path, source_name=entry.get("sourceFile"))
            finally:
                EXTRACT_LOCK.release()
            if not ok:
                return 500, {"ok": False, "error": "Impossible de recalculer cette sauvegarde.", "log": log[-3000:]}
            save_snapshot(sid)
            fresh = entry_from_active(sid, source_name=entry.get("sourceFile"), is_original=entry.get("isOriginal", False))
            entry.update({k: fresh[k] for k in ("name", "saveDate", "saveVersion", "buildVersion", "playHours",
                                               "resourceCount", "productionMW", "consumptionMW", "fixedBuildings")})
        activate_snapshot(sid)
        index["active"] = sid
        write_json(INDEX_FILE, index)
        return 200, {"ok": True, "active": sid, "save": entry}


# ---------------------------------------------------------------------------
# Serveur HTTP
# ---------------------------------------------------------------------------

class DashboardHandler(SimpleHTTPRequestHandler):
    server_version = "SatisfactoryDashboard/1.0"
    timeout = 60  # une connexion muette ne garde pas son thread indéfiniment

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):  # silence les logs d'accès
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("X-Content-Type-Options", "nosniff")
        # pas de script-src ni style-src : index.html utilise des scripts et styles intégrés
        self.send_header("Content-Security-Policy",
                         "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        super().end_headers()

    def _json(self, status: int, obj: dict):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _cookie(self, name: str) -> str | None:
        raw = self.headers.get("Cookie") or ""
        for part in raw.split(";"):
            k, _, v = part.strip().partition("=")
            if k == name:
                return urllib.parse.unquote(v)
        return None

    def _auth(self) -> dict:
        local = not self._is_public()
        u = session_user(self._cookie(SESSION_COOKIE))
        if u is None:
            return {"local": local, "authenticated": False, "username": None, "role": None, "tabs": [], "uid": None, "panelRole": None, "panelOwner": None}
        return {"local": local, "authenticated": True, "username": u["username"], "role": u["role"], "tabs": u["tabs"], "uid": u["uid"],
                "panelRole": u.get("panelRole"), "panelOwner": u.get("panelOwner"), "panelOwnerName": u.get("panelOwnerName")}

    def _is_app_admin(self, au: dict) -> bool:
        return bool(au.get("authenticated") and au.get("role") in ("admin", "app_admin"))

    def _is_public(self) -> bool:
        """Vrai si la requête arrive par le tunnel public (Cloudflare) ou un autre hôte que la machine locale."""
        host = (self.headers.get("Host") or "").lower()
        if host.startswith("["):
            host = host[1:host.find("]")] if "]" in host else host
        else:
            host = host.split(":")[0]
        if host not in ("localhost", "127.0.0.1", "::1"):
            return True
        for h in ("CF-Connecting-IP", "CF-Ray", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto"):
            if self.headers.get(h):
                return True
        return False

    def _static_allowed(self, path: str) -> bool:
        """Seuls fichiers servis, en local comme en public : le dashboard et ses assets."""
        p = urllib.parse.unquote(path or "/")
        if not self.path.startswith("/") or "\\" in p or "\x00" in p:
            return False
        parts = [x for x in p.split("/") if x]
        if any(x in ("..", ".") for x in parts):
            return False
        if p in ("/", "/index.html", "/favicon.ico"):
            return True
        # tout /assets/... (CSS, JS, données du dashboard, carte, icônes) sauf les listings de dossier
        return p.startswith("/assets/") and not p.endswith("/")

    def _data_denied(self) -> bool:
        """Vrai si la requête vise les données du dashboard sans connexion."""
        # comparer le fichier réellement servi : l'URL peut l'écrire autrement (%64ata, //data, DATA)
        target = Path(self.translate_path(self.path)).resolve()
        return target.is_relative_to(ACTIVE_JS.parent.resolve()) and not self._auth()["authenticated"]

    def _drain(self):
        """Lit un petit corps refusé, sinon la fermeture peut faire perdre la réponse au client."""
        try:
            length = int(self.headers.get("Content-Length", "0") or 0)
            if 0 < length <= 2 * 1024 * 1024:
                self.rfile.read(length)
        except Exception:
            pass

    def _origin_allowed(self) -> bool:
        """Refuse les requêtes envoyées par une page d'un autre site. Sans Origin, ce n'est pas un navigateur."""
        origin = self.headers.get("Origin")
        if origin is None:
            return True
        netloc = origin.partition("://")[2].lower()
        return bool(netloc) and netloc in ((self.headers.get(h) or "").lower() for h in ("Host", "X-Forwarded-Host"))

    def _deny_public(self):
        self._drain()
        self._json(403, {
            "ok": False,
            "error": "Action réservée à la machine locale : l'import et le changement de sauvegarde ne sont pas disponibles depuis l'URL publique (consultation uniquement).",
        })

    def _read_body(self, limit: int) -> bytes | None:
        try:
            length = int(self.headers.get("Content-Length", "0") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > limit:
            return None
        chunks = []
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 1024 * 1024))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/saves":
            if not self._auth().get("authenticated"):
                self._json(401, {"ok": False, "error": "Connexion requise."})
                return
            if self._is_public():
                self._json(200, {"ok": True, "public": True, "active": None, "saves": []})
                return
            try:
                self._json(200, api_saves())
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path.startswith(SHARE_API_PREFIX):
            rest = path[len(SHARE_API_PREFIX):]
            if rest.endswith("/data"):
                q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
                cid = rest[:-len("/data")]
                status, payload = share_data_by_code(cid, (q.get("name") or [""])[0])
                if isinstance(payload, bytes):
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    try:
                        # par morceaux : le délai du socket s'applique à chaque écriture entière
                        for i in range(0, len(payload), 64 * 1024):
                            self.wfile.write(payload[i:i + 64 * 1024])
                    except Exception:
                        pass
                else:
                    self._json(status, {"ok": False, "error": payload})
                return
            self._json(*share_meta_by_code(rest))
            return
        if path in ("/api/share", "/api/remotes"):
            au = self._auth()
            if not au.get("authenticated"):
                self._json(401, {"ok": False, "error": "Connexion requise."})
                return
            if path == "/api/remotes" and (self._is_public() or not self._is_app_admin(au)):
                self._json(403, {"ok": False, "error": "Action réservée à l'administrateur de l'application sur la machine locale."})
                return
            try:
                self._json(200, api_share_state(au) if path == "/api/share" else api_remotes_list())
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/auth/me":
            self._json(200, dict(self._auth(), ok=True))
            return
        if path == "/api/accounts":
            au = self._auth()
            if not self._is_app_admin(au):
                self._json(403, {"ok": False, "error": "Gestion des comptes réservée à l'administrateur de l'application."})
                return
            try:
                self._json(200, api_accounts_list())
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/state":
            au = self._auth()
            if not au["authenticated"]:
                self._json(401, {"ok": False, "error": "Connexion requise."})
                return
            try:
                self._json(200, api_state(au["local"] and self._is_app_admin(au)))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path in ("/api/sessions", "/api/compare/options", "/api/compare") and not self._auth()["authenticated"]:
            self._json(401, {"ok": False, "error": "Connexion requise."})
            return
        if path == "/api/sessions":
            try:
                with LOCK:
                    index = ensure_index()
                self._json(200, folder_summary(index, self._is_public()))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/compare/options":
            if "compare" not in self._auth()["tabs"]:
                self._json(403, {"ok": False, "error": "Ce panneau n'est pas autorisé pour votre compte."})
                return
            try:
                self._json(200, api_compare_options(self._is_public()))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/compare":
            if "compare" not in self._auth()["tabs"]:
                self._json(403, {"ok": False, "error": "Ce panneau n'est pas autorisé pour votre compte."})
                return
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            try:
                self._json(*api_compare((q.get("a") or [""])[0], (q.get("b") or [""])[0], self._is_public()))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/health":
            public = self._is_public()
            self._json(200, {"ok": True, "public": public, "instance": INSTANCE_ID} | ({} if public else {"root": str(ROOT)}))
            return
        if not self._static_allowed(path) or self._data_denied():
            self.send_error(404, "Not found")
            return
        super().do_GET()

    def do_HEAD(self):
        path = urllib.parse.urlsplit(self.path).path
        if not self._static_allowed(path) or self._data_denied():
            self.send_error(404, "Not found")
            return
        super().do_HEAD()

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        if not self._origin_allowed():
            self._drain()
            self._json(403, {"ok": False, "error": "Requête refusée : elle vient d'un autre site."})
            return
        length = self.headers.get("Content-Length") or "0"
        if path != "/api/import" and length.isdecimal() and int(length) > MAX_JSON:
            self._drain()
            self._json(413, {"ok": False, "error": "Requête trop volumineuse."})
            return
        if path in ("/api/import", "/api/activate", "/api/session"):
            au = self._auth()
            if not au.get("authenticated"):
                self._json(401, {"ok": False, "error": "Connexion requise."})
                return
            if self._is_public() or not self._is_app_admin(au):
                self._json(403, {"ok": False, "error": "Action réservée à l'administrateur de l'application sur la machine locale."})
                return
        if path == "/api/auth/register":
            try:
                body = self._read_body(MAX_JSON) or b""
                req = json.loads(body.decode("utf-8") or "{}")
                status, res = api_register(req, self._is_public())
                if status == 200:
                    tok = res.pop("token")
                    cookie = f"{SESSION_COOKIE}={urllib.parse.quote(tok)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800"
                    if (self.headers.get("X-Forwarded-Proto") or "").lower() == "https" or (self.headers.get("Origin") or "").startswith("https://"):
                        cookie += "; Secure"
                    data = json.dumps(res, ensure_ascii=False).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Set-Cookie", cookie)
                    self.end_headers()
                    self.wfile.write(data)
                    return
                self._json(status, res)
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/panel/join":
            au = self._auth()
            if not au.get("authenticated") or au.get("local"):
                self._json(401, {"ok": False, "error": "Connectez-vous avec un compte pour rejoindre un panel."})
                return
            try:
                body = self._read_body(MAX_JSON) or b""
                req = json.loads(body.decode("utf-8") or "{}")
                self._json(*api_panel_join(au, req))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/panel/member":
            au = self._auth()
            if not au.get("authenticated"):
                self._json(401, {"ok": False, "error": "Connexion requise."})
                return
            try:
                body = self._read_body(MAX_JSON) or b""
                req = json.loads(body.decode("utf-8") or "{}")
                self._json(*api_panel_member(au, req))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/auth/login":
            try:
                body = self._read_body(MAX_JSON) or b""
                req = json.loads(body.decode("utf-8") or "{}")
                status, res = api_login(req, self._is_public())
                if status == 200:
                    tok = res.pop("token")
                    cookie = f"{SESSION_COOKIE}={urllib.parse.quote(tok)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800"
                    if (self.headers.get("X-Forwarded-Proto") or "").lower() == "https" or (self.headers.get("Origin") or "").startswith("https://"):
                        cookie += "; Secure"
                    data = json.dumps(res, ensure_ascii=False).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Set-Cookie", cookie)
                    self.end_headers()
                    self.wfile.write(data)
                    return
                self._json(status, res)
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/auth/logout":
            tok = self._cookie(SESSION_COOKIE)
            if tok:
                SESSIONS.pop(tok, None)
            data = json.dumps({"ok": True}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Set-Cookie", f"{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
            self.end_headers()
            self.wfile.write(data)
            return
        if path in ("/api/share", "/api/remotes", "/api/remote/connect", "/api/remote/preview"):
            au = self._auth()
            if not au.get("authenticated"):
                self._json(401, {"ok": False, "error": "Connexion requise."})
                return
            if path != "/api/share" and (self._is_public() or not self._is_app_admin(au)):
                self._json(403, {"ok": False, "error": "Action réservée à l'administrateur de l'application sur la machine locale."})
                return
            try:
                body = self._read_body(MAX_JSON) or b""
                req = json.loads(body.decode("utf-8") or "{}")
                if path == "/api/share":
                    act = req.get("action") or ""
                    if act == "create":
                        self._json(*api_share_create(au))
                    elif act == "revoke":
                        try:
                            self._json(*api_share_revoke(au))
                        finally:
                            stop_unused_tunnel_later()
                    else:
                        self._json(400, {"ok": False, "error": "Action inconnue."})
                elif path == "/api/remotes":
                    self._json(*api_remote_action(req))
                elif path == "/api/remote/preview":
                    self._json(*api_remote_preview(req))
                else:
                    self._json(*api_remote_connect(req))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path in ("/api/accounts", "/api/accounts/delete"):
            au = self._auth()
            if not self._is_app_admin(au):
                self._json(403, {"ok": False, "error": "Gestion des comptes réservée à l'administrateur de l'application."})
                return
            try:
                body = self._read_body(MAX_JSON) or b""
                req = json.loads(body.decode("utf-8") or "{}")
                if path == "/api/accounts":
                    self._json(*api_accounts_save(req, self._cookie(SESSION_COOKIE)))
                else:
                    try:
                        self._json(*api_accounts_delete(str(req.get("id") or "")))
                    finally:
                        stop_unused_tunnel_later()
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/import" and self._is_public():
            self._deny_public()
            return
        if path == "/api/session" and self._is_public():
            self._deny_public()
            return
        if path == "/api/session":
            try:
                body = self._read_body(MAX_JSON) or b''
                req = json.loads(body.decode("utf-8") or "{}")
                self._json(*api_follow(str(req.get("session") or ""), req.get("pin") or None))
            except Exception as exc:
                self._json(500, {"ok": False, "error": f"Erreur interne : {exc}"})
            return
        if path == "/api/activate" and self._is_public():
            self._deny_public()
            return
        if path == "/api/import":
            if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/octet-stream":
                self._json(415, {"ok": False, "error": "Type de contenu non pris en charge."})
                return
            try:
                length = int(self.headers.get("Content-Length", "0") or 0)
            except ValueError:
                length = 0
            if length > MAX_UPLOAD:
                self._json(413, {"ok": False, "error": "Fichier trop volumineux (limite 150 Mo)."})
                return
            body = self._read_body(MAX_UPLOAD)
            if body is None:
                self._json(400, {"ok": False, "error": "Fichier manquant ou taille invalide."})
                return
            filename = urllib.parse.unquote(self.headers.get("X-Filename", "sauvegarde.sav"))
            try:
                status, payload = api_import(filename, body)
            except Exception as exc:
                traceback.print_exc()
                status, payload = 500, {"ok": False, "error": f"Erreur interne pendant l'import : {exc}"}
            self._json(status, payload)
            return
        if path == "/api/activate":
            body = self._read_body(MAX_JSON)
            if not body:
                self._json(400, {"ok": False, "error": "Requête vide."})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
                sid = str(payload.get("id", ""))
            except Exception:
                self._json(400, {"ok": False, "error": "Requête JSON invalide."})
                return
            try:
                status, res = api_activate(sid)
            except FileNotFoundError as exc:
                status, res = 404, {"ok": False, "error": str(exc)}
            except Exception as exc:
                traceback.print_exc()
                status, res = 500, {"ok": False, "error": f"Erreur interne : {exc}"}
            self._json(status, res)
            return
        self._json(404, {"ok": False, "error": "Route inconnue."})


class DashboardServer(ThreadingHTTPServer):
    daemon_threads = True
    # sous Windows, SO_REUSEADDR laisserait un autre processus écouter sur le même port
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class DashboardServerV6(DashboardServer):
    address_family = socket.AF_INET6

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        except Exception:
            pass
        super().server_bind()


def bind_servers(port: int):
    """Écoute sur 127.0.0.1 et ::1. OSError si le port est pris, même seulement en IPv6."""
    httpd = DashboardServer(("127.0.0.1", port), DashboardHandler)
    try:
        return httpd, DashboardServerV6(("::1", port), DashboardHandler)
    except OSError as exc:
        # EACCES : port tenu en exclusivité par un autre processus. Les autres erreurs : IPv6 indisponible.
        if exc.errno in (errno.EADDRINUSE, errno.EACCES):
            httpd.server_close()
            raise
        return httpd, None


def main(argv=None):
    ap = argparse.ArgumentParser(description="Serveur local du dashboard Satisfactory")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--open", action="store_true", help="ouvre le navigateur sur le dashboard")
    ns = ap.parse_args(argv)
    globals()["ACTIVE_PORT"] = ns.port
    if FROZEN and not os.environ.get("NARVALO_EMBED"):
        ns.open = True
    url = f"http://localhost:{ns.port}/"
    try:
        httpd, httpd6 = bind_servers(ns.port)
    except OSError as exc:
        # port déjà utilisé : probablement le serveur est déjà lancé
        print(f"Le port {ns.port} est déjà utilise ({exc}).")
        if ns.open:
            try:
                # ne pas ouvrir la page d'un autre programme qui occuperait le port
                running = _http_json(f"http://127.0.0.1:{ns.port}/api/health", 3).get("ok") is True
            except Exception:
                running = False
            if running:
                print(f"Ouverture du dashboard deja lance : {url}")
                webbrowser.open(url)
                return 0
        return 1
    rebuild_active_js()
    if httpd6 is not None:
        threading.Thread(target=httpd6.serve_forever, name="dashboard-v6", daemon=True).start()
    atexit.register(stop_tunnel)
    with LOCK:
        drop_orphan_codes()
        index = ensure_index()
        try:
            if ensure_follow(index):
                STATE["generation"] += 1
        except Exception as exc:
            log_server(f"Analyse initiale : {exc}")
    threading.Thread(target=watcher, name="saves-watcher", daemon=True).start()
    print(f"Dashboard Satisfactory : {url}")
    print(f"Racine : {ROOT}")
    print("Sauvegardes : data/saves/  -  Ctrl+C pour arreter le serveur.")
    sys.stdout.flush()
    if ns.open:
        threading.Timer(0.35, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nServeur arrete.")
    finally:
        stop_tunnel()
        httpd.server_close()
        if httpd6 is not None:
            try:
                httpd6.shutdown()
                httpd6.server_close()
            except Exception:
                pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
