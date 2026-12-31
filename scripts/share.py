#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Partage public du dashboard Satisfactory (URL accessible hors du réseau local).

Fournisseurs de tunnel gérés, sans compte :
  1. Tunnelmole (tools/tmole.exe, téléchargé automatiquement si besoin) — recommandé ;
  2. localhost.run (via ssh.exe) — secours.

Le script :
- démarre le serveur local (scripts/server.py) s'il ne tourne pas déjà ;
- ouvre le tunnel vers le port local 8765 ;
- récupère l'URL publique, vérifie qu'elle répond bien en LECTURE SEULE, puis l'affiche ;
- l'URL reste active tant que cette fenêtre / ce processus tourne.

Accès public : consultation uniquement. Le serveur refuse /api/import, /api/activate
et l'accès aux fichiers internes (data/saves, scripts, tools…) pour les requêtes qui
arrivent par le tunnel. L'import et le changement de sauvegarde restent disponibles
uniquement sur http://localhost:8765/ depuis cette machine.

Usage :
    python scripts/share.py
    python scripts/share.py --open
    python scripts/share.py --provider tunnelmole|localhostrun|auto --open
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from datetime import datetime
from pathlib import Path

from server import kill_with_parent

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = ROOT / "tools"
TMOLE = TOOLS_DIR / "tmole.exe"
TMOLE_URL = "https://tunnelmole.com/downloads/tmole.exe"
# Empreinte SHA-256 du binaire Tunnelmole épinglé (tools/tmole.exe version 1.0.x, décembre 2026)
TMOLE_SHA256 = "f9215c75c66c5ee3f00821cbd1f07b7b5c3f98abc50ea97453221e2ad268bc06"


