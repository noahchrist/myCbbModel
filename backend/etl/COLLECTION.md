# Daily data collection

Writes to `collect.db` (next to `master.db`; override with `COLLECT_DB_PATH`).
Raw API responses are archived as gzipped JSON under `raw/` (override with `RAW_PAYLOAD_DIR`).
Everything is stored in UTC. `SEASON` is hardcoded in `common.py` (KenPom `y` value) — bump once a year.

| table | key | notes |
|---|---|---|
| `kenpom_raw` | season, snapshot_date, kpid | raw stats (columns = `KENPOM_STATS` in `common.py`; a column added there is added to both kenpom tables on the next connect); same-day re-run replaces that day. `aplOff` / `aplDef` = average possession length in seconds (from `ratings`), collected from 2026-12-18 and backfilled for every earlier snapshot from the raw payloads |
| `kenpom_norm` | season, snapshot_date, kpid | z-scores of the above (old ETL's method) |
| `games` | game_id | identity from odds feed; home/away fixed at first sight (later payloads that list the teams the other way round are mapped by team name: kpids, lines and scores always follow `home_team` / `away_team`); final score written once. `site` = where the game is played from `home_team`'s side: `home` / `semi_home` / `neutral` / `semi_away` / `away` (`away` = the odds feed has the teams the wrong way round), set from the ESPN schedule days ahead (home / neutral / away only: ESPN has no semi-home, so those read `neutral` until game day), then overwritten by fanmatch on game day; `site_source` = `espn` / `kenpom` (NULL on rows set before 2026-12-22 = fanmatch); `kp_game_id` links the fanmatch row |
| `kenpom_fanmatch` | season, game_date, kp_game_id | KenPom's game list per date: `location` (`Home` / `Semi-Home` / `Neutral`, for KenPom's `home` team), team kpids, and KenPom's pre-game prediction (`home_pred`, `visitor_pred`, `home_wp`, `pred_tempo`). Backfilled for the 2025-26 season (whose games aren't in `games`; join by date + kpids) |
| `kenpom_fanmatch_pulls` | game_date | dates pulled (including dates with no games), so a backfill resumes |
| `espn_schedule` | espn_id | ESPN's public scoreboard for today + 2 days: start time, ESPN's home / away team (+ kpid via teamsMaster, NULL for non-D1 / unknown names), `neutral` flag, venue. A re-pull of a date replaces its rows |
| `odds_lines` | game_id, book, pulled_at | one row per game + book + pull; append-only, change-only per book (a row only when that book's line changed); pre-game lines only. First row ≈ opening line seen, last row before tip ≈ closing line. An all-null row = the book took the game off the board. `last_update` is the book's own quote time; `book` is the Odds API key |
| `odds_snapshots_legacy` | game_id, pulled_at | the old wide table (`fd_*`/`dk_*` columns, Nov 1 – Dec 2026), migrated into `odds_lines` automatically on first connect; kept for reference |
| `polls` | season, season_type, week, poll, espn_id | AP Top 25 (`poll='ap'`) and Coaches Poll (`'usa'`) from ESPN's public rankings feed, one row per ranked team plus "others receiving votes" (`rank` NULL). `points`, `first_place_votes`, `previous_rank` (NULL = unranked), `record`, `poll_date` (release, UTC). `kpid` joined via teamsMaster (NULL + a log warning if a name doesn't match). Backfilled from the 2027 preseason poll. Rank at a game = the latest `poll_date` before tip |
| `etl_runs` | run_id | one row per script run (status, rows, credits left, error) |

Views: `odds_current` (latest row per game + book), `odds_closing` (per game + book, the latest row with a line, for tipped games; accuracy = pull frequency, ~15 min), `games_current` (one row per game: consensus `avg_home_spread` / `avg_total` / `n_books_*` across books, plus FanDuel/DraftKings columns under the old `games2026` names `fd_*` / `dk_*`).

Books (`BOOKS` in `common.py`): fanduel, draftkings, betmgm, betrivers, hardrockbet, betonlineag, circasports, lowvig.
FanDuel/DraftKings history starts 2026-11-01; the other six start when the multi-book pull was deployed (Dec 2026).

## Scripts
- `10_kenpom_snapshot.py` — 5 KenPom calls (teams + 4 bulk endpoints, 4s apart); a per-team loop trips
  KenPom's rate limit (HTTP 429). Honors `Retry-After` up to 120s, otherwise fails. Writes nothing unless
  >=95% of teams return data. `data_through` records KenPom's "DataThrough" (preseason: "Beginning of season").
