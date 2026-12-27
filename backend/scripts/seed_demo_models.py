"""Demo / test models: this-season models with varied settings (base, risk, market trust, bet
types, slider style drawn from a fixed random seed), named from this season's name pool
(add_model_names.py; each name is claimed in modelNames, and released by --wipe), and backfilled from BACKFILL_START. By default they belong to a non-login `demo` account; --user puts
them under a real account (to see My Models filled in). Every model made here has `is_demo = 1`,
so --wipe removes all of them, whoever owns them. Test data only: not for prod.

  venv/bin/python scripts/seed_demo_models.py [--n 18]              # demo account
  venv/bin/python scripts/seed_demo_models.py --user noahchrist6 --n 2
  venv/bin/python scripts/seed_demo_models.py --wipe                # delete every demo model + picks

Run from backend/. Back up master.db first. Skips names already used by
a model or claimed by a user.
"""
import argparse
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from add_model_names import NAMES  # noqa: E402
from app.engine import common  # noqa: E402
from app.engine.backfill import backfill  # noqa: E402
from app.engine.create import create  # noqa: E402
from app.engine.picks import load_models  # noqa: E402
from app.engine.store import ensure_schema  # noqa: E402

DEMO_USER = "demo"


def ensure_demo_user(conn):
    conn.execute("""INSERT OR IGNORE INTO users (id, displayName, username, password_hash, created_at, role, status)
                    VALUES (?, 'demo', 'demo', NULL, ?, 'user', 'disabled')""", (DEMO_USER, common.utc_now()))
    conn.commit()


def wipe(conn):
    ids = [r[0] for r in conn.execute("SELECT id FROM models WHERE is_demo = 1")]
    if ids:
        marks = ",".join("?" * len(ids))
        conn.execute(f"""UPDATE modelNames SET userId = NULL WHERE EXISTS (SELECT 1 FROM models m
                         WHERE m.id IN ({marks}) AND m.name = modelName AND m.user_id = userId)""", ids)
        conn.execute(f"DELETE FROM model_picks WHERE model_id IN ({marks})", ids)
        conn.execute(f"DELETE FROM model_runs WHERE model_id IN ({marks})", ids)
        conn.execute(f"DELETE FROM model_evals WHERE model_id IN ({marks})", ids)
        conn.execute(f"DELETE FROM models WHERE id IN ({marks})", ids)
    conn.commit()
    print(f"wiped {len(ids)} demo model(s)")


def random_settings(rng):
    """One plausible user model. Slider styles: all neutral, one strong lean, a few leans, or
    everything moved around."""
    cats = list(common.CAT_KEYS)
    sliders = {c: 5 for c in cats}
    style = rng.choices(["neutral", "one", "few", "scattered"], weights=[1, 3, 4, 2])[0]
    if style == "one":
        sliders[rng.choice(cats)] = rng.choice([0, 1, 2, 8, 9, 10])
    elif style == "few":
        for c in rng.sample(cats, rng.randint(2, 4)):
            sliders[c] = rng.choice([1, 2, 3, 7, 8, 9, 10])
    elif style == "scattered":
        sliders = {c: min(10, max(0, round(rng.gauss(5, 2.5)))) for c in cats}
    return {"sliders": sliders,
            "trust": rng.choice([2, 3, 4, 5, 5, 6, 7, 8]),
            "risk": rng.choice(list(common.RISK))}, style


def user_id(conn, username):
    if username == DEMO_USER:
        ensure_demo_user(conn)
        return DEMO_USER
    r = conn.execute("SELECT id FROM users WHERE lower(username) = lower(?)", (username,)).fetchone()
    if r is None:
        sys.exit(f"no user named {username}")
    return r[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=18)
    ap.add_argument("--user", default=DEMO_USER, help="username to own the models (default: demo)")
    ap.add_argument("--rng-seed", type=int, default=2027)
    ap.add_argument("--wipe", action="store_true")
    args = ap.parse_args()
    ensure_schema()
    conn = common.master()
    if args.wipe:
        wipe(conn)
        return
    uid = user_id(conn, args.user)
    rng = random.Random(f"{args.rng_seed}:{args.user}")
    taken = {r[0].lower() for r in conn.execute(
        "SELECT name FROM models UNION SELECT modelName FROM modelNames WHERE userId IS NOT NULL")}
    names = [n for n in NAMES if n.lower() not in taken]
    random.Random(f"names:{args.rng_seed}:{args.user}").shuffle(names)   # own rng: settings don't depend on names
    if len(names) < args.n:
        print(f"only {len(names)} unused names left in the pool")
    new_ids = []
    for name in names[:args.n]:
        settings, style = random_settings(rng)
        base = rng.choice(list(common.BASES))
        mid = create(conn, uid, name, base, settings, is_demo=True, seed=rng.randrange(2 ** 31))
        conn.execute("UPDATE modelNames SET userId = ? WHERE modelName = ? AND userId IS NULL", (uid, name))
        conn.commit()
        new_ids.append(mid)
        print(f"created {mid} '{name}' for {args.user}: {base}, {settings['risk']}, trust {settings['trust']}, "
              f"sliders {style}")
    if new_ids:
        n = backfill(conn, common.collect(), load_models(conn, new_ids))
        print(f"backfilled {n} picks for {len(new_ids)} model(s)")


if __name__ == "__main__":
    main()