def _file_sha256(path: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()
DATA_DIR = ROOT / "data"
URL_FILE = DATA_DIR / "public_url.txt"
SHARE_LOG = DATA_DIR / "share.log"
SERVER_LOG = DATA_DIR / "server_auto.log"
KNOWN_HOSTS = DATA_DIR / "known_hosts"
URL_RE = {
    "tunnelmole": re.compile(r"https://[a-zA-Z0-9][a-zA-Z0-9.-]*\.tunnelmole\.net"),
    "localhostrun": re.compile(r"https://[a-zA-Z0-9][a-zA-Z0-9.-]*\.lhr\.life"),
}
ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")


def log(msg: str, also_file: bool = True):
    stamp = datetime.now().strftime("%H:%M:%S")
    print(f"[{stamp}] {msg}", flush=True)
    if also_file:
        try:
            DATA_DIR.mkdir(exist_ok=True)
            with SHARE_LOG.open("a", encoding="utf-8") as f:
                f.write(f"[{datetime.now().astimezone().isoformat(timespec='seconds')}] {msg}\n")
        except Exception:
            pass


def local_health(port: int, timeout: float = 1.2) -> dict | None:
    for host in ("127.0.0.1", "localhost"):
        try:
            with urllib.request.urlopen(f"http://{host}:{port}/api/health", timeout=timeout) as r:
                data = json.loads(r.read().decode("utf-8"))
                if isinstance(data, dict) and data.get("ok"):
                    return data
        except Exception:
            continue
    return None


def ensure_local_server(port: int) -> tuple[bool, subprocess.Popen | None]:
    """Retourne (serveur_démarré_par_nous, processus)."""
    if local_health(port):
        log(f"Serveur local déjà actif sur http://localhost:{port}/")
        return False, None
    DATA_DIR.mkdir(exist_ok=True)
    log("Démarrage du serveur local du dashboard…")
    env = dict(os.environ)
    env["PYTHONUNBUFFERED"] = "1"
    kwargs = {"cwd": str(ROOT), "env": env, "stdout": open(SERVER_LOG, "a", encoding="utf-8"), "stderr": subprocess.STDOUT}
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.Popen([sys.executable, str(ROOT / "scripts" / "server.py"), "--port", str(port)], **kwargs)
    for _ in range(40):
        time.sleep(0.3)
        if local_health(port):
            log("Serveur local prêt.")
            return True, proc
        if proc.poll() is not None:
            break
    log("Impossible de démarrer le serveur local. Vérifiez data/server_auto.log.")
    return False, proc


def stop_server(proc: subprocess.Popen):
    """Arrête le serveur local et le tunnel qu'il a pu lancer pour un code de partage."""
    if os.name == "nt":
        # terminate() laisserait tourner tmole.exe, processus enfant du serveur
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
    else:
        proc.terminate()


def ensure_tmole() -> Path | None:
    if TMOLE.exists() and TMOLE.stat().st_size > 1_000_000:
        if _file_sha256(TMOLE) == TMOLE_SHA256:
            return TMOLE
        log("tmole.exe local ne correspond pas à l'empreinte attendue : retéléchargement…")
    TOOLS_DIR.mkdir(exist_ok=True)
    log("Tunnelmole introuvable : téléchargement depuis tunnelmole.com (environ 39 Mo)…")
    tmp = TMOLE.with_suffix(".download.exe")
    # shortcut: aucune empreinte vérifiée, à épingler dès que l'éditeur en publie une pour une version fixe
    try:
        req = urllib.request.Request(TMOLE_URL, headers={"User-Agent": "SatisfactoryDashboard/1.0"})
        with urllib.request.urlopen(req, timeout=180) as r, tmp.open("wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            done = 0
            last = 0
            while True:
                chunk = r.read(1024 * 256)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if done - last > 8 * 1024 * 1024:
                    last = done
                    if total:
                        log(f"  téléchargement tmole : {done * 100 // total} %")
        if total and done != total:
            raise OSError("téléchargement incomplet")
        if _file_sha256(tmp) != TMOLE_SHA256:
            raise OSError("empreinte SHA-256 de tmole.exe incorrecte")
        os.replace(tmp, TMOLE)
        log("tmole.exe téléchargé (empreinte vérifiée).")
        return TMOLE
    except Exception as exc:
        try:
            tmp.unlink(missing_ok=True)
        except Exception:
            pass
        log(f"Téléchargement de Tunnelmole impossible : {exc}")
        return None


def find_ssh() -> str | None:
    exe = shutil.which("ssh") or shutil.which("ssh.exe")
    if exe:
        return exe
    cand = Path(os.environ.get("WINDIR", r"C:\Windows")) / "System32" / "OpenSSH" / "ssh.exe"
    return str(cand) if cand.exists() else None


def public_check(public_url: str, instance: str | None) -> bool:
    """Vérifie que l'URL publique mène à notre serveur ET qu'il la traite en lecture seule."""
    try:
        req = urllib.request.Request(public_url.rstrip("/") + "/api/health", headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=15) as r:
            data = json.loads(r.read(64 * 1024).decode("utf-8"))
        return bool(instance and data.get("public") is True and data.get("instance") == instance)
    except Exception:
        return False


def tunnel_command(provider: str, port: int):
    if provider == "tunnelmole":
        tm = ensure_tmole()
        if not tm:
            return None
        return [str(tm), str(port)]
    if provider == "localhostrun":
        ssh = find_ssh()
        if not ssh:
            log("ssh.exe introuvable : fournisseur localhost.run indisponible.")
            return None
        return [
            ssh, "-T",
            # clé retenue à la première connexion, puis refusée si elle change
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", f'UserKnownHostsFile="{KNOWN_HOSTS.as_posix()}"',
            "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3",
            "-o", "ExitOnForwardFailure=yes",
            "-o", "ConnectTimeout=15",
            "-R", f"80:127.0.0.1:{port}",
            "nokey@localhost.run",
        ]
    return None


def attempt_provider(provider: str, port: int, wait_url: float, check_timeout: float, logf):
    """Lance un fournisseur, attend l'URL et vérifie la lecture seule. Retourne (proc, url) ou None."""
    cmd = tunnel_command(provider, port)
    if not cmd:
        return None
    label = "Tunnelmole" if provider == "tunnelmole" else "localhost.run"
    log(f"Ouverture du tunnel {label}…")
    env = dict(os.environ)
    env["NO_COLOR"] = "1"
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    try:
        proc = subprocess.Popen(
            cmd, cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
            text=True, encoding="utf-8", errors="replace", bufsize=1, env=env, creationflags=creationflags,
        )
    except Exception as exc:
        log(f"  Impossible de lancer {label} : {exc}")
        return None
    kill_with_parent(proc)

    found = {"url": None}
    lines: list[str] = []

    def reader():
        try:
            for raw in proc.stdout:
                clean = ANSI_RE.sub("", raw).rstrip("\r\n")
                if len(clean) > 400:
                    clean = clean[:400] + "…"
                if clean.strip():
                    lines.append(clean)
                    if len(lines) > 120:
                        del lines[:40]
                    try:
                        logf.write(clean + "\n")
                        logf.flush()
                    except Exception:
                        pass
                if found["url"] is None:
                    m = URL_RE[provider].search(raw)
                    if m:
                        found["url"] = m.group(0)
        except Exception:
            pass

    threading.Thread(target=reader, daemon=True).start()

    deadline = time.time() + wait_url
    while time.time() < deadline and found["url"] is None and proc.poll() is None:
        time.sleep(0.25)

    url = found["url"]
    ok = False
    if url:
        log(f"  URL obtenue : {url} — vérification de l'accès public…")
        instance = (local_health(port) or {}).get("instance")
        end = time.time() + check_timeout
        while time.time() < end:
            if proc.poll() is not None:
                break
            if public_check(url, instance):
                ok = True
                break
            time.sleep(1.5)
    if ok:
        return proc, url

    if not url:
        log(f"  {label} : aucune URL publique obtenue.")
    else:
        log(f"  {label} : l'URL ne répond pas correctement en lecture seule.")
    for line in lines[-8:]:
        print("    " + line)
    try:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
    except Exception:
        pass
    return None


def main(argv=None):
    ap = argparse.ArgumentParser(description="Partage public (tunnel) du dashboard Satisfactory")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--open", action="store_true", help="ouvre l'URL publique dans le navigateur")
    ap.add_argument("--provider", choices=["auto", "tunnelmole", "localhostrun"], default="auto",
                    help="fournisseur de tunnel (auto : Tunnelmole puis localhost.run)")
    ap.add_argument("--timeout", type=int, default=45, help="délai max d'attente de l'URL par fournisseur (secondes)")
    ns = ap.parse_args(argv)

    started_server, server_proc = ensure_local_server(ns.port)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    try:
        URL_FILE.unlink(missing_ok=True)
    except Exception:
        pass
    logf = open(SHARE_LOG, "a", encoding="utf-8")

    providers = []
    if ns.provider in ("auto", "tunnelmole"):
        providers.append("tunnelmole")
    if ns.provider in ("auto", "localhostrun") and find_ssh():
        providers.append("localhostrun")
    if not providers:
        log("Aucun fournisseur de tunnel disponible.")
        if started_server and server_proc is not None:
            stop_server(server_proc)
        return 1

    active = None
    used_provider = None
    for provider in providers:
        active = attempt_provider(provider, ns.port, ns.timeout, 25, logf)
        if active:
            used_provider = provider
            break

    code = 0
    if not active:
        log("Impossible d'obtenir une URL publique fonctionnelle. Vérifiez la connexion Internet ou réessayez.")
        code = 1
    else:
        proc, url = active
        provider_name = "Tunnelmole" if used_provider == "tunnelmole" else "localhost.run"
        try:
            URL_FILE.write_text(url + "\n", encoding="utf-8")
        except Exception:
            pass
        log("=" * 70)
        log(f"  URL PUBLIQUE DU DASHBOARD (lecture seule, via {provider_name}) :")
        log("  " + url)
        log("=" * 70)
        log("  • Partagez ce lien : il fonctionne depuis Internet, hors de votre réseau local.")
        log("  • Les visiteurs voient le dashboard, la carte et les graphiques, sans pouvoir importer de save.")
        log("  • L'import et le changement de sauvegarde restent disponibles uniquement sur http://localhost:8765/.")
        log("  • L'URL est temporaire et reste active tant que cette fenêtre / ce processus tourne.")
        if ns.open:
            try:
                webbrowser.open(url)
            except Exception:
                pass
        try:
            while proc.poll() is None:
                time.sleep(0.5)
            log("Le tunnel s'est arrêté (processus terminé).")
        except KeyboardInterrupt:
            log("Arrêt du partage public…")
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except Exception:
                    proc.kill()
        except Exception:
            pass
        try:
            URL_FILE.unlink(missing_ok=True)
        except Exception:
            pass
        log("Tunnel fermé : l'URL publique n'est plus active.")

    if started_server and server_proc is not None and server_proc.poll() is None:
        stop_server(server_proc)
    return code


if __name__ == "__main__":
    raise SystemExit(main())
