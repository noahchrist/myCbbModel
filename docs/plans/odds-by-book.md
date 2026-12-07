# Plan: more sportsbooks, one row per game + book

Branch: `odds-by-book`. Status: implemented and tested locally (2026-12-07); see Test results.

## Goal

Pull 8 books instead of 2, at the same API cost, and store odds as one row per
(game, book, pull) instead of one wide row with `fd_*` / `dk_*` columns.

Books (The Odds API keys): `fanduel`, `draftkings`, `betmgm`, `betrivers`, `hardrockbet`,
`betonlineag`, `circasports`, `lowvig`.

Cost: the API bills `markets x ceil(bookmakers / 10)` when `bookmakers=` is used, so
8 books x spreads+totals = **2 credits per pull, unchanged**. An 11th book would double it.

## Current state (verified 2026-12-07)

- `common.py`: `BOOKS = {"fd": "fanduel", "dk": "draftkings"}`; `BOOK_FIELDS` x `BOOKS` builds the
  wide `odds_snapshots` columns, plus `fd_last_update` / `dk_last_update`.
- `20_odds_snapshot.py`: `extract_book()` flattens each book into prefixed columns; `ingest_odds()`
  writes a row when *any* book's values changed (change-only per game), drops live quotes
  (market `last_update` > tip), and carries the previous values forward on post-tip pulls.
- Live `odds_snapshots`: 29,039 rows since 2026-11-01. 74 rows have h2h prices (from before h2h
  was dropped), so keep the h2h columns. 1,288 rows are all-null (every book had the game off the board).
- Nothing outside `backend/etl/common.py` and `20_odds_snapshot.py` reads `odds_snapshots`,
  `games_current` or `odds_closing`. The app still reads master.db `*MM` tables.

## New schema (collect.db)

```sql
CREATE TABLE odds_lines (
    game_id TEXT NOT NULL,
    book TEXT NOT NULL,              -- Odds API bookmaker key, e.g. 'fanduel'
    pulled_at TEXT NOT NULL,
    home_hhPrice INTEGER, away_hhPrice INTEGER,
    home_spread REAL, home_spreadPrice INTEGER,
    away_spread REAL, away_spreadPrice INTEGER,
    over REAL, overPrice INTEGER,
    under REAL, underPrice INTEGER,
    last_update TEXT,                -- the book's own quote time
    PRIMARY KEY (game_id, book, pulled_at)
);
```

Write rules (per game **and book**):
1. Row written only when that book's values differ from its own latest row (change-only per book).
2. Live quotes (market `last_update` after tip) are still dropped; on post-tip pulls a dropped
   market keeps the book's previous value (same as today, now per book).
3. Book that had a line and no longer lists the game before tip: write one all-null row
   ("off the board"). This keeps what the wide table records today. A book that has never
   listed the game gets no row.

Views (rebuilt on every connect, same as today):
- `odds_current`: latest row per (game, book).
- `odds_closing`: per (game, book), the latest row with any non-null line, for tipped games.
- `games_current`: game info + per-game consensus from `odds_current`: `n_books`,
  `avg_home_spread`, `avg_total`, plus the FanDuel and DraftKings spread/total columns
  (`fd_home_spread`, `dk_over`, ...) so nothing that expects the old names breaks.
  **Open:** final consensus definition (mean vs median, which books count) can be decided in the
  app-migration phase. Nothing reads it yet.

## Migration of existing data

