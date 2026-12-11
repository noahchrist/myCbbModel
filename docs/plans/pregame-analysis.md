# Pregame analysis: team trends, ATS/O-U, line movement, KenPom percentiles

Status: idea + feasibility check (2026-12-10). UI not designed yet.

## Features wanted
1. Each team's points scored and game total vs the over/under, last ~10 games.
2. Each team's point differential vs the spread (ATS), last ~10 games.
3. Line movement for each game, from when we first saw the line to tip (per book).
4. Each team's key KenPom stats, league percentile, and their trend over the last ~10 games.

## Feasibility (all from collect.db; no new API calls)
- Games/scores: 1,758 games since 2026-11-01, 1,702 scored; all 365 D1 teams, 6–13 scored
  games each (avg 9.3 on Dec 10). Every scored game has a closing spread and total.
- Lines: FanDuel/DraftKings since Nov 1; 6 more books since 2026-12-11 (`odds_lines`).
- KenPom: daily snapshots since Nov 1, no gaps (Nov 1 = preseason placeholders, real from Nov 2);
  23 stats in `kenpom_raw`. No overall rank / SOS stored (bulk endpoints we use).

Notes / decisions:
- Team-level O/U: no team-total market pulled (would cost extra credits). Use the implied team
  total from spread + game total: (total - spread)/2 for the favourite, etc.
- "The line" for a past game: closing line; FanDuel/DraftKings before Dec 11, multi-book consensus after.
- KenPom trend: map each game to the next morning's snapshot (`data_through` = game date).
  Percentiles across all teams on each snapshot date.
- Only games with lines exist in the feed, so games vs non-D1 teams are absent:
  "last 10" = last 10 D1 games. Say so in the UI.
- 14 tipped games never got a score (mostly rescheduled duplicates, e.g. Washington @ Utah on
  Nov 14 and 15). Exclude unscored games; consider a cleanup that flags stale/duplicate events.
- Line movement needs a sanity filter for one-off sign flips (seen: DraftKings, Arizona, 2026-12-01 08:15Z).

## Rough shape
1. Analysis views/queries over `collect.db` (`games`, `odds_lines`, `odds_closing`, `kenpom_raw`).
2. API endpoint, e.g. `GET /pregame/{game_id}`.
3. Frontend game-detail panel (design TBD).
This is the first piece of moving the app onto collect.db (see AGENTS.md loose ends).
