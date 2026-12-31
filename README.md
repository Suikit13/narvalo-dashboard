# Narvalo · Satisfactory Dashboard

Web dashboard (HTML/CSS/JS, no framework) that reads **Satisfactory** `.sav` saves and turns them into
tables, charts, an interactive map, a 3D factory view and analysis tools. French by default, with
**English, Spanish and German** interface translations (language selector in the top bar and on the
login screen).

> **Windows app:** `NarvaloDashboard.exe` (native C# WinForms + WebView2 window, no browser) starts the
> local server, waits for it, opens the dashboard, and stops the server when the window is closed.
>
> **Python version:** `Ouvrir le dashboard.bat` starts `scripts/server.py` and opens
> `http://localhost:8765/`. `Ouvrir le dashboard (public).bat` additionally opens a temporary public
> URL through a Tunnelmole tunnel (read-only, login required).

---

## Features

| Tab | Content |
|---|---|
| **Overview** | Running and stopped machines, power used, batteries, factory map with the state of every machine and stopped machines per hub, list of problems to fix, main power sources and consumers, hubs. |
| **Power** | Usage rate, free power, active generators, storage, production / consumption / full-load comparison, sources, categories, per-machine-type table with sorting/filtering/search, min–max per machine and totals. |
| **Resources** | Solid and fluid rates, adaptive top consumption, consumption per resource, generator fuels and water, active recipe details. |
| **Builds map** | Game map with every building, belts, pipes, rails, cables; toggleable layers, search and filters, auto-detected industrial hubs, **Trains** animation button (trains travel along rails, station to station, following their timetables), 3D zone selection (rectangle tool), diagnostics overlay. |
| **Diagnostics** | Machines stopped, partially producing, without recipe, generators stopped or out of fuel; unconnected inputs/outputs, outputs ending on a dead-end belt, estimated under-supply and over-production, full storages, power circuits; colour coded markers on map and 3D; ranked recommendations. |
| **Production flows** | Pick a product: upstream chain from raw resources to intermediate recipes/machines with rates, consumers and net balance. Click a product to follow it, click a recipe to show its machines on the map. |
| **Simulator** | Scenario planning without touching the save: active generators per type (sliders), added units, current / full-park / custom load, balance, usage, battery autonomy. |
| **Trains & drones** | Stations, timetables, locomotives, wagons, self-driving trains, signals, drone links and unlinked stations; lines drawn on the map. |
| **Planner** | Target output for any recipe: machines per stage, total power, raw resources to extract, 250 % overclocking option. |
| **Compare** | Two saves side by side: power, added/removed/modified machines, other buildings, belt and pipe lengths, production and consumption changes, hub changes; presets "second-to-last → last" and "first → last" for the followed session; map overlay. |
| **Inventory** | Search "where are my iron plates?": total stock, storage locations (containers, tanks, wagons, drone stations, machine buffers, generator fuel) with hub and map link, reserves per resource (fuel, no consumer), reserves per hub. |
| **Industrial hubs** | Ranking of hubs: machines active/total, recipe production, consumed/produced power, idle machines, imported resources, local surplus, storage. |

### 3D factory view

Open from a hub's **3D** button, from the map toolbar **3D** rectangle tool, or from a machine's
"View in 3D around". Features: auto-detected floors with a two-handle range slider, exploded view,
walls toggle, foundations and walls with their real rotation, stylised machines per type (recognisable
silhouettes: refinery with tanks, foundry, smelter, manufacturer, assembler, constructor, miner,
pumpjack, particle accelerator ring, quantum encoder sphere, nuclear plant cooling towers…),
resource badges above machines with opaque coloured outlines (green = producing, no issue; orange =
warning: partial productivity or dead-end output; red = not producing: stopped, unpowered feed,
missing recipe, unconnected required belt; neon blue = idle without alert), real electrical cables
(yellow with neon blue stripes), belts, pipes, rails, hypertubes, poles, splitters, foundations and walls.
Select a machine to see recipe, state, power, clock and inputs/outputs per minute. **"Supplied by" /
"Supplies" / "Network in 3D"** follow the real physical connections (belts, lifts, splitters/mergers,
pipe networks). Physical links are marked with coloured discs (green upstream, blue downstream,
orange selected).

### Accounts, panels and sharing

- **Sign up / log in** on the public URL or in the Windows app (local access now also requires login).
- **Application administrator**: all panels, **Accounts** panel (create/edit/delete accounts, assign
  allowed panels, promote to application administrator), import/change saves locally, site management.
  Receiving a remote dashboard is also reserved to them, on the host machine.
  The **first account created on a fresh install automatically becomes application administrator**.
  It must be created on the host machine: sign-up from the public URL is refused until then.
- **Normal account**: only its assigned panels (default: all standard panels).
- **Panel administrator**: a normal account that generates a share code in **Sharing** becomes
  administrator of its own panel (list of members, remove members) — it is **not** an application
  administrator and cannot open Accounts.
- **Panel user**: a normal account that joins a panel with a received code becomes a user of that
  panel.
- **Remote dashboard sharing**: another local dashboard (address + code) receives **all saves** of the
  owner's followed session (metadata + latest save immediately, older saves on demand for compare; the 20 most recently received are kept on disk),
  checks every 10 s for a new save, downloads it and switches to it automatically. Removing a remote
  dashboard also deletes the data received from it.
- **Public address:** generating a code opens the tunnel, which is only published after checking that it
  reaches this server. It closes when the last code is revoked and when the server stops, even if its
  window is closed. The address
  is not kept across restarts: generate a new code to share again.
- From the public URL, **Compare** only offers saves of the session currently displayed.
- Passwords are stored salted and hashed (PBKDF2) in `data/accounts.json` (not versioned). Sessions are
  HttpOnly cookies (7 days), kept in server memory (restart logs everyone out). Changing a password closes
  the account's other sessions. Repeated wrong passwords from the public URL are delayed (up to 5 min).
- Only `index.html` and `assets/` are served, locally as well. Saves are analysed one at a time: a
  request arriving during another analysis is asked to retry.
- **Remote data limits:** 2,000 saves, 200 MB and 5 minutes per save; redirects and system proxies are
  not used.
- **Limit:** the Tunnelmole client is pinned and verified by SHA-256 before use.
- **Decisions:** public Compare is limited to the displayed session; connecting a remote dashboard is reserved to application administrators; any signed-in account may still create a share code for the followed session. The `satisfactory_save` binary comes from the `satisfactory-save` 0.11.0 package (GPLv3, bundled in `scripts/libs/`).
- **Limit:** panel permissions restrict the interface and compare API; once logged in, the active
  save data remains downloadable in the browser.

### Local save folder and saves

- On startup the server locates the Satisfactory save folder
  (`%LOCALAPPDATA%\FactoryGame\Saved\SaveGames\<id>`), groups `.sav` files by session, follows the most
  recent save of the followed session, and analyses it (10–30 s). Settings live in `data/config.json`
  (`savesDir`, `follow`, `pin`, share codes).
- Every 10 s a watcher checks for a newer save in the followed session, analyses it and reloads the
  dashboard. All saves of a session can be selected and compared. Manual `.sav` import is also
  available to the application administrator on the local machine.
- No save data is committed to git or included in release archives.

### Languages

`assets/js/i18n.js` provides interface translation (FR source, EN/ES/DE) with exact-phrase dictionary
plus DOM observer for dynamic content. The language selector is in the top bar and on the login
screen. Most dashboard shell labels, navigation, login/register, accounts/sharing windows are covered;
some analysis tables and detailed messages remain in French.

---

## Project layout

```text
Projet Satisfactory/
├─ index.html                       main page
├─ Ouvrir le dashboard.bat          local server + browser
├─ Ouvrir le dashboard (public).bat local server + public tunnel (login required)
├─ README.md / CHANGELOG.md
├─ assets/
│  ├─ css/style.css
│  ├─ js/i18n.js                    FR/EN/ES/DE interface translation
│  ├─ js/app.js                     tabs, map, import, auth UI, sharing, trains animation
│  ├─ js/analysis.js                diagnostics, flows, simulator, logistics, compare, inventory, hubs, planner
│  ├─ js/viewer3d.js                3D zone viewer
│  ├─ vendor/three.min.js           Three.js r152 (MIT)
│  ├─ data/                         generated dashboard data (NOT versioned, built from your saves)
│  └─ img/                          world map + 106 game icons
├─ data/                            local settings, accounts, cache, saves (NOT versioned)
├─ scripts/
│  ├─ extract_dashboard.py          save + Docs → dashboard data
│  ├─ server.py                     HTTP server, APIs, auth, sharing, watcher
│  └─ libs/                         satisfactory_save 0.11.0 (GPLv3)
├─ tools/NarvaloApp/                C# WinForms + WebView2 launcher sources
└─ .github/workflows/release.yml    release workflow (tags v*)
```

## Running

```powershell
# local (Python 3.13, Windows; pywebview not needed)
python scripts\server.py --open

# public temporary URL (Tunnelmole, read-only + login)
python scripts\share.py --open

# import a save / rebuild data manually
python scripts\extract_dashboard.py --save "C:\...\MySave.sav"
```

Save data is generated from the game's `Docs` folder, found in any Steam library or Epic install (`--docs` or the
`SATISFACTORY_DOCS` environment variable override it), and stored in `assets/data/`; snapshots of followed
saves are cached in `data/cache/` and `data/saves/`. The input map `assets/img/carte_monde.jpg` is
provided.

