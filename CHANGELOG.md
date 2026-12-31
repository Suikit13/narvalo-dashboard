# Changelog

## v2.2.0 — Redesigned interface, reliable Compare, game found on any drive

- Redesigned interface: side menu in four groups so all 12 sections are visible, one strip of aligned key figures, simpler tables, larger game icons, no more gradients or glows. Each colour has one meaning: orange for production, blue for consumption, green for running, red for stopped.
- Overview: factory map with the state of every machine, stopped machines per hub, and a "To fix" list that opens Diagnostics on the right filter.
- Power: one comparison of production, consumption and full-load demand replaces the donuts and repeated figures.
- Diagnostics: checks with nothing to report are grouped on one line, and each problem has the same name everywhere.
- Removed figures that were hard-coded for one save (uranium waste, component and machine counts), and the "key takeaways" panel that relied on some of them.
- Lighter tables: category (Power), recipe consumption and summary (Hubs), position and location count (Inventory) and active generators (Simulator) columns removed.
- Compare: modified machines are now listed, foundations and walls no longer show up as false differences, and buildings stacked on several floors are told apart.
- The game is found in any Steam library or Epic install. If its `Docs` folder is missing, the import says so; `SATISFACTORY_DOCS` can point to it.
- Accounts without access to Overview open on their first allowed panel instead of an empty page.
- Fixed translated interfaces switching back to French when the page updated.
- The release archive now includes the English launch scripts.

## v2.1.3 — Privacy cleanup, pinned tunnel client, complete interface dictionary

- Removed the author's personal Windows paths and Steam ID from `extract_dashboard.py`; the default save is detected from `%LOCALAPPDATA%\FactoryGame\Saved\SaveGames`.
- Tunnelmole binary downloads are verified against a pinned SHA-256 hash (`f9215c75…bc06`) in both `share.py` and the server; mismatching files are refused.
- GitHub private vulnerability reporting enabled; repository made public with no save data in history.
- Added English launch scripts `Open dashboard.bat` and `Open dashboard (public).bat`.
- Expanded FR/EN/ES/DE interface dictionary to cover all page headings, analysis table headers, map toolbar and import dialog labels (detailed analysis sentences remain French).
- Documented decisions: public Compare limited to the displayed session; remote dashboard connection reserved to application administrators; any signed-in account may create a share code for the followed session; `satisfactory_save` comes from the `satisfactory-save` 0.11.0 package (GPLv3, bundled in `scripts/libs/`).

## v2.1.2 — Security fixes (pull request #1, thanks AcnoLite)

- Security: stricter checks on data received from remote dashboards, on public requests, on accounts and on share codes. Updating is recommended.
- Share codes belong to the account that created them; codes from earlier versions are managed by application administrators. Deleting an account removes its codes; codes left by already deleted accounts are removed at startup.
- The public address is verified before use, closes with the last share code or the server, and is no longer reused after a restart.
- Receiving a remote dashboard is reserved to application administrators; removing one deletes its received data. At most 20 received saves are kept per remote dashboard.
- From the public URL, Compare is limited to the session currently displayed, and repeated wrong passwords are delayed.
- Changing a password closes the account's other sessions. An expired session returns to the login screen.
- Saves are analysed one at a time, without blocking the rest of the server when requested by a guest.
- `share.py`: fixed the check of the public address, which always failed; the localhost.run host key is now remembered.

## v2.1.1 — Multi-instance Windows app (automatic port)

- The Windows app now picks the first free port (8765, 8766, …) and tells its background server and `tunnelUrl` manager to use it, so two copies can run side by side (used for the two-instance sharing test).
- The automatic background tunnel follows the chosen port, so a share code created from either instance points to the right dashboard.
- WebView2 profile is per port to avoid cache conflicts between instances.

## v2.1.0 — Share by single code, automatic tunnel, confirmation

- Generating a share code starts the public tunnel automatically in the background (Tunnelmole); the owner no longer launches the public address by hand.
- The code now carries the owner's dashboard address: `NARV-XXXX-XXXX@host`. The guest only pastes this single code.
- Before receiving saves, the guest is asked to confirm ("Do you want to receive these saves?" with owner name, save count and latest save); nothing is downloaded until confirmed.
- The guest's app (Windows or Python) resolves the address from the code and receives all saves, then each new save automatically every 10 seconds.

