"""Build master.db `train_games`: every season's games in one layout, ready to train on or to
weigh separately (history vs last season) when a base model mixes them.

One row per game, oriented with the true home team first (at a neutral site, the listed home team):
h_* / a_* = the 23 z-scored KenPom stats of the home / away team, site = 1 home, 0.5 semi-home,
0 neutral, pt_diff = home - away, lg_total = season-to-date league-average total (point-in-time).
Lines are from the home team's side (line_spread -5 = home favoured by 5).

Sources:
  hist    master.db setAlpha, 2011-18. End-of-season KenPom (leaks the future: a minority share
          only). Location from the source; road-team-first rows are flipped.
  hist_pit  the same games, 2012-18, ratings only: adjOffEff / adjDefEff / adjTempo from KenPom's
          archive the morning of the game (point-in-time), the other 20 stats set to 0 (league
          average) so they learn nothing from history (end-of-season, they carried the leak once the
          ratings were point-in-time); lg_total season-to-date. Raw archive files in
          data/raw/kenpom_archive/ (pulled 2026-12-22). Used by Old School.
  kp2026  master.db setTarget2026 (KenPom snapshot the morning of each game) + games2026 scores
          and FanDuel lines (one pull a day, mostly ~8 AM Eastern = the morning line; lines
          saved after tip-off are dropped, `late_lines_2026`). Scores checked against
          ESPN (swapped fixed, wrong dropped). Location from collect.db kenpom_fanmatch (season
          2026), ESPN's neutral flag where fanmatch has no row.
  kp2027  collect.db games (this season; scores already repaired) + the game day's kenpom_norm
          snapshot + games.site + consensus morning / closing lines from odds_lines. Not trained on
          (models are frozen for the season); used for calibration and backtests.
"""
import datetime as dt
import difflib
import glob
import gzip
import json
import os
import re
import time
import urllib.request
from collections import defaultdict

import numpy as np
import pandas as pd

from ..paths import DATA_DIR
from .common import APL, PICK_HOUR_UTC, SITE_FLIP, SITE_VALUE, STATS, central_day, utc_now
from . import markets as mk

H = [f"h_{s}" for s in STATS]
A = [f"a_{s}" for s in STATS]
HA_APL = [f"{p}_{s}" for s in APL for p in ("h", "a")]
COLS = (["game_key", "source", "src_id", "season", "date", "home_team", "away_team", "home_kpid",
         "away_kpid", "site_label", "site", "home_score", "away_score", "pt_diff", "pt_total",
         "lg_total"] + H + A + HA_APL +
        ["line_spread", "spread_price_home", "spread_price_away", "line_total", "over_price",
         "under_price", "close_spread", "close_total", "score_check", "built_at"])
LINE_COLS = ["line_spread", "spread_price_home", "spread_price_away", "line_total", "over_price",
             "under_price"]
SEMI_HOME = SITE_VALUE["semi_home"]
ESPN_DIR = os.path.join(DATA_DIR, "raw", "espn")
ESPN_URL = ("https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/"
            "scoreboard?dates={d}&groups=50&limit=1000")


def schema_sql():
    num = {"season", "home_kpid", "away_kpid", "home_score", "away_score", "pt_diff", "pt_total",
           "spread_price_home", "spread_price_away", "over_price", "under_price"}
    text = {"game_key", "source", "src_id", "date", "home_team", "away_team", "site_label",
            "score_check", "built_at"}
    defs = []
    for c in COLS:
        t = "TEXT" if c in text else "INTEGER" if c in num else "REAL"
        defs.append(f"{c} {t}" + (" PRIMARY KEY" if c == "game_key" else ""))
    return f"CREATE TABLE IF NOT EXISTS train_games ({', '.join(defs)})"


