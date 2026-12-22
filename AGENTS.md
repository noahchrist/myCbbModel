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
                                    └─ cron 12:05 UTC run_daily.sh (KenPom + scores); cron */15 run_odds.sh (odds)
Auth: Supabase (JWT verified in backend/app/auth.py). Everything else is SQLite on the server's disk.
```

- `frontend/` React 19 + Vite + TS (`npm run build` -> `dist/`). API base from `VITE_API_URL` (`frontend/.env.production`, tracked, non-secret).
- `backend/app/` FastAPI: `main.py` routes (`/games/{date}`, `/user-models`, `/create-model`, `/community-models`, `/todays-top-picks`, ...), `models.py`, `auth.py`, `games.py`. CORS allows localhost:5173 + weightroom.io.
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

- `run_daily.sh` (cron, 12:05 UTC = 6:05 AM CST / 7:05 AM CDT; shift to 11:05 for 6 AM CDT) runs, under `flock`, `10_kenpom_snapshot.py`, `12_kenpom_fanmatch.py` (where each game is played: KenPom's Home / Semi-Home / Neutral -> `games.site`), `14_espn_schedule.py` (ESPN's public scoreboard, no key, today + 2 days: fills `games.site` early, since fanmatch's API only serves dates up to today and books open lines the day before), `15_polls_snapshot.py` (AP + Coaches polls from ESPN's public rankings feed, no key; weekly data, idempotent daily) then `20_odds_snapshot.py --mode scores`; `run_odds.sh` (cron every 15 min, own lock) runs `--mode odds` (spreads+totals for 8 books, change-only rows per book -> opening/closing line capture), then `--mode live-scores` (pulls scores only while a game that tipped 100 min–8 h ago has no score, so finals land within ~15 min; the daily run still sweeps 3 days back), then `14_espn_schedule.py --match-only` (location for games the odds feed just added, from the stored ESPN schedule). Exit non-zero if either fails; each logs a row to `etl_runs` in `collect.db`.
- `collect.db`: `kenpom_raw` / `kenpom_norm` (PK season, snapshot_date, kpid; includes `data_through`), `games` (one row/game, score written once), `odds_lines` (one row per game + book + pull, append-only, pre-game lines only; old wide table kept as `odds_snapshots_legacy`), `polls` (AP/Coaches, one row per team per weekly poll), `kenpom_fanmatch` (KenPom's per-date game list: location + pre-game prediction; also 2025-26), `espn_schedule` (ESPN's schedule for the next days: home team + neutral flag), `etl_runs`; views `odds_current`, `odds_closing`, `games_current`.
- `SEASON` is hardcoded in `etl/common.py` (currently **2027** = the 2026-27 season; it's KenPom's `y` value). Bump once a year.
- Replay without network: `10_kenpom_snapshot.py --replay FILE`, `12_kenpom_fanmatch.py --replay FILE...`, `20_odds_snapshot.py --odds-file A --scores-file B [--now ISO]`. **Test against a scratch copy** (set `DB_PATH`, `ETL_LOG_DIR`, `COLLECT_DB_PATH` env vars) — never against live `collect.db`.
- Team-name join: The Odds API names -> `teamsMaster.theoddsTeamName` -> `kpid`. Unmatched names are stored with NULL kpid and logged as a warning ("align team names later").

API constraints learned the hard way:
- **The Odds API**: paid 20K credits/month plan (key `THEODDS_API_KEY`; the old 500-credit free key is `THEODDS_API_KEY_FREE`, use it for tests via `--key-env`). Odds pull = 2 (spreads+totals x up to 10 books via `bookmakers=`; 11+ books doubles it), scores = 2; `/sports` is free. Each added market or group of 10 books multiplies cost. Circa (`circasports`) only returns on the paid key. Only upcoming games are served — missed odds can't be backfilled.
- **KenPom**: the per-team loop (~1,460 calls) now gets HTTP 429 with `Retry-After` ≈ 7 min. Use the 4 bulk endpoints (no `team_id`), 4 s apart. Records join to teams by `TeamName` (bulk records lack `TeamID`).
- KenPom preseason data: only `ratings` is real; other stats are placeholders (0/100/200) until `DataThrough` moves off "Beginning of season". Don't train on those snapshots.

## Not yet migrated / known loose ends

- App + legacy ETL scripts (`3_createBaselineTargets.py`, `4_runModels.py`, `5_analyzePerformance.py`, `runPredictionsLinear.py`, `populate_top_picks.py`, `etl/2_loadTheodds2026.py`) still use season-2026 tables in `master.db` (`games2026`, `kenpom2026`, `setTarget2026`) and the March-Madness (`*MM`) tables. They are not scheduled. Moving them to read `collect.db` (view `games_current`, point-in-time `kenpom_norm`) is the next phase.
- Supabase: used only for auth; Postgres is unused (an old design). Don't remove the env vars.
- No swap on the server (deliberately skipped). Revisit if model scripts (pandas/sklearn) run on the box alongside the ETL.
- Old AWS (CloudWatch/EventBridge) scheduling was dropped in favor of cron.
- `teamsMaster.seasons` (master.db) is stale: no team lists 2027 except West Florida (kpid 374, added 2026-12-06 as a new D1 team). Nothing reads the column yet; backfill 2027 for every kpid in `kenpom_raw` season 2027 when convenient.
- Game location: neither The Odds API nor KenPom's stat endpoints say where a game is played, and the Odds API's home team is arbitrary at neutral sites (~11% of games in 2025-26, ~16% so far in 2026-27). `12_kenpom_fanmatch.py` takes KenPom fanmatch's `Home` / `Semi-Home` / `Neutral` into `games.site` (raw labels kept; Semi-Home was worth about half a home game in the 2025-26 and 2026-27 data). Added 2026-12; **after the first deploy, back up `collect.db` and backfill** from `backend/etl`: `../venv/bin/python 12_kenpom_fanmatch.py --from 2025-11-03 --to 2026-04-07` then `--from 2026-11-01 --to <yesterday>` (~200 calls, 4 s apart, resumable). The daily run covers today onward. Since 2026-12-22 `14_espn_schedule.py` sets `site` days ahead from ESPN's neutral-site flag (`site_source = 'espn'`; ESPN has no Semi-Home, so those read `neutral` until fanmatch overwrites on game day).
- **Swapped final scores (fixed 2026-12-19, needs the one-time repair on the server).** At neutral sites The Odds API's *scores* feed sometimes lists home/away the other way round from its *odds* feed. The old ingest stored the scores feed's home/away scores and kpids on a row whose `home_team`/`away_team` and `odds_lines` came from the odds feed. 77 of 1,958 games this season got the wrong winner (e.g. Duke–UConn 2026-11-25 stored as Duke 63, UConn 77; Duke won 77–63). `20_odds_snapshot.py` now keeps each game's first-seen orientation and maps kpids, lines and scores by team name (it logs "listed home/away reversed" when a feed disagrees).
  - **Rollout (after the deploy):** back up `collect.db`, then from `backend/etl`: `../venv/bin/python repair_reversed_games.py --dry-run` (expect ~77), `../venv/bin/python repair_reversed_games.py`, then the fanmatch backfill above (or `12_kenpom_fanmatch.py --rematch` if it already ran).
  - Still open: 2 games this season are off by 1–2 points in the feed itself (e.g. Florida St 113, stored 112). Last season's legacy `master.db` `games2026` has 5 partial or wrong "finals" (e.g. Denver–UMKC 32–32) and 2 swapped.
- New D1 teams: when the odds log warns "team names not in teamsMaster", find the kpid in `kenpom_raw`, insert a `teamsMaster` row (back up master.db first), then set the NULL `home_kpid`/`away_kpid` in `collect.db` `games` by team name.

## Working conventions

- Server writes needing sudo/cron/fstab may be blocked by the agent permission classifier; the user runs those themselves.
- Never print `.env` values or API keys in output or commits. Keys live only in the gitignored repo-root `.env` (one per machine).
- **All stored timestamps are UTC** (`YYYY-MM-DDTHH:MM:SSZ`): ETL logs, `etl_runs`, `collect.db`, new `modelDetailsMM.dateCreated` (rows before 2026-12-14 carry a `-05:00` offset). Eastern time is only for choosing a game day ("today's games") and for display in the frontend.
- Verify before claiming: check `etl_runs`, `<repo>/logs/cron.log`, `systemctl is-active weightroom nginx cron`, and `free -m` (≈400 MB available is normal).