Runs automatically inside schema setup (already one `BEGIN IMMEDIATE` transaction, so the
15-minute odds job and the daily job can't race it):

1. If `odds_snapshots` exists and `odds_lines` is empty:
   - Unpivot each wide row into an `fd` row and a `dk` row.
   - Per (game, book), in `pulled_at` order: skip rows until the book first has a value;
     after that keep a row only when it differs from the book's previous kept row. A
     book that goes all-null after having a line is kept as one off-the-board row (rule 3).
   - Rename `odds_snapshots` to `odds_snapshots_legacy`; don't drop it. It can go later.
2. Idempotent: once `odds_lines` has rows, this step does nothing.

~29K rows, so this is quick (well under a second on the server).

## Code changes

- `common.py`: `BOOKS` becomes a list of API keys (8 books); assert `len(BOOKS) <= 10`
  with a comment on cost. New `ODDS_FIELDS` (the 10 value columns). New schema, views, migration.
- `20_odds_snapshot.py`:
  - `extract_book()` returns unprefixed fields for one book.
  - `ingest_odds()` loops books, change-only per book, off-the-board rows, post-tip carry-forward.
  - Request: drop the `regions` param (`bookmakers` takes priority, so it's just confusing).
  - Log + record `credits_cost` (`x-requests-last`) in `etl_runs.detail`; warn if it's above 2.
  - Detail counts per run: rows written, books seen.
- `COLLECTION.md`, `AGENTS.md`: new table/views, book list, cost rule.

## Testing locally (before any push)

1. **Fresh data:** download `.backup` copies of live `collect.db` and `master.db` plus the
   last ~3 days of `raw/odds/` into `~/Documents/weightroomLocalData/snap_20261207/`.
   The local data there now is stale (master.db from March 2026; collect.db from Nov 5).
   Point `DB_PATH` / `COLLECT_DB_PATH` / `ETL_LOG_DIR` / `RAW_PAYLOAD_DIR` at the copies.
2. **Migration is lossless:** run it on the copy, then rebuild the old wide view from
   `odds_lines` (forward-filling each book) and check it matches every `odds_snapshots_legacy`
   row at the times the old table wrote rows.
3. **Ingest replay:** replay the saved raw odds payloads in time order (`--odds-file ... --now ...`)
   into (a) old code on one copy and (b) new code on another. FanDuel/DraftKings history must
   be the same; new books should appear only from new pulls (old payloads only hold FD/DK).
4. **Live cost check:** one real pull with the free key (`--key-env THEODDS_API_KEY_FREE`,
   2 of its 500 credits) into a scratch DB; confirm `x-requests-last` = 2 and which books
   return data. (Circa is paid-plan only, so it may not appear on the free key.)
5. **Python 3.10:** the server runs 3.10, local is 3.13 and no 3.10 is installed. Avoid
   3.11+ features; optionally install `python@3.10` (brew) and run the tests under it.
6. Re-run the concurrent-start case (two jobs in the same second) against the copy.

## Deploy

Important: cron runs the ETL straight from `~/myCbbModel`, so the new code is live at the
next 15-minute tick after the deploy's `git pull`. The migration has to be automatic (it is).

1. On the server, before merging: `sqlite3 collect.db ".backup collect.db.bak-<date>"`.
2. Push the branch, open a PR, merge into `main` (Actions deploys, ~1–2 min).
3. Watch the next odds run: `etl_runs` ok, `odds_lines` rows per book, legacy table kept,
   cost = 2 in the log, no errors in `cron.log`.
4. Rollback: revert the merge and restore `collect.db` from the backup (the old code would
   otherwise create an empty `odds_snapshots`). Pulls made in between are in `raw/odds/` and
   can be replayed.

## Test results (2026-12-07, against copies of live data from that day)

- Migration: 29,054 wide rows -> 33,180 `odds_lines` rows (FanDuel 11,580, DraftKings 21,600),
  0.3 s. Every wide row rebuilds exactly from `odds_lines` (0 mismatches); second connect is a no-op.
- Replay of 377 saved odds payloads (Dec 4–7): old code reproduced live data exactly (3,156 rows);
  new code matched it for FanDuel/DraftKings with 0 mismatches.
- Live pulls into a scratch DB: 8 books, cost 2 credits on both keys. Circa returns only on the paid key.
- Three processes connecting at once to an unmigrated DB: one migrated, all saw the same rows.
- An old-code run recreating `odds_snapshots` after migration: the next new-code run folds it
  into `odds_snapshots_legacy` and `odds_lines`.
- Syntax checked with the server's Python 3.10.12.
