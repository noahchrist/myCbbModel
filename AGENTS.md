# weightroom (myCbbModel) — agent orientation

weightroom.io: users build college-basketball prediction models (weighted linear regression on KenPom stats)
and get daily picks vs. sportsbook lines. Hobby project, ~dozen users. Facts below verified 2026-11-01.
**This repo is public — never put secret values in it** (env var *names* only).

## Architecture

```
GitHub (main) --Actions deploy--> AWS Lightsail (us-east-2, Ubuntu 22.04, 1 GB RAM, no swap, UTC)
                                    ├─ nginx :443  weightroom.io / www      -> static React build in /var/www/html
                                    ├─ nginx :443  api.weightroom.io        -> proxy 127.0.0.1:8000
                                    ├─ systemd `weightroom` = uvicorn app.main:app (FastAPI, port 8000, firewalled from internet)
                                    └─ cron 12:05 UTC run_daily.sh (KenPom + scores); cron */15 run_odds.sh (odds + live scores)
Auth: our own (`backend/app/auth.py`): username + bcrypt password in master.db `users`, HttpOnly session cookie (`wr_session`, `sessions` table). Everything is SQLite on the server's disk.
```

- `frontend/` React 19 + Vite + TS (`npm run build` -> `dist/`). API base from `VITE_API_URL` (`frontend/.env.production`, tracked, non-secret).
  Routes (react-router): `/` landing (no site header): sticky full-screen three.js hero (`components/WeightroomHero.tsx`, lazy-loaded) whose voxels scatter away on scroll as the Games / Models section rises over it; the hero stays behind the page as its backdrop, and the section's title + toggle dock into a fixed top bar once scrolled to the top. The Games panel (`components/games/SlatePanel.tsx`) is the full slate with day nav + all/top-50 filter; a game expands its analysis (`GameDetail`) in place. URL state: `/?date=YYYY-MM-DD&filter=top50&game=<id>`. (On `main` the Games tab is still the separate `/games[/:date]` page; on `site-redesign` those URLs redirect to `/`.) `/models/{mine,community,account}` (Models tab), `/auth/verified`.
  Theme in `frontend/src/index.css` `:root` (primary `#D85A30`, secondary `#005030`; chart series colours in `components/games/charts.tsx` were checked for colour-blind separation). Font: Syne Mono.
