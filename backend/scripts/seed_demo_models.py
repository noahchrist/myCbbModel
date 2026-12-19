"""Demo models: recreate last season's models (names + slider settings) as this-season models owned
by a non-login `demo` account, and backfill their picks from BACKFILL_START. They show up in
Community Picks like any model; `is_demo = 1` marks them for removal.

  venv/bin/python scripts/seed_demo_models.py [--n 10]   # create (skips names that already exist)
  venv/bin/python scripts/seed_demo_models.py --wipe     # delete every demo model and its picks

Run from backend/. Back up master.db first on the server. Legacy tables are only read.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.engine import common  # noqa: E402
from app.engine.backfill import backfill  # noqa: E402
from app.engine.create import create  # noqa: E402
from app.engine.picks import load_models  # noqa: E402
from app.engine.store import ensure_schema  # noqa: E402

DEMO_USER = "demo"
OLD_TO_NEW = {"weightGenOff": "offense", "weightGenDef": "defense", "weightPace": "pace",
              "weightThrees": "threes", "weightFts": "freethrows", "weightPerDef": "perimeter",
              "weightIntDef": "interior", "weightBoards": "rebounding", "weightPlaymaking": "playmaking",
              "weightIntangibles": "intangibles"}
STYLE_TO_RISK = {"Aggressive": "aggressive", "Moderate": "moderate", "Reserved": "reserved"}
BASE_CYCLE = ["hybrid", "modern", "oldschool"]
TRUST_CYCLE = [5, 6, 4, 7, 5, 3]


def ensure_demo_user(conn):
    conn.execute("""INSERT OR IGNORE INTO users (id, displayName, username, password_hash, created_at, role, status)
                    VALUES (?, 'demo', 'demo', NULL, ?, 'user', 'disabled')""", (DEMO_USER, common.utc_now()))
    conn.commit()


def wipe(conn):
    ids = [r[0] for r in conn.execute("SELECT id FROM models WHERE is_demo = 1")]
    if ids:
        marks = ",".join("?" * len(ids))
        conn.execute(f"DELETE FROM model_picks WHERE model_id IN ({marks})", ids)
        conn.execute(f"DELETE FROM model_runs WHERE model_id IN ({marks})", ids)
        conn.execute(f"DELETE FROM model_evals WHERE model_id IN ({marks})", ids)
        conn.execute(f"DELETE FROM models WHERE id IN ({marks})", ids)
    conn.commit()
    print(f"wiped {len(ids)} demo model(s)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=10)
    ap.add_argument("--wipe", action="store_true")
    args = ap.parse_args()
    ensure_schema()
    conn = common.master()
    if args.wipe:
        wipe(conn)
        return
    ensure_demo_user(conn)
    have = {r[0] for r in conn.execute("SELECT name FROM models WHERE is_demo = 1")}
    old = conn.execute(f"""SELECT id, modelName, bettingStyle, {', '.join(OLD_TO_NEW)} FROM modelDetailsMM
                           WHERE id != 999 ORDER BY id""").fetchall()
    seen, new_ids = set(), []
    for i, r in enumerate(old):
        name = r["modelName"]
        if not name or name in seen or name in have:
            continue
        seen.add(name)
        if len(seen) > args.n:
            break
        sliders = {new: int(round((r[o] if r[o] is not None else 4.5) * 10 / 9)) for o, new in OLD_TO_NEW.items()}
        settings = {"sliders": sliders, "trust": TRUST_CYCLE[i % len(TRUST_CYCLE)], "bet_types": "both",
                    "risk": STYLE_TO_RISK.get(r["bettingStyle"], "moderate")}
        base = BASE_CYCLE[i % len(BASE_CYCLE)]
        mid = create(conn, DEMO_USER, name, base, settings, is_demo=True)
        new_ids.append(mid)
        print(f"created demo model {mid} '{name}' ({base}, {settings['risk']}, trust {settings['trust']})")
    if new_ids:
        n = backfill(conn, common.collect(), load_models(conn, new_ids))
        print(f"backfilled {n} picks for {len(new_ids)} model(s)")


if __name__ == "__main__":
    main()