# ------------------------------------------------------------------------------------------ ESPN
def fetch_espn(dates, log=print):
    """Cache ESPN's public scoreboard (no key) for each date as data/raw/espn/YYYY-MM-DD.json.gz."""
    os.makedirs(ESPN_DIR, exist_ok=True)
    todo = [d for d in sorted(dates) if not os.path.exists(os.path.join(ESPN_DIR, f"{d}.json.gz"))]
    if todo:
        log(f"ESPN: fetching {len(todo)} scoreboard dates")
    for d in todo:
        req = urllib.request.Request(ESPN_URL.format(d=d.replace("-", "")),
                                     headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = r.read()
        with gzip.open(os.path.join(ESPN_DIR, f"{d}.json.gz"), "wb") as f:
            f.write(data)
        time.sleep(0.4)


def load_espn(dates):
    """date -> completed games [{home, away, hs, as, neutral}]."""
    by_date = defaultdict(list)
    for d in dates:
        p = os.path.join(ESPN_DIR, f"{d}.json.gz")
        if not os.path.exists(p):
            continue
        with gzip.open(p) as f:
            data = json.load(f)
        for e in data.get("events", []):
            c = e["competitions"][0]
            if not c.get("status", {}).get("type", {}).get("completed"):
                continue
            t = {x["homeAway"]: x for x in c["competitors"]}
            try:
                hs, as_ = int(t["home"]["score"]), int(t["away"]["score"])
            except (KeyError, ValueError):
                continue
            by_date[d].append({"home": t["home"]["team"]["displayName"],
                               "away": t["away"]["team"]["displayName"], "hs": hs, "as": as_,
                               "neutral": bool(c.get("neutralSite"))})
    return by_date


def _norm(s):
    s = (s or "").lower().replace("state", "st").replace("saint", "st")
    return re.sub(r"[^a-z ]", "", s)


def _sim(a, b):
    return difflib.SequenceMatcher(None, _norm(a), _norm(b)).ratio()


def check_scores_espn(df, espn):
    """Find each game on ESPN by team names (date +/-1, both orientations) and compare scores.
    espn_status: ok | swapped | wrong | nomatch. Also ESPN's neutral flag and whether ESPN's home
    team is our home team (the location fallback when fanmatch has no row)."""
    status, neutral, same = [], [], []
    for r in df.itertuples():
        d0 = dt.date.fromisoformat(r.date)
        best, best_s = None, 0.0
        for k in (0, 1, -1):
            for g in espn.get((d0 + dt.timedelta(days=k)).isoformat(), []):
                s_same = _sim(r.home_team, g["home"]) + _sim(r.away_team, g["away"])
                s_flip = _sim(r.home_team, g["away"]) + _sim(r.away_team, g["home"])
                sc = max(s_same, s_flip) - 0.05 * abs(k)
                if sc > best_s:
                    best, best_s = (g, s_same >= s_flip), sc
        if best is None or best_s < 1.4:
            status.append("nomatch"); neutral.append(np.nan); same.append(np.nan)
            continue
        g, is_same = best
        ours = (g["hs"], g["as"]) if is_same else (g["as"], g["hs"])
        mine = (r.home_score, r.away_score)
        status.append("ok" if mine == ours else "swapped" if mine == ours[::-1] else "wrong")
        neutral.append(float(g["neutral"])); same.append(float(is_same))
    df = df.copy()
    df["espn_status"], df["espn_neutral"], df["espn_same"] = status, neutral, same
    return df


def fix_scores(df):
    sw = df["espn_status"] == "swapped"
    df = df.copy()
    df.loc[sw, ["home_score", "away_score"]] = df.loc[sw, ["away_score", "home_score"]].values
    df["pt_diff"] = df.home_score - df.away_score
    df["pt_total"] = df.home_score + df.away_score
    df["score_check"] = df["espn_status"].map({"ok": "ok", "swapped": "swapped-fixed",
                                               "nomatch": "espn-missing"})
    return df[df["espn_status"] != "wrong"]


# ------------------------------------------------------------------------------------- helpers
def flip_rows(df, mask):
    """Swap home/away for rows in mask: names, kpids, scores, features, spread line and prices."""
    df = df.copy()
    pairs = [("home_team", "away_team"), ("home_score", "away_score"), ("home_kpid", "away_kpid"),
             ("spread_price_home", "spread_price_away")] + list(zip(H, A))
    pairs += [(f"h_{x}", f"a_{x}") for x in APL]
    for a, b in pairs:
        if a in df and b in df:
            df.loc[mask, [a, b]] = df.loc[mask, [b, a]].values
    for c in ("line_spread", "close_spread"):
        if c in df:
            df.loc[mask, c] = -df.loc[mask, c]
    df["pt_diff"] = df.home_score - df.away_score
    return df


def expanding_league_total(dates, all_games):
    """Mean total of the season's completed games before each date. Until 150 games exist, the
    mean of the season's first 150 (a league-level number, not information about the game)."""
    g = all_games.sort_values("date")
    first = g["pt_total"].head(150).mean()
    daily = g.groupby("date")["pt_total"].agg(["sum", "count"]).cumsum()
    idx = daily.index.values
    out = []
    for d in dates:
        k = np.searchsorted(idx, d, side="left") - 1
        if k < 0 or daily["count"].iloc[k] < 150:
            out.append(first)
        else:
            out.append(daily["sum"].iloc[k] / daily["count"].iloc[k])
    return out


def _finish(df, source):
    df = df.copy()
    df["source"] = source
    df["game_key"] = source + ":" + df["src_id"].astype(str)
    df["pt_diff"] = df.home_score - df.away_score
    df["pt_total"] = df.home_score + df.away_score
    df["built_at"] = utc_now()
    for c in COLS:
        if c not in df:
            df[c] = None
    return df[COLS]


# ---------------------------------------------------------------------------------------- hist
def build_hist(m):
    a = pd.read_sql("select * from setAlpha", m)
    df = pd.DataFrame({
        "src_id": a["id"].astype(str), "date": a["date"].str[:10], "season": a["season"],
        "home_team": a["home_team"], "away_team": a["away_team"],
        "home_kpid": a["home_kpid"], "away_kpid": a["away_kpid"],
        "home_score": a["home_score"], "away_score": a["away_score"],
    })
    for s in STATS:
        df[f"h_{s}"] = a[f"home_{s}"]
        df[f"a_{s}"] = a[f"away_{s}"]
    df = flip_rows(df, ((a["is_home"] == 0) & (a["is_neutral"] == 0)).values)
    neutral = (a["is_neutral"] == 1).values
    df["site"] = np.where(neutral, 0.0, 1.0)
    df["site_label"] = np.where(neutral, "Neutral", "Home")
    df["pt_total"] = df.home_score + df.away_score
    df["lg_total"] = df.groupby("season")["pt_total"].transform("mean")
    df["score_check"] = "source"
    return _finish(df, "hist")


ARCHIVE_DIR = os.path.join(DATA_DIR, "raw", "kenpom_archive")
PIT_RATINGS = ("adjOffEff", "adjDefEff", "adjTempo")


def load_archive(path=ARCHIVE_DIR):
    """KenPom archive files -> one row per (date, kpid): z-scored point-in-time ratings, z-scored
    across every team that morning like the ETL (adjDefEff inverted so higher = better)."""
    rows = []
    for tf in sorted(glob.glob(os.path.join(path, "teams_*.json.gz"))):
        season = os.path.basename(tf)[6:10]
        with gzip.open(tf, "rt") as f:
            ids = {t["TeamName"]: t["TeamID"] for t in json.load(f)}
        for af in sorted(glob.glob(os.path.join(path, season, "archive_*.json.gz"))):
            with gzip.open(af, "rt") as f:
                for r in json.load(f):
                    if r["TeamName"] in ids:
                        rows.append((r["ArchiveDate"], ids[r["TeamName"]], r["AdjOE"], -r["AdjDE"], r["AdjTempo"]))
    if not rows:
        raise FileNotFoundError(f"no KenPom archive files in {path}")
    a = pd.DataFrame(rows, columns=["date", "kpid", *PIT_RATINGS])
    g = a.groupby("date")
    for s in PIT_RATINGS:
        a[s] = (a[s] - g[s].transform("mean")) / g[s].transform("std")
    return a.set_index(["date", "kpid"])


def build_hist_pit(hist, archive=None):
    """`hist_pit` from the built `hist` rows (see the module docstring)."""
    arc = load_archive() if archive is None else archive
    df = hist[hist["season"] >= 2012].copy()
    for side, team in (("h", "home_kpid"), ("a", "away_kpid")):
        v = arc.reindex(pd.MultiIndex.from_arrays([df["date"], df[team].astype(int)]))
        for s in STATS:
            df[f"{side}_{s}"] = v[s].values if s in PIT_RATINGS else 0.0
    df = df.dropna(subset=[f"{p}_{s}" for p in ("h", "a") for s in PIT_RATINGS])
    df["lg_total"] = np.nan
    for _, g in df.groupby("season"):
        df.loc[g.index, "lg_total"] = expanding_league_total(g["date"].tolist(), g[["date", "pt_total"]])
    df["src_id"] = df["src_id"].astype(str)
    df["score_check"] = "source"
    return _finish(df.reset_index(drop=True), "hist_pit")


# -------------------------------------------------------------------------------------- kp2026
def _apply_fanmatch(df, fm):
    """Location from KenPom fanmatch (date +/-1, the two kpids), ESPN's neutral flag as fallback.
    Rows whose listed home team is really the visitor are flipped."""
    idx = {}
    for r in fm.itertuples():
        idx.setdefault(frozenset((r.home_kpid, r.visitor_kpid)), []).append(r)
    loc, kp_home_ours = [], []
    for r in df.itertuples():
        d0 = dt.date.fromisoformat(r.date)
        c = [x for x in idx.get(frozenset((r.home_kpid, r.away_kpid)), [])
             if abs((dt.date.fromisoformat(x.game_date) - d0).days) <= 1]
        loc.append(c[0].location if c else None)
        kp_home_ours.append(c[0].home_kpid == r.home_kpid if c else True)
    loc = pd.Series(loc, index=df.index)
    ours = pd.Series(kp_home_ours, index=df.index)
    kp = loc.notna()
    flip = (kp & (loc != "Neutral") & ~ours) | (~kp & (df["espn_neutral"] == 0) & (df["espn_same"] == 0))
    df = flip_rows(df, flip.values)
    label = np.where(kp, loc, np.where(df["espn_neutral"] == 1, "Neutral", "Home"))
    df["site_label"] = label
    df["site"] = pd.Series(label, index=df.index).map({"Home": 1.0, "Semi-Home": SEMI_HOME, "Neutral": 0.0})
    return df


def late_lines_2026(m):
    """game_ids in games2026 whose odds were saved after tip-off (in-game lines; Nov 2025 only).

    commence_time is Eastern. load_datetime has no zone: Eastern since the 2025-11-25 evening
    commit, before that the clock of the machine that ran the script: the UTC server from
    2025-11-21 evening, the owner's Central laptop until then."""
    g = pd.read_sql("select game_id, load_datetime, commence_time from games2026", m)
    saved = pd.to_datetime(g.load_datetime, format="mixed", errors="coerce")
    tip = pd.to_datetime(g.commence_time, format="mixed", errors="coerce")
    to_et = np.select([saved < "2025-11-21 12:00", saved < "2025-11-26"], [1, -5], 0)
    return set(g.game_id[saved + pd.to_timedelta(to_et, unit="h") > tip])


def build_kp2026(m, c, log=print):
    t = pd.read_sql("select * from setTarget2026", m)
    g = pd.read_sql("""select game_id, home_score, away_score, fd_home_spread, fd_home_spreadPrice,
                              fd_away_spreadPrice, fd_over, fd_overPrice, fd_underPrice
                       from games2026 where is_completed=1 and home_score is not null""", m)
    t = t.drop(columns=["home_score", "away_score"]).merge(g, on="game_id")
    df = pd.DataFrame({
        "src_id": t["game_id"], "date": t["game_date"], "season": 2026,
        "home_kpid": t["home_kpid"], "away_kpid": t["away_kpid"],
        "home_team": t["home_team"], "away_team": t["away_team"],
        "home_score": t["home_score"].astype(int), "away_score": t["away_score"].astype(int),
        "line_spread": t["fd_home_spread"], "spread_price_home": t["fd_home_spreadPrice"],
        "spread_price_away": t["fd_away_spreadPrice"], "line_total": t["fd_over"],
        "over_price": t["fd_overPrice"], "under_price": t["fd_underPrice"],
    })
    late = df["src_id"].isin(late_lines_2026(m))
    df.loc[late, LINE_COLS] = np.nan
    log(f"kp2026: dropped the lines of {late.sum()} games saved after tip-off")
    for s in STATS:
        df[f"h_{s}"] = t[f"home_{s}"]
        df[f"a_{s}"] = t[f"away_{s}"]
    dates = set()
    for d in df["date"].unique():
        d0 = dt.date.fromisoformat(d)
        dates |= {(d0 + dt.timedelta(days=k)).isoformat() for k in (-1, 0, 1)}
    fetch_espn(dates, log)
    espn = load_espn(dates)
    df = check_scores_espn(df, espn)
    log(f"kp2026 scores vs ESPN: {df.espn_status.value_counts().to_dict()}")
    df = fix_scores(df)
    fm = pd.read_sql("""select game_date, home_kpid, visitor_kpid, location from kenpom_fanmatch
                        where season = 2026 and home_kpid is not null and visitor_kpid is not null""", c)
    df = _apply_fanmatch(df, fm)
    allg = pd.read_sql("""select game_date date, pt_total from games2026
                          where is_completed=1 and pt_total is not null""", m)
    df["pt_total"] = df.home_score + df.away_score
    df["lg_total"] = expanding_league_total(df["date"], allg)
    return _finish(df, "kp2026")


# -------------------------------------------------------------------------------------- kp2027
def kenpom_snapshots(c, season):
    """{snapshot_date: DataFrame indexed by kpid} of z-scored stats."""
    kp = pd.read_sql(f"select snapshot_date, kpid, team, {', '.join(STATS + APL)} from kenpom_norm "
                     f"where season = ?", c, params=(season,))
    return {d: x.set_index("kpid") for d, x in kp.groupby("snapshot_date")}


def snapshot_for(snaps, day):
    """The latest snapshot taken on or before `day` (the game-day 12:05 UTC run, before tip)."""
    keys = sorted(snaps)
    k = np.searchsorted(keys, day, side="right") - 1
    return keys[k] if k >= 0 else None


def morning_cutoff(commence):
    return f"{central_day(commence)}T{PICK_HOUR_UTC:02d}:00:00Z"


def build_kp2027(c, season=2027, since=None):
    q = """select game_id, game_date_et date, commence_time_utc, home_team, away_team, home_kpid,
                  away_kpid, home_score, away_score, site
           from games where season = ? and home_score is not null
           and home_kpid is not null and away_kpid is not null"""
    g = pd.read_sql(q + (" and game_date_et >= ?" if since else ""), c,
                    params=(season, since) if since else (season,))
    snaps = kenpom_snapshots(c, season)
    rows = []
    for r in g.itertuples():
        snap = snapshot_for(snaps, central_day(r.commence_time_utc))
        if snap is None:
            continue
        kp = snaps[snap]
        if r.home_kpid not in kp.index or r.away_kpid not in kp.index:
            continue
        h, a = kp.loc[r.home_kpid], kp.loc[r.away_kpid]
        row = {"src_id": r.game_id, "date": r.date, "season": season, "home_team": r.home_team,
               "away_team": r.away_team, "home_kpid": r.home_kpid, "away_kpid": r.away_kpid,
               "home_score": r.home_score, "away_score": r.away_score, "_site": r.site,
               "_tip": r.commence_time_utc}
        row.update({f"h_{s}": h[s] for s in STATS + APL})
        row.update({f"a_{s}": a[s] for s in STATS + APL})
        rows.append(row)
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    mkt = mk.markets(c, list(zip(df.src_id, df._tip)),
                     cutoff_for=lambda gid, tips=dict(zip(df.src_id, df._tip)): morning_cutoff(tips[gid]))
    for col, (when, key) in {"line_spread": ("morning", "spread"),
                             "spread_price_home": ("morning", "spread_price_home"),
                             "spread_price_away": ("morning", "spread_price_away"),
                             "line_total": ("morning", "total"), "over_price": ("morning", "over_price"),
                             "under_price": ("morning", "under_price"), "close_spread": ("close", "spread"),
                             "close_total": ("close", "total")}.items():
        df[col] = [mkt.get(gid, {}).get(when, {}).get(key) for gid in df.src_id]
    df = flip_rows(df, df["_site"].isin(SITE_FLIP).values)
    df["site"] = df["_site"].map(lambda s: SITE_VALUE.get(s, 1.0))
    df["site_label"] = df["_site"].map(lambda s: {"neutral": "Neutral", "semi_home": "Semi-Home",
                                                  "semi_away": "Semi-Home"}.get(s, "Home"))
    df["score_check"] = "collect"
    allg = pd.read_sql("""select game_date_et date, pt_total from games
                          where season = ? and pt_total is not null""", c, params=(season,))
    df["lg_total"] = expanding_league_total(df["date"], allg)
    return _finish(df.drop(columns=["_site", "_tip"]), f"kp{season}")


# ----------------------------------------------------------------------------------- read/write
def write(conn, df, source, replace_all=True):
    conn.execute(schema_sql())
    if replace_all:
        conn.execute("DELETE FROM train_games WHERE source = ?", (source,))
    vals = df.astype(object).where(df.notna(), None).values.tolist()
    conn.executemany(f"INSERT OR REPLACE INTO train_games ({', '.join(COLS)}) VALUES "
                     f"({', '.join('?' * len(COLS))})", vals)
    conn.commit()
    return len(vals)


def load(conn, sources):
    marks = ",".join("?" * len(sources))
    return pd.read_sql(f"select * from train_games where source in ({marks})", conn, params=list(sources))