- Run locally: `backend/venv/bin/uvicorn app.main:app --port 8000 --reload` (from `backend/`) and `npm run dev` (from `frontend/`, http://localhost:5173; dev uses the local API). Refresh local `data/collect.db` from the server first (see below).
- `backend/app/` FastAPI: `main.py` routes (`/games/{date}`, `/user-models`, `/create-model`, `/community-models`, `/todays-top-picks`, ...), `models.py`, `auth.py`, `games.py`, `community.py` (`GET /community-picks/{date}`). CORS allows localhost:5173/5174 + weightroom.io, with credentials (the session cookie).
  Games tab: `pregame.py` (`GET /slate/{YYYY-MM-DD|today}`, `GET /pregame/{game_id}`) reads only `collect.db`, read-only. Consensus line = the number most books are on; line-movement chart uses the mean.
- `backend/etl/` data pipeline (see below). `backend/etl/etlVault/` = archived previous-season scripts, not run.
- `archive/` holds unused files kept for reference (old Windows setup, old home page). Nothing there is built or run.

## Server access

```
ssh -i ~/Documents/keys/LightsailDefaultKey-us-east-2.pem ubuntu@3.129.160.93     # DNS A records point here; unconfirmed whether it's a Lightsail static IP (if not, a stop/start changes it and breaks the deploy secret LIGHTSAIL_HOST)
```
- User `ubuntu` has passwordless sudo. Nothing else is deployed on this box (only the weightroom nginx sites and service), but stay inside the weightroom paths anyway.
- **Do not use VS Code Remote-SSH** — vscode-server exhausted RAM and hung the box (Oct 2026). Plain ssh only.
- If ssh connects but hangs at "banner exchange", the box is out of memory/CPU: reboot from the Lightsail console.
- When killing processes by name, `pkill -f <pattern>` also matches your own ssh command line — use `pgrep`/pids.
- Python is **3.12.16 on both machines**, managed by `uv` (in `~/.local/bin`; `uv python install 3.12`). Venv: `<repo>/backend/venv`.
  Dependencies: edit `backend/requirements.in`, then lock with `uv pip compile requirements.in --universal --python-version 3.12 -o requirements.txt` (from `backend/`); the deploy `pip install`s the lock.
  Rebuild a venv **at its final path** (`uv venv --seed --python 3.12 backend/venv`, then `uv pip install --python backend/venv/bin/python -r backend/requirements.txt`): launcher scripts hardcode the venv path, so a renamed venv breaks `uvicorn`, and `--relocatable` launchers fail under the systemd unit's PATH. `sqlite3` CLI is installed on both. `gh` CLI is installed locally (logged in as the repo owner). `main` requires an approving code-owner review, so PRs are merged by the user (admin override).
- Node is **26.15.0 on both machines**, pinned by `.nvmrc`, `frontend/package.json` `engines` and `frontend/.npmrc` `engine-strict=true` (`npm install` refuses any other major). Server: NodeSource apt repo `node_26.x`, package held (`apt-mark hold nodejs`); local: the nodejs.org installer (`/usr/local/bin/node`). To upgrade: bump all three pins, then on the server `sudo apt-mark unhold nodejs`, install the exact version, hold again. npm 11 skips install scripts unless listed in `package.json` `allowScripts` (`npm install-scripts approve <pkg>`).

## Where things live (same layout locally and on the server)

Everything is inside the repo checkout (`<repo>` = `~/myCbbModel` on the server,
`~/Documents/projects/myCbbModel` locally). `.env`, `data/` and `logs/` are gitignored.
Code finds them relative to the repo root (`backend/app/paths.py`, `backend/etl/logger.py`); `.env`
sets `DB_PATH`, `COLLECT_DB_PATH`, `ETL_LOG_DIR` to the same places explicitly.
**Never run `git clean -x` (or `-X`) in either checkout — it would delete the data, logs and secrets.**

| Path | What |
|---|---|
| `<repo>` | git checkout (server: `main`; deploy does `git pull`) |
| `<repo>/.env` | **all secrets** + path settings (server: also systemd `EnvironmentFile`). Inspect names only: `sed 's/=.*/=<redacted>/'` |
| `<repo>/data/master.db` | **app database** (SQLite): users, models, predictions, `games2026`, `teamsMaster`, `setTarget2026`, `kenpom2026`, ... |
| `<repo>/data/collect.db` | **raw collection database** written by the daily ETL (append-only) |
| `<repo>/data/raw/{odds,scores,kenpom}/YYYY-MM/*.json.gz` | full raw API responses, the only copy in that form |
| `<repo>/data/modelFits/` | users' fitted models (`modelDetailsMM.modelPath` holds filenames; old rows hold old absolute paths, resolved by filename) |
| `<repo>/logs/` | ETL logs (daily-rotated, gzipped, 30 days) + `cron.log` |
| `/var/www/html` | deployed frontend (deploy wipes and recopies it) |
| `/etc/nginx/sites-enabled/{frontend,weightroom}` | nginx vhosts; TLS by certbot 1.21 (nginx plugin; renewal runs from `certbot.timer` twice daily; `sudo certbot renew --dry-run` passed 2026-11-02; renewed Nov 2026; certs expire Feb 13 (api) / Feb 16 (apex+www) 2027 and auto-renew ~30 days before) |
| `/etc/systemd/system/weightroom.service` | backend unit |

`data/` is **not** in git — back it up separately (user keeps `master.db` backups; make sure `collect.db` + `raw/` are included).
The server is the source of truth. Local `data/` is a copy: refresh it with `sqlite3 <db> ".backup ..."` on the server + `scp` (never copy a live `.db` file directly).

## Deploy

Push to `main` -> `.github/workflows/deploy.yml` SSHes in (secrets `SSH_KEY`, `LIGHTSAIL_USER`, `LIGHTSAIL_HOST`), runs `git pull`, `pip install -r requirements.txt`, `systemctl restart weightroom`, `npm install && npm run build`, copies `dist` to `/var/www/html`, reloads nginx (~1–2 min).
**Every push to main redeploys and briefly restarts the API.** Develop on a branch; merge/push to main when ready. Check a run without `gh`:
`curl -s "https://api.github.com/repos/noahchrist/myCbbModel/actions/runs?per_page=1"` (fields: head_sha, status, conclusion).
Deploy does not touch cron, databases, or env files.

## Data collection (backend/etl) — see `backend/etl/COLLECTION.md`

- `run_daily.sh` (cron, 12:05 UTC = 6:05 AM CST / 7:05 AM CDT; shift to 11:05 for 6 AM CDT) runs, under `flock`, `10_kenpom_snapshot.py`, `12_kenpom_fanmatch.py` (where each game is played: KenPom's Home / Semi-Home / Neutral -> `games.site`), `15_polls_snapshot.py` (AP + Coaches polls from ESPN's public rankings feed, no key; weekly data, idempotent daily) then `20_odds_snapshot.py --mode scores`; `run_odds.sh` (cron every 15 min, own lock) runs `--mode odds` (spreads+totals for 8 books, change-only rows per book -> opening/closing line capture), then `--mode live-scores` (pulls scores only while a game that tipped 100 min–8 h ago has no score, so finals land within ~15 min; the daily run still sweeps 3 days back). Exit non-zero if either fails; each logs a row to `etl_runs` in `collect.db`.
- `collect.db`: `kenpom_raw` / `kenpom_norm` (PK season, snapshot_date, kpid; includes `data_through`), `games` (one row/game, score written once), `odds_lines` (one row per game + book + pull, append-only, pre-game lines only; old wide table kept as `odds_snapshots_legacy`), `polls` (AP/Coaches, one row per team per weekly poll), `kenpom_fanmatch` (KenPom's per-date game list: location + pre-game prediction; also 2025-26), `etl_runs`; views `odds_current`, `odds_closing`, `games_current`.
- `SEASON` is hardcoded in `etl/common.py` (currently **2027** = the 2026-27 season; it's KenPom's `y` value). Bump once a year.
- Replay without network: `10_kenpom_snapshot.py --replay FILE`, `12_kenpom_fanmatch.py --replay FILE...`, `20_odds_snapshot.py --odds-file A --scores-file B [--now ISO]`. **Test against a scratch copy** (set `DB_PATH`, `ETL_LOG_DIR`, `COLLECT_DB_PATH` env vars) — never against live `collect.db`.
- Team-name join: The Odds API names -> `teamsMaster.theoddsTeamName` -> `kpid`. Unmatched names are stored with NULL kpid and logged as a warning ("align team names later").

API constraints learned the hard way:
- **The Odds API**: paid 20K credits/month plan (key `THEODDS_API_KEY`; the old 500-credit free key is `THEODDS_API_KEY_FREE`, use it for tests via `--key-env`). Odds pull = 2 (spreads+totals x up to 10 books via `bookmakers=`; 11+ books doubles it), scores = 2; `/sports` is free. Each added market or group of 10 books multiplies cost. Circa (`circasports`) only returns on the paid key. Only upcoming games are served — missed odds can't be backfilled.
- **KenPom**: the per-team loop (~1,460 calls) now gets HTTP 429 with `Retry-After` ≈ 7 min. Use the 4 bulk endpoints (no `team_id`), 4 s apart. Records join to teams by `TeamName` (bulk records lack `TeamID`).
- KenPom preseason data: only `ratings` is real; other stats are placeholders (0/100/200) until `DataThrough` moves off "Beginning of season". Don't train on those snapshots.

## Site redesign (in progress, integrated on branch `UAT`)

- Branches (2026-12-18): `UAT` = integration branch, cut from `site-redesign` with the in-place games work; `site-redesign` is behind it and no longer the working branch. Work happens on branches off `UAT` and merges back into it: `games-tab` (landing Games panel / game analysis); `models-tab` (landing Models panel, accounts/login), built in a separate session. Two sessions must not share one checkout (a branch switch in one changes the other's files): use a `git worktree` per session.
- **These branches are being worked on and merged into `UAT`; nothing moves into `main` (prod) yet.** UAT stays off `main` until the user says it is ready (every push to main redeploys). `UAT`, `games-tab` and `models-tab` may be pushed to GitHub (pushing them doesn't deploy; only `main` does). Merge `origin/main` into UAT when main changes (last: 2026-12-18, KenPom possession length).
- Direction: everything moves onto the `/` landing page, built in place *beneath* the hero (game detail, model builder, community picks), instead of linking out to `/games` and `/models`. Done: games (2026-12-18; the separate `pages/GamesPage.tsx` was removed, `/games` redirects, the site header's Games link goes to `/` with `state.toGames`). Still to do: the model tiles link to `/models/*`; build those views in place. Change the layout and formatting first, then the data behind it.
- Landing internals (`pages/LandingPage.tsx`, `components/WeightroomHero.tsx`, landing block at the top of `styles/games.css`):
  - The scroll handler writes `--p` (0→1 over the first screen) on `.lp-hero`, `--lp-q` (0→1 docking progress) on `<html>`, and `scatter.current = min(1, p/0.8)`, which the hero reads each frame. It adds `.revealed` to the section once `p > 0.35`.
  - Hero: one ring of 5–6 word copies, mid height, turning slowly. A single SpotLight casts every shadow, plus a hemisphere fill. Fog follows the camera distance. On scroll each voxel flies off along its own random path, and positions depend only on `scatter`, so scrolling up reassembles exactly. While scattered, the lifting frame loop is frozen. When fully scattered, the meshes are hidden and the shadow pass stops; the drifting background voxels keep rendering as the page backdrop.
  - Section: centred `weightroom.io` + Games/Models toggle (`Toggle` component). These cross-fade into the fixed `.lp-bar` (title left, small toggle right) as they reach the top. Games panel = `SlatePanel` (any day, with the analysis expanding in place); Models panel has 3 tiles. The hidden tab's panel collapses (`max-height: 0`) after its slide.
- Game analysis renders in a light card (`.sp-detail`) inside the green panel, because the chart colours were validated on white. The `pending` status now reads "Awaiting final".
- Plan notes: `docs/plans/` (pregame-analysis.md).
- Checking UI headlessly: Chrome `--headless=new --use-angle=swiftshader --enable-unsafe-swiftshader` (minimum window width 500). IntersectionObserver never fires and the hero's build-in never finishes there, so add `--force-prefers-reduced-motion` to see the assembled hero. To screenshot a scrolled state, write a temporary same-origin wrapper `frontend/public/_shot.html` (an iframe of `/` that calls `scrollTo` after load) and delete it afterwards. Smooth scrolling doesn't run headless. Typecheck with `npx tsc --noEmit -p .` from `frontend/`. Errors in CommunityPage, CreateModelPage, ModelHistoryPage and the Recharts formatters are pre-existing.

## Accounts and login (`backend/app/auth.py`, on `models-tab`, not yet on `main`)

- Username + password; no email. Passwords: bcrypt (cost 12). Accounts moved from Supabase kept their Supabase bcrypt hash (`$2a$10$`) and are re-hashed at cost 12 on their next login.
- Session = random token in an HttpOnly, SameSite=Lax cookie `wr_session` (30 days, sliding); `sessions` stores only its sha256. `Secure` comes from env `COOKIE_SECURE` (**set `COOKIE_SECURE=1` on the server**, leave unset locally). `MAX_USERS` (default 100) closes sign-up. In-memory rate limits: 3 sign-ups per IP per hour, 10 failed logins per IP+username per 15 min (IP from nginx's `X-Real-IP`).
- **Who is calling is decided only by the `current_user` / `optional_user` dependencies.** No route takes a user id from the client; user-specific routes (`/user-models`, `/create-model`, `/delete-model/{id}`, `/model-daily-picks/{id}`) use `Depends(current_user)` and scope SQL by `user.id`. `GET /auth/me` returns `{user}` or `{user: null}` (always 200); the frontend's `AuthProvider` (`frontend/src/lib/auth.tsx`) sets its user only from `/auth/me`, login, signup and change-password responses, and drops it on any 401 (`apiFetch` in `lib/api.ts` sends the cookie with `credentials: 'include'`). Other routes: `POST /auth/signup|login|logout|change-password` (JSON only).
- Admin (from `backend/`): `venv/bin/python scripts/set_password.py --list`; `... USERNAME` prints a temporary password once (user must change it after logging in; their sessions end); `--role admin|user`; `--disable` / `--enable`. There is no self-serve reset: users ask the admin.
- `users` columns added: `username` (unique, case-insensitive), `password_hash`, `created_at`, `must_change_password`. `displayName` is kept equal to `username` (other queries read it). Schema is ensured at API startup (`ensure_auth_schema`).
- **Server rollout (when UAT merges):** (1) export from the Supabase SQL editor `select id, encrypted_password, raw_user_meta_data->>'display_name' as display_name, email_confirmed_at, created_at from auth.users;` to `data/supabase_users.csv` on the server; (2) `venv/bin/python scripts/migrate_auth.py --csv ../data/supabase_users.csv` (dry run; resolve duplicate names with `--rename ID=NAME`; the server has `noahtest1` twice), then `--apply` (backs up master.db first; old code keeps working); (3) add `COOKIE_SECURE=1` to the server `.env`, merge/deploy; (4) re-run the migration (only fills missing hashes) to catch late Supabase sign-ups; (5) delete the CSV. Users keep their display name as username and their password.

## Not yet migrated / known loose ends

- App + legacy ETL scripts (`3_createBaselineTargets.py`, `4_runModels.py`, `5_analyzePerformance.py`, `runPredictionsLinear.py`, `populate_top_picks.py`, `etl/2_loadTheodds2026.py`) still use season-2026 tables in `master.db` (`games2026`, `kenpom2026`, `setTarget2026`) and the March-Madness (`*MM`) tables. They are not scheduled. Moving them to read `collect.db` (view `games_current`, point-in-time `kenpom_norm`) is the next phase.
- Supabase is no longer used by code on `models-tab`/UAT (auth moved in-house, see "Accounts and login"). `main` still uses it until UAT merges. Keep the `SUPABASE_*` / `VITE_SUPABASE_*` env vars until the server rollout below is done, then they can go.
- No swap on the server (deliberately skipped). Revisit if model scripts (pandas/sklearn) run on the box alongside the ETL.
- Old AWS (CloudWatch/EventBridge) scheduling was dropped in favor of cron.
- `teamsMaster.seasons` (master.db) is stale: no team lists 2027 except West Florida (kpid 374, added 2026-12-06 as a new D1 team). Nothing reads the column yet; backfill 2027 for every kpid in `kenpom_raw` season 2027 when convenient.
- Game location: neither The Odds API nor KenPom's stat endpoints say where a game is played, and the Odds API's home team is arbitrary at neutral sites (~11% of games in 2025-26, ~16% so far in 2026-27). `12_kenpom_fanmatch.py` takes KenPom fanmatch's `Home` / `Semi-Home` / `Neutral` into `games.site` (raw labels kept; Semi-Home was worth about half a home game in the 2025-26 and 2026-27 data). Added 2026-12; **after the first deploy, back up `collect.db` and backfill** from `backend/etl`: `../venv/bin/python 12_kenpom_fanmatch.py --from 2025-11-03 --to 2026-04-07` then `--from 2026-11-01 --to <yesterday>` (~200 calls, 4 s apart, resumable). The daily run covers today onward.
- **Swapped final scores (fixed 2026-12-19, needs the one-time repair on the server).** At neutral sites The Odds API's *scores* feed sometimes lists home/away the other way round from its *odds* feed. The old ingest stored the scores feed's home/away scores and kpids on a row whose `home_team`/`away_team` and `odds_lines` came from the odds feed. 77 of 1,958 games this season got the wrong winner (e.g. Duke–UConn 2026-11-25 stored as Duke 63, UConn 77; Duke won 77–63). `20_odds_snapshot.py` now keeps each game's first-seen orientation and maps kpids, lines and scores by team name (it logs "listed home/away reversed" when a feed disagrees).
  - **Rollout (after the deploy):** back up `collect.db`, then from `backend/etl`: `../venv/bin/python repair_reversed_games.py --dry-run` (expect ~77), `../venv/bin/python repair_reversed_games.py`, then the fanmatch backfill above (or `12_kenpom_fanmatch.py --rematch` if it already ran).
  - Still open: 2 games this season are off by 1–2 points in the feed itself (e.g. Florida St 113, stored 112). Last season's legacy `master.db` `games2026` has 5 partial or wrong "finals" (e.g. Denver–UMKC 32–32) and 2 swapped.
- New D1 teams: when the odds log warns "team names not in teamsMaster", find the kpid in `kenpom_raw`, insert a `teamsMaster` row (back up master.db first), then set the NULL `home_kpid`/`away_kpid` in `collect.db` `games` by team name.

## Working conventions

- Server writes needing sudo/cron/fstab may be blocked by the agent permission classifier; the user runs those themselves.
- Never print `.env` values or API keys in output or commits. Keys live only in the gitignored repo-root `.env` (one per machine).
- **All stored timestamps are UTC** (`YYYY-MM-DDTHH:MM:SSZ`): ETL logs, `etl_runs`, `collect.db`, new `modelDetailsMM.dateCreated` (rows before 2026-12-14 carry a `-05:00` offset). Everything shown to users is in **US Central time** (`frontend/src/lib/time.ts`; the games panel's days are Central calendar days). `collect.db` `games.game_date_et` stays Eastern (ETL field); legacy model scripts still pick their game day in Eastern.
- Verify before claiming: check `etl_runs`, `<repo>/logs/cron.log`, `systemctl is-active weightroom nginx cron`, and `free -m` (≈400 MB available is normal).