- `12_kenpom_fanmatch.py` — game locations: 1 `fanmatch` call for today's games (+1 `teams` call to map names
  to kpid), then sets `games.site` for games matched by date (±1 day) + the two kpids. Each run also re-applies the
  last 7 days of stored rows to games the odds feed added later. `--date D`, `--from A --to B` (backfill, 4s apart,
  skips dates already pulled; `--force` re-pulls), `--replay FILE...`, `--rematch` (no network). Semi-Home = a team
  playing near home at a nominally neutral venue (e.g. its own city's arena).
- `14_espn_schedule.py` — game locations before KenPom has them (fanmatch's API only serves dates up to today; most books open lines the day before): 3 calls to ESPN's public scoreboard (no key) for today + 2 days (US Eastern), stored in `espn_schedule`, then sets `games.site` (`neutral` / `home` / `away`, `site_source = 'espn'`) for games tipping in the next few days whose `site` is still NULL. Match: tip within 12 h and both teams (kpid, else name similarity, since ESPN spells some schools differently, e.g. App State, UAlbany). Never overwrites; fanmatch overwrites it on game day. Checked 2026-12-22 against fanmatch on 335 games: all agree on home vs neutral except Semi-Home (ESPN: neutral, 14; home, 1). `--match-only` (no network; every 15 min in `run_odds.sh` for games the odds feed adds later), `--date D --days N`, `--replay FILE`, `--now ISO`.
- `15_polls_snapshot.py` — 1 call to ESPN's rankings endpoint (no key). Polls come out Mondays; it runs daily and
  rewrites a week only when ESPN's copy differs from the stored rows, so most runs write 0 rows. Fails (no write) if a
  poll has fewer than 25 ranked teams. `--backfill` loads every week of the current season (1 call per week);
  `--replay FILE` re-ingests a saved payload (`raw/polls/`). Team match: ESPN "<school> <nickname>" = the Odds API
  name in teamsMaster, else school = KenPom name / altNames, else "State" -> "St.".
- `repair_reversed_games.py [--dry-run]` — one-off (2026-12-19): swaps kpids and scores back for games stored with
  the scores feed's reversed orientation (`home_kpid` = teamsMaster kpid of `away_team`), clears `site`; run
  `12_kenpom_fanmatch.py --rematch` after. Re-runnable.
- `backfill_kenpom_apl.py [--dry-run]` — one-off: fills `aplOff` / `aplDef` for existing snapshots from the
  raw payload each was built from (matched by `loaded_at` = the payload's timestamp). Writes only those two columns; re-runnable.
  Pattern for backfilling any other field that was in the KenPom responses but not stored.
- `20_odds_snapshot.py --mode odds` — spreads+totals (h2h dropped) for all `BOOKS`, 2 credits per pull (the API bills each group of up to 10 `bookmakers` as one region, so an 11th book doubles the cost; the run warns if a pull costs more than 2), every 15 min via `run_odds.sh` (own lock; skips if a pull is still running). `--mode scores` — last 3 days of scores, 2 credits, once daily. `--mode live-scores` — runs after every odds pull, but calls the API (last 1 day of scores, 2 credits) only while some game tipped 100 min–8 h ago and still has no score; otherwise it exits without a call, a log line or an `etl_runs` row (`etl_runs.script = '20_live_scores'` when it does pull). It also stands down below 100 credits. `--key-env THEODDS_API_KEY_FREE` runs against the free key for tests. The odds job pauses itself when the previous run reported <100 credits left, so scores keep working.
- `run_daily.sh` — KenPom snapshot, fanmatch, ESPN schedule, polls, scores, then the model engine's morning run (`app.engine.daily`: picks for every active model at the current consensus line, refresh `train_games` for this season, grade; writes master.db) under `flock`; a failure in one doesn't skip the others; non-zero exit if any failed.
- `run_odds.sh` — the 15-minute job: odds, then live-scores, then `14_espn_schedule.py --match-only`, then `app.engine.grade` (model picks: closing line + CLV, results; no network, ~0.2 s) (a failure in one doesn't skip the others; non-zero exit if any failed).
- Credit budget (20K/month plan): odds 96 pulls/day x 2 = ~5,800/month + daily scores ~60/month + live-scores ~25–55 pulls on a game day x 2 = ~1,500–3,000/month in season.

Both scripts exit non-zero on failure. Re-ingest a saved payload without network:
`10_kenpom_snapshot.py --replay FILE`, `12_kenpom_fanmatch.py --replay FILE...`, `14_espn_schedule.py --replay FILE`, `20_odds_snapshot.py --odds-file A --scores-file B [--now ISO]`.

## Cron (server is UTC)
```
# 12:05 UTC = 6:05 AM CST (7:05 AM CDT after Mar 8 2027; use 11:05 for 6:05 AM CDT)
5 12 * * * /home/ubuntu/myCbbModel/backend/etl/run_daily.sh >> /home/ubuntu/myCbbModel/logs/cron.log 2>&1
*/15 * * * * /home/ubuntu/myCbbModel/backend/etl/run_odds.sh >> /home/ubuntu/myCbbModel/logs/cron.log 2>&1
```
