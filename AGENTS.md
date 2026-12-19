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
  Routes (react-router): `/` landing (no site header): sticky full-screen three.js hero (`components/WeightroomHero.tsx`, lazy-loaded) whose voxels scatter away on scroll as the Games / Models section rises over it; the hero stays behind the page as its backdrop, and the section's title + toggle dock into a fixed top bar once scrolled to the top. The Games panel (`components/games/SlatePanel.tsx`) is the full slate with day nav + all/top-50 filter; a game expands its analysis (`GameDetail`) in place. URL state: `/?date=YYYY-MM-DD&filter=top50&game=<id>`. (On `main` the Games tab is still the separate `/games[/:date]` page; on `site-redesign` those URLs redirect to `/`.) The Models panel (`components/models/ModelsPanel.tsx`) is Community Picks for the same day, with My Models / a model's page / the builder swapped in place (on `models-tab`). `/models/account` is the only other page; other `/models*` URLs redirect to `/`. `/auth/verified` redirects to `/`.
  Theme in `frontend/src/index.css` `:root` (primary `#D85A30`, secondary `#005030`; chart series colours in `components/games/charts.tsx` were checked for colour-blind separation). Font: Syne Mono.
- Run locally: `backend/venv/bin/uvicorn app.main:app --port 8000 --reload` (from `backend/`) and `npm run dev` (from `frontend/`, http://localhost:5173; dev uses the local API). Refresh local `data/collect.db` from the server first (see below).
- `backend/app/` FastAPI: `main.py` routes, `auth.py`, `games.py`, `pregame.py`, `models_api.py` (the Models tab on the model engine, see "Model engine"), `engine/` (the engine itself); `models.py` + the legacy routes (`/user-models`, `/create-model`, `/community-models`, ...) serve last season's tables and go away when the new Models tab ships. CORS allows localhost:5173/5174 + weightroom.io, with credentials (the session cookie).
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

## Model engine (`backend/app/engine/`, on `models-tab`, not yet on `main`)

Users' models are ridge regressions on point-in-time KenPom; picks are priced against the consensus morning line. Built 2026-12-19 from the `modelTesting/` study (untracked sandbox in the models-tab worktree; `results/report.md`).
- **Training data** = master.db `train_games` (`training.py`, `scripts/build_training.py`): one row per game, true home team first, `h_*`/`a_*` = the 23 z-scored stats, `site` 1 / 0.5 semi-home / 0 neutral, `lg_total` (season-to-date league average). Sources: `hist` (`setAlpha` 2011-18, end-of-season KenPom = leaky, minority share only), `kp2026` (`setTarget2026` game-morning snapshots, `games2026` scores checked against ESPN's public scoreboard, cached in `data/raw/espn/`, location from fanmatch), `kp2027` (this season from collect.db: `games` + `games.site` + the game day's `kenpom_norm` + consensus morning/close lines; refreshed daily, not trained on).
- **Bases** (`common.BASES`): Modern = last season only, Hybrid = 80% of sample weight last season / 20% history, Old School = 50/50. Each user model = the base fit on its own random 80% (`models.seed`); coefficients stored as JSON in `models.coefs` (no joblib). Frozen for the season.
- **Features** (`model.py`): spread = site + 23 home−away differences; total = site + 23 home+away sums + tempo×efficiency, target total − league average. A prediction splits exactly into intercept + home court + 10 categories. **Sliders** (0–10, 5 neutral) add a tilt toward the team better in a category (`R_c` = max(½ × learned pts/SD, 1 pt)); they never scale learned weights (shooting stats get negative weights once efficiency is in the model). Only Pace acts on totals.
- **Pricing** (`pricing.py`, `calibrate.py`): P(cover) = Φ(k × trust × edge), k fit out-of-sample per base and bet type (last season by month vs FanDuel lines + this season vs morning lines), used at k − 1 SE (`model_calibration.k_use`), edge capped at the 99th percentile seen in calibration. Totals' k ≈ 0, so totals picks are rare (no edge found). EV at the side's price; stake = preset Kelly fraction × full Kelly × 100-unit fixed bankroll, max 5 u. Risk presets: Reserved ⅛ Kelly / EV ≥ 3% / 3 picks a day, Moderate ¼ / 1% / 4, Aggressive ½ / 0% / 5.
- **Tables** (master.db, `store.py`, ensured at API startup; master.db switched to WAL): `models`, `model_picks` (collect.db orientation; void = no final score 3 days after tip), `model_evals` (each model's P(home covers) / P(over) for every market it priced each day, picked or not), `model_runs` (one run per model per day = picks lock), `base_models`, `model_calibration`, `train_games`. Legacy `*MM` tables and `data/modelFits/` are left as they were.
- **Jobs**: `run_daily.sh` ends with `python -m app.engine.daily` (today's picks at the current line for every active model, refresh `kp2027`, grade); `run_odds.sh` ends with `python -m app.engine.grade` (closing line + CLV once tipped, result + units once final). `python -m app.engine.backfill [--since] [--model]` = picks for past days as of 13:00 UTC; creating a model backfills from 2026-11-15. `scripts/check_engine.py` = sanity checks (pieces add up, slider direction, EV/Kelly, reproduces the study's 54% / CLV numbers).
- **Demo models**: `scripts/seed_demo_models.py` recreates 10 of last season's models (names + sliders) under a disabled `demo` user (`is_demo = 1`), backfilled; `--wipe` removes them.
- **API** (`models_api.py`): `GET /models/meta|names|mine|{id}`, `POST /models` (2 per user, admins unlimited), `POST /models/preview` (vectorised backtest, ~10 ms), `DELETE /models/{id}` (soft), public `GET /community-picks/{date}` (grouped by game + side, no model names; sorted by community EV = EV at the average chance over every model that priced the market that day, including models that passed, from `model_evals`; "community pick" = that EV > 0, however many models took it). A model's picks and settings are owner-only.
- **Server rollout (when UAT ships):** back up master.db; from `backend/`: `venv/bin/python scripts/build_training.py` (first run fetches ~450 ESPN scoreboards, or scp `data/raw/espn/`), `venv/bin/python -m app.engine.calibrate`, `venv/bin/python scripts/check_engine.py`, optionally `venv/bin/python scripts/seed_demo_models.py`. The cron scripts pick up the jobs from the deploy.
- **Open problems:** (1) in-season retraining (frozen for now). `kp2027` rows already have the same layout and point-in-time features as `kp2026`, so a weekly job would add them to the training sources (as part of the recent share or their own weight), refit the bases, re-calibrate on a forward time split (calibration currently uses this season as out-of-sample), and refit each model with its own seed; (2) totals need better features (raw tempo/efficiency levels, possession length `aplOff`/`aplDef`, already carried in `train_games` for 2027); (3) the spread model under-predicts home margins by 0.6–1.3 pts this season; (4) de-leak history's core ratings with KenPom's `archive` endpoint (AdjEM/AdjOE/AdjDE/AdjTempo point-in-time, 2012+); (5) picks lock in the morning; no in-day EV refresh as lines move; (6) wipe or keep the demo models at launch; (7) explanations rank categories by points of predicted margin, so offense/defense lead in mismatches; consider explaining the edge instead; (8) collect.db keeps Odds API listings that are never played: postponed / canceled games, and old event ids left behind when a game moves to another date (the feed issues a new id; ~13 of ~2,000 this season, e.g. Air Force–Pacific listed 11-14, played 11-15). They never get a score, so picks on them are voided after 3 days (books void such bets too); the ETL could mark them (ESPN status, or a scored twin with the same kpids within a few days).

## Not yet migrated / known loose ends

- Legacy model scripts (`3_createBaselineTargets.py`, `4_runModels.py`, `5_analyzePerformance.py`, `runPredictionsLinear.py`, `populate_top_picks.py`, `etl/2_loadTheodds2026.py`) and `app/models.py` use season-2026 tables in `master.db` (`games2026`, `kenpom2026`, `setTarget2026`, `*MM`). Not scheduled; replaced by the model engine on `models-tab` (delete them once it ships).
- Supabase is no longer used by code on `models-tab`/UAT (auth moved in-house, see "Accounts and login"). `main` still uses it until UAT merges. Keep the `SUPABASE_*` / `VITE_SUPABASE_*` env vars until the server rollout below is done, then they can go.
- No swap on the server (deliberately skipped). Revisit if model scripts (pandas/sklearn) run on the box alongside the ETL.
- Old AWS (CloudWatch/EventBridge) scheduling was dropped in favor of cron.
- `teamsMaster.seasons` (master.db) is stale: no team lists 2027 except West Florida (kpid 374, added 2026-12-06 as a new D1 team). Nothing reads the column yet; backfill 2027 for every kpid in `kenpom_raw` season 2027 when convenient.
- Game location: neither The Odds API nor KenPom's stat endpoints say where a game is played, and the Odds API's home team is arbitrary at neutral sites (~11% of games in 2025-26, ~16% so far in 2026-27). `12_kenpom_fanmatch.py` takes KenPom fanmatch's `Home` / `Semi-Home` / `Neutral` into `games.site` (raw labels kept; Semi-Home was worth about half a home game in the 2025-26 and 2026-27 data). Deployed and backfilled on the server 2026-12-19 (both seasons; every played game has a location); the daily run covers today onward.
- **Swapped final scores (fixed and repaired on the server 2026-12-19).** At neutral sites The Odds API's *scores* feed sometimes lists home/away the other way round from its *odds* feed. The old ingest stored the scores feed's home/away scores and kpids on a row whose `home_team`/`away_team` and `odds_lines` came from the odds feed. 77 of 1,958 games this season got the wrong winner (e.g. Duke–UConn 2026-11-25 stored as Duke 63, UConn 77; Duke won 77–63). `20_odds_snapshot.py` now keeps each game's first-seen orientation and maps kpids, lines and scores by team name (it logs "listed home/away reversed" when a feed disagrees).
  - Repair done 2026-12-19 (77 rows; backup `data/collect.db.bak-fanmatch-20261219T033330Z`). `repair_reversed_games.py [--dry-run]` stays for reference; a re-run finds 0.
  - Still open: 2 games this season are off by 1–2 points in the feed itself (e.g. Florida St 113, stored 112). Last season's legacy `master.db` `games2026` has 5 partial or wrong "finals" (e.g. Denver–UMKC 32–32) and 2 swapped; `train_games` drops / fixes them via the ESPN check.
- New D1 teams: when the odds log warns "team names not in teamsMaster", find the kpid in `kenpom_raw`, insert a `teamsMaster` row (back up master.db first), then set the NULL `home_kpid`/`away_kpid` in `collect.db` `games` by team name.

## Working conventions

- Server writes needing sudo/cron/fstab may be blocked by the agent permission classifier; the user runs those themselves.
- Never print `.env` values or API keys in output or commits. Keys live only in the gitignored repo-root `.env` (one per machine).
- **All stored timestamps are UTC** (`YYYY-MM-DDTHH:MM:SSZ`): ETL logs, `etl_runs`, `collect.db`, new `modelDetailsMM.dateCreated` (rows before 2026-12-14 carry a `-05:00` offset). Everything shown to users is in **US Central time** (`frontend/src/lib/time.ts`; the games panel's days are Central calendar days). `collect.db` `games.game_date_et` stays Eastern (ETL field); legacy model scripts still pick their game day in Eastern.
- Verify before claiming: check `etl_runs`, `<repo>/logs/cron.log`, `systemctl is-active weightroom nginx cron`, and `free -m` (≈400 MB available is normal).