## Building

```powershell
# server bundle (PyInstaller)
python -m pip install pyinstaller
python -m PyInstaller --noconfirm --clean --name NarvaloServer --noconsole --onedir `
  --add-data "assets/img;assets/img" --add-data "assets/css;assets/css" --add-data "assets/js;assets/js" `
  --add-data "assets/vendor;assets/vendor" --add-data "index.html;." `
  --add-data "scripts/extract_dashboard.py;scripts" --add-data "scripts/game_docs.py;scripts" `
  --add-data "scripts/libs;scripts/libs" `
  scripts/server.py

# native launcher (C# WinForms + WebView2, self-contained)
cd tools\NarvaloApp
dotnet publish -c Release -r win-x64 --self-contained true -o ..\..\build\app-publish

# assemble: build\app-publish → dist\NarvaloDashboard ; dist\NarvaloServer → dist\NarvaloDashboard\server
```

## Releases

Pushing a tag `v*` triggers `.github/workflows/release.yml` (zip archive without any save data, plus
SHA-256). The Windows executable archive is attached to each release.

## Technical notes

- `satisfactory_save` 0.11.0 (GPLv3) parses saves in `scripts/libs/`.
- Labels come from the game's `fr.json` with `en-US.json` fallback.
- Save data, accounts, caches and logs are git-ignored.
- Not affiliated with Coffee Stain Studios; Satisfactory is a trademark of Coffee Stain Studios.