## v2.0.0 — Internationalisation and public repository

- Interface translations: **English, Spanish, German** (language selector in the top bar and on the login screen; dictionary-based translator for the dashboard shell and dynamic content).
- Repository documentation translated to English; public repository, history cleaned of any save data.
- Previous releases with historical save archives removed.

## v1.9.0 — Windows app requires login like the web app

- No automatic local administrator: on `localhost` as on the public URL you must log in or sign up.
- **Accounts** panel only for application administrators; local save import and activation reserved to them.
- Normal accounts only see their assigned panels; panel administrators manage their own code and members.
- Fresh install: the first registered account becomes application administrator.
- Dashboard data files are only served after login, including locally.

## v1.8.0 — Sign-up, application and panel roles

- Public page with **Log in** and **Sign up** tabs (free creation of a normal account).
- Roles: **application administrator** (all panels + accounts management), **normal account**, **panel administrator** (normal account sharing its own panel via code), **panel user** (normal account joining a panel with a code). Panel administrators are never application administrators.
- Sharing window: my panel (code, members, removal), join a panel with a code, and receive saves from another dashboard (local).

## v1.7.0 — Centered, opaque Accounts and Sharing windows

- Accounts and Sharing dialogs open in the centre of the app with opaque background and border; two-column layout.

## v1.6.0 — Dashboard sharing by code

- **Sharing** button: generate a code (`NARV-XXXX-XXXX`) for the followed session, revoke it.
- A guest dashboard (address + code) receives all saves of the session (latest displayed immediately, older ones listed in the comparator and downloaded on demand).
- Every 10 seconds the guest checks for a new owner save, downloads and displays it automatically.

## v1.5.0 — Native .NET (WebView2) application replacing pywebview

- New `NarvaloDashboard.exe` written in C# WinForms + WebView2 (self-contained .NET 8), no more pythonnet/pywebview dependency.
- Launches `server/NarvaloServer.exe`, waits for readiness, shows the dashboard, stops the server on close.

## v1.4.0 — Windowed app and per-panel accounts

- True native application window (WebView2).
- Public URL login screen; data and scripts loaded only after login; each account only sees its allowed panels; administrator sees everything.
- **Accounts** button on the local machine: create, edit, delete accounts, tick allowed panels.

## v1.3.0 — Windows application and moving trains

- `NarvaloDashboard.exe` launcher.
- Map **Trains** button: trains travel along rails, station to station, according to their timetables (computed animation).

## v1.2.0 — Save folder tracking and planner

- No save data in the repository or archives; server reads the game's save folder.
- Saves grouped by session; **Follow** shows the most recent one and updates automatically when a new save appears.
- Compare presets "second-to-last → last" and "first → last"; free choice among all saves.
- **Planner** tab: target rate for a recipe → machines per stage, power, raw resources, 250 % overclocking.

## v1.1.1 — 3D diagnostic badges

- Badge outline colours: green (producing, no issue), red (not producing), orange (measured warning), neon blue (idle, no alert).
- Belt lifts are no longer treated as dead ends; estimates no longer colour badges.

## v1.1.0 — Inventory, industrial hubs, physical network and bottlenecks

- Inventory search across storage locations.
- Hub ranking (production, power, idle machines, imported resources, surplus, storage).
- Physical network tracking (belt ports, conveyor chains, splitters/mergers, pipe networks) with "Supplied by", "Supplies", "Network in 3D".
- Diagnostics: unconnected inputs/outputs, dead-end outputs, estimated under-supply and over-production, full storages, ranked recommendations.

## v1.0.0 — Dashboard, map, 3D view and analyses

- Overview, power, resources tabs; builds map with layers, search and filters.
- 3D zone view with floor slider, exploded view, walls, real rotations, stylised machines, resource badges, striped cables.
- Local `.sav` import with multiple saves and error diagnostics; temporary read-only public URL.
- Diagnostics, production flows, power simulator, trains & drones, save comparator.

Earlier history (v0.x) was not tracked.
