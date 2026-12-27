"""Make the 2026-27 model-name pool the only names on offer in master.db `modelNames` (idempotent).
New models are offered 5 random unclaimed names from that table. Adds the names below that are missing, and
deletes every other *unclaimed* name; claimed names (userId set) stay so they remain reserved for their model.
A name claimed by an account that no longer exists counts as unclaimed.
Run from backend/ (back up master.db first):

    venv/bin/python scripts/add_model_names.py            # dry run
    venv/bin/python scripts/add_model_names.py --apply
"""
import argparse
import os
import sqlite3
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from app.paths import DB_PATH  # noqa: E402

NAMES = [
    'The Absolute Unit',
    'The Overload',
    'The Backdoor',
    'The Pump Fake',
    'The Hammer',
    'The Grinder',
    'The Tank',
    'The Anchor',
    'The Starter',
    'The Sixth Man',
    'The Dagger',
    'The Heat Check',
    'The Hot Hand',
    'The Underdog',
    'The Long Shot',
    'The Sharp',
    'The Square',
    'The Teaser',
    'The Prophet',
    'The Glass Cleaner',
    'The Rim Protector',
    'The Motor',
    'The Workhorse',
    'The Big Man',
    'The Specimen',
    'The Brick Wall',
    'The Heavy Hitter',
    'The Counterweight',
    'The Juggernaut',
    'The Gym Rat',
    'The Degenerate',
    'The Oracle',
    'The Wizard',
    'The Sage',
    'The Mystic',
    'The Alchemist',
    'The Sorcerer',
    'The Magician',
    'The Fortune Teller',
    'The Palm Reader',
    'The Crystal Ball',
    'The Visionary',
    'The Guru',
    'The Sensei',
    'The Monk',
    'The Professor',
    'The Savant',
    'The Mastermind',
    'The Architect',
    'The Tactician',
    'The Puppet Master',
    'The Maestro',
    'The Hustler',
    'The Shark',
    'The Whale',
    'The Insider',
    'The Phantom',
    'The Closer',
]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="write (default: dry run)")
    args = ap.parse_args()
    conn = sqlite3.connect(DB_PATH, timeout=30)
    gone = "userId IS NOT NULL AND userId NOT IN (SELECT id FROM users)"
    orphans = conn.execute(f"SELECT count(*) FROM modelNames WHERE {gone}").fetchone()[0]
    have = {r[0].lower() for r in conn.execute("SELECT modelName FROM modelNames")}
    new = [n for n in dict.fromkeys(NAMES) if n.lower() not in have]
    keep = {n.lower() for n in NAMES}
    stale = [r[0] for r in conn.execute(f"SELECT id, modelName FROM modelNames WHERE userId IS NULL OR {gone}")
             if r[1].lower() not in keep]
    print(f"{len(NAMES)} names, {len(NAMES) - len(new)} already in modelNames, {len(new)} to add, "
          f"{len(stale)} other unclaimed names to delete, "
          f"{orphans} claimed by deleted accounts (released)")
    if args.apply and (new or stale or orphans):
        with conn:
            conn.executemany("INSERT INTO modelNames (modelName, userId, timesRejected) VALUES (?, NULL, 0)",
                             [(n,) for n in new])
            conn.execute(f"UPDATE modelNames SET userId = NULL WHERE {gone}")
            conn.executemany("DELETE FROM modelNames WHERE id = ?", [(i,) for i in stale])
        print("done")
    elif new or stale or orphans:
        print("dry run; pass --apply to write")
    conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
