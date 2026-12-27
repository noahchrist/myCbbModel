"""Move one model with its whole history (picks, runs, evals) to another master.db: The Overload, from the
Mac to the server, at the UAT rollout. Run from backend/:

    venv/bin/python scripts/move_model.py export "The Overload" ../data/the_overload.json.gz      # Mac
    venv/bin/python scripts/move_model.py import ../data/the_overload.json.gz --user NAME          # server, dry run
    venv/bin/python scripts/move_model.py import ../data/the_overload.json.gz --user NAME --apply

The import gives the model a new id under NAME's account, clears `is_demo` and claims its name in `modelNames`.
It is all or nothing, and it stops if an active model already has the name (so it can't be run twice) or if a
picked game isn't in collect.db. Back up master.db first; run scripts/add_model_names.py --apply before it.
"""
import argparse
import gzip
import json
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from app.engine import common  # noqa: E402
from app.engine.store import ensure_schema  # noqa: E402

FORMAT = 1
HISTORY = ("model_picks", "model_runs", "model_evals")
NOT_MOVED = {"models": {"id", "user_id", "is_demo"}, "model_picks": {"id", "model_id"},
             "model_runs": {"model_id"}, "model_evals": {"model_id"}}


def columns(conn, table):
    return [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]


def rows(conn, table, where, args):
    cols = [c for c in columns(conn, table) if c not in NOT_MOVED[table]]
    return [dict(zip(cols, r)) for r in conn.execute(f"SELECT {', '.join(cols)} FROM {table} WHERE {where} ORDER BY rowid", args)]


def insert(conn, table, row):
    cur = conn.execute(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})", list(row.values()))
    return cur.lastrowid


def summary(data):
    picks, runs = data["model_picks"], data["model_runs"]
    n = {r: sum(p["result"] == r for p in picks) for r in ("win", "loss", "push", "void", None)}
    days = sorted(r["pick_day"] for r in runs)
    return (f"{data['model']['name']}: {n['win']}-{n['loss']}-{n['push']}, {sum(p['units'] or 0 for p in picks):+.2f} units, "
            f"{len(picks)} picks ({n['void']} void, {n[None]} open), {len(data['model_evals'])} evals, "
            f"{len(runs)} days run" + (f" ({days[0]} to {days[-1]})" if days else ""))


def export(args):
    conn = common.master(readonly=True)
    found = conn.execute("SELECT id FROM models WHERE status = 'active' AND lower(name) = lower(?)", (args.name,)).fetchall()
    if len(found) != 1:
        return f"{len(found)} active models are named {args.name!r}; expected 1"
    mid = found[0][0]
    data = {"format": FORMAT, "model": rows(conn, "models", "id = ?", (mid,))[0],
            **{t: rows(conn, t, "model_id = ?", (mid,)) for t in HISTORY}}
    with gzip.open(args.file, "wt", encoding="utf-8") as f:
        json.dump(data, f)
    print(summary(data))
    print(f"written to {args.file}")
    return None


def import_(args):
    with gzip.open(args.file, "rt", encoding="utf-8") as f:
        data = json.load(f)
    if data.get("format") != FORMAT:
        return "not a file from this script's export"
    model, name = data["model"], data["model"]["name"]
    print(summary(data))
    if args.apply:
        ensure_schema()
    conn = common.master(readonly=not args.apply)

    # everything that could go wrong, before anything is written
    for table, sample in [("models", [model])] + [(t, data[t]) for t in HISTORY]:
        missing = set(sample[0]) - set(columns(conn, table)) if sample else set()
        if missing:
            return f"{table} here lacks: {', '.join(sorted(missing))} (is the new version deployed?)"
    users = conn.execute("SELECT id, username FROM users WHERE lower(username) = lower(?)", (args.user,)).fetchall()
    if len(users) != 1:
        return f"no user named {args.user!r}"
    uid, username = users[0]
    if conn.execute("SELECT 1 FROM models WHERE status = 'active' AND lower(name) = lower(?)", (name,)).fetchone():
        return f"an active model is already named {name}; nothing to do"
    claimed = conn.execute("SELECT id, userId FROM modelNames WHERE lower(modelName) = lower(?)", (name,)).fetchall()
    if any(owner not in (None, uid) for _, owner in claimed):
        return f"the name {name} is claimed by someone else in modelNames"
    known = {r[0] for r in common.collect().execute("SELECT game_id FROM games")}
    unknown = {p["game_id"] for p in data["model_picks"]} - known
    if unknown:
        return f"{len(unknown)} picked games are not in collect.db, so they couldn't be graded: {', '.join(sorted(unknown)[:3])}"

    print(f"-> {username}'s account; the name is {'claimed for them' if claimed else 'added to modelNames'}")
    if not args.apply:
        print("dry run; pass --apply to write")
        return None
    with conn:   # one transaction: all of it or none
        mid = insert(conn, "models", {**model, "user_id": uid, "is_demo": 0})
        for t in HISTORY:
            for r in data[t]:
                insert(conn, t, {"model_id": mid, **r})
        if claimed:
            conn.execute("UPDATE modelNames SET userId = ? WHERE lower(modelName) = lower(?)", (uid, name))
        else:
            conn.execute("INSERT INTO modelNames (modelName, userId, timesRejected) VALUES (?, ?, 0)", (name, uid))
    print(f"done: model {mid}")
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("export", help="write one model and its history to a file")
    e.add_argument("name")
    e.add_argument("file")
    i = sub.add_parser("import", help="add it to this master.db (dry run without --apply)")
    i.add_argument("file")
    i.add_argument("--user", required=True, help="username that will own it")
    i.add_argument("--apply", action="store_true", help="write (default: dry run)")
    args = ap.parse_args()
    problem = export(args) if args.cmd == "export" else import_(args)
    if problem:
        print(f"stopped: {problem}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
