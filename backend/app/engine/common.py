"""Shared constants for the model engine."""
import sqlite3
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from ..paths import COLLECT_DB_PATH, DB_PATH

CENTRAL = ZoneInfo("America/Chicago")
TS = "%Y-%m-%dT%H:%M:%SZ"

# The 23 KenPom stats every source carries, z-scored across D1 per snapshot. The ETL multiplies
# the "lower is better" ones by -1 first (adjDefEff, defEffFgPct, trnvrPct, defFtRate, defRebPct,
# oppThreesPct, oppThreesRate), so higher = better for every stat with a direction.
STATS = ["adjOffEff", "adjDefEff", "adjTempo", "effFgPct", "defEffFgPct", "trnvrPct", "ftRate",
         "defFtRate", "offRebPct", "defRebPct", "effHeight", "expRtg", "benchRtg", "contRtg",
         "threesPct", "ftPct", "blockPct", "stlRate", "nonStlTrnvrRate", "astRate", "threesRate",
         "oppThreesPct", "oppThreesRate"]
APL = ["aplOff", "aplDef"]  # possession length: 2026-27 only, carried but not trained on

# The 10 sliders. `tilt` = stats with a clear better/worse direction (a slider leans toward the
# team that is better at them); `model` = stats in the category the model uses but no slider
# pushes on (style stats). Every stat is in exactly one category, so a prediction splits exactly
# into intercept + home court + the categories. `lead` = stat whose ranks explain the category.
CATEGORIES = {
    "offense":     {"label": "General offense", "tilt": ["adjOffEff", "effFgPct"], "model": [], "lead": "adjOffEff"},
    "defense":     {"label": "General defense", "tilt": ["adjDefEff"], "model": [], "lead": "adjDefEff"},
    "pace":        {"label": "Pace", "tilt": [], "model": ["adjTempo"], "lead": "adjTempo"},
    "threes":      {"label": "Three-point shooting", "tilt": ["threesPct", "oppThreesPct"],
                    "model": ["threesRate", "oppThreesRate"], "lead": "threesPct"},
    "freethrows":  {"label": "Free throws", "tilt": ["ftRate", "ftPct", "defFtRate"], "model": [], "lead": "ftRate"},
    "perimeter":   {"label": "Perimeter defense", "tilt": ["defEffFgPct", "stlRate", "nonStlTrnvrRate"],
                    "model": [], "lead": "defEffFgPct"},
    "interior":    {"label": "Interior defense", "tilt": ["blockPct"], "model": [], "lead": "blockPct"},
    "rebounding":  {"label": "Rebounding", "tilt": ["offRebPct", "defRebPct"], "model": [], "lead": "offRebPct"},
    "playmaking":  {"label": "Playmaking", "tilt": ["astRate", "trnvrPct"], "model": [], "lead": "trnvrPct"},
    "intangibles": {"label": "Intangibles", "tilt": ["effHeight", "expRtg", "contRtg"], "model": ["benchRtg"],
                    "lead": "expRtg"},
}
CAT_KEYS = list(CATEGORIES)
STAT_CATEGORY = {s: c for c, d in CATEGORIES.items() for s in d["tilt"] + d["model"]}
assert sorted(STAT_CATEGORY) == sorted(STATS), "every stat must be in exactly one category"

# Base models = training mixes: share of total sample weight on last season (the rest on history).
# `history` = the train_games source for the rest. Old School uses ratings-only point-in-time history
# (hist_pit): with the leaky end-of-season history at half the weight it was the weakest base (k_use
# 0.016 vs 0.023, CLV +0.45 vs +0.53); hist_pit lifted it to k_use 0.024, CLV +0.57 (2026-12-22
# test). Hybrid's 20% share was a wash either way, so it kept `hist`.
BASES = {
    "modern":     {"label": "Modern", "share": 1.0, "history": None,
                   "blurb": "Primarily trained on newer seasons"},
    "hybrid":     {"label": "Hybrid", "share": 0.8, "history": "hist",
                   "blurb": "Balanced approach"},
    "oldschool":  {"label": "Old School", "share": 0.5, "history": "hist_pit",
                   "blurb": "Primarily trained on older seasons"},
}
TRAIN_SOURCES = ("hist", "hist_pit", "kp2026")   # frozen for the season; kp2027 is for calibration / backtests
RECENT_SOURCE = "kp2026"
SUBSAMPLE = 0.8                       # each user model trains on a random 80% (its seed)
RIDGE_ALPHA = 100.0

# Risk presets: fraction of full Kelly, minimum EV, most picks a day (spreads + totals together).
RISK = {
    "reserved":   {"label": "Reserved", "kelly": 0.125, "min_ev": 0.03, "max_picks": 3,
                   "blurb": "Higher EV threshold, lower stakes"},
    "moderate":   {"label": "Moderate", "kelly": 0.25, "min_ev": 0.01, "max_picks": 4,
                   "blurb": "Balanced EV threshold and stakes"},
    "aggressive": {"label": "Aggressive", "kelly": 0.5, "min_ev": 0.0, "max_picks": 5,
                   "blurb": "Lower EV threshold, higher stakes"},
}
# A model's archetype (shown on its card) = base x risk preset, all named after offenses:
# newer systems for Modern, classic ones for Old School; patient -> up-tempo from Reserved to Aggressive.
ARCHETYPES = {
    ("modern", "reserved"): "Pace and Space", ("modern", "moderate"): "Five Out", ("modern", "aggressive"): "Moreyball",
    ("hybrid", "reserved"): "Motion Offense", ("hybrid", "moderate"): "Pick and Roll", ("hybrid", "aggressive"): "Dribble Drive",
    ("oldschool", "reserved"): "Four Corners", ("oldschool", "moderate"): "High Post", ("oldschool", "aggressive"): "Showtime",
}
BANKROLL = 100.0      # notional units; stakes are a share of this fixed bankroll (no compounding)
MAX_STAKE = 5.0       # units
DEFAULT_PRICE = -110
MAX_MODELS_PER_USER = 2
# Lifter characters (frontend/src/lib/characters.ts): every model gets one of these, from its settings hash.
# The original shoulder-press lifter (the logo) is reserved for the site owner's models: admins and these usernames.
CHARACTERS = ("shoot", "dribble", "squat", "deadlift")
PRESS_USERS = {"noahchrist6"}
SEASON = 2027
BACKFILL_START = "2026-11-15"   # first day of picks for new / demo models (KenPom settled enough)
PICK_HOUR_UTC = 13               # morning line: 13:00 UTC on the pick day, after the 12:05 KenPom snapshot

# Site value: 1 true home, 0.5 semi-home (fitted ~2.2 of 3.9 home pts), 0 neutral.
SITE_VALUE = {"home": 1.0, "semi_home": 0.5, "neutral": 0.0, "semi_away": 0.5, "away": 1.0, None: 1.0}
SITE_FLIP = {"semi_away", "away"}   # collect.db rows whose listed home team is really the visitor


def default_settings():
    return {"sliders": {c: 5 for c in CAT_KEYS}, "trust": 5, "risk": "moderate"}


def utc_now():
    return datetime.now(timezone.utc).strftime(TS)


def today_central():
    return datetime.now(CENTRAL).date().isoformat()


def central_day(ts):
    return datetime.strptime(ts, TS).replace(tzinfo=timezone.utc).astimezone(CENTRAL).date().isoformat()


def master(readonly=False):
    if readonly:
        conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=30)
    else:
        conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def collect():
    conn = sqlite3.connect(f"file:{COLLECT_DB_PATH}?mode=ro", uri=True, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn
