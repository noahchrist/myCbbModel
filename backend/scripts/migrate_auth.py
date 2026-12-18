"""One-off: move accounts off Supabase into master.db `users` (username + the Supabase bcrypt hash).

Export the CSV from the Supabase dashboard's SQL editor (save it under <repo>/data/, which is gitignored,
and delete it afterwards):

    select id, encrypted_password, raw_user_meta_data->>'display_name' as display_name,
           email_confirmed_at, created_at
    from auth.users;

Then, from backend/:

    venv/bin/python scripts/migrate_auth.py --csv ../data/supabase_users.csv            # dry run
    venv/bin/python scripts/migrate_auth.py --csv ../data/supabase_users.csv --apply    # back up, then write

- Username = the user's current displayName in master.db (what everyone already sees), else the
  display name they signed up with. `--rename ID=NAME` overrides it (needed for case-insensitive duplicates).
- A password hash is only written where the user has none yet, so re-running after the deploy picks up
  late sign-ups without undoing a password someone has since changed.
- Accounts that never confirmed their email are skipped (they could never log in).
- Prints no hashes and no emails.
"""
import argparse
import csv
import os
import sqlite3
import sys
from collections import defaultdict
from datetime import datetime, timezone

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from app.auth import USERNAME_RE, ensure_auth_schema  # noqa: E402
from app.paths import DB_PATH  # noqa: E402

TS = "%Y-%m-%dT%H:%M:%SZ"


def _utc(value: str | None) -> str | None:
    """Supabase timestamps ('2025-11-12 03:04:05.123+00') -> our UTC format."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.strip().replace(" ", "T").replace("+00", "+00:00").replace("+00:00:00", "+00:00"))
        return dt.astimezone(timezone.utc).strftime(TS)
    except ValueError:
        return None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--csv", required=True)
    ap.add_argument("--apply", action="store_true", help="write (after backing up master.db); default is a dry run")
    ap.add_argument("--rename", action="append", default=[], metavar="ID=NAME")
    args = ap.parse_args()

    renames = dict(r.split("=", 1) for r in args.rename)
    with open(args.csv, newline="") as f:
        rows = list(csv.DictReader(f))
    need = {"id", "encrypted_password", "display_name", "email_confirmed_at"}
    if not rows or not need <= set(rows[0]):
        print(f"CSV needs columns {sorted(need)}; got {sorted(rows[0]) if rows else 'no rows'}")
        return 1

    conn = sqlite3.connect(DB_PATH)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
    has_auth_cols = "username" in cols
    existing = {
        r[0]: {"displayName": r[1], "username": r[2], "has_hash": r[3]}
        for r in conn.execute(
            f"SELECT id, displayName, {'username, password_hash IS NOT NULL' if has_auth_cols else 'NULL, 0'} FROM users"
        )
    }

    plan, skipped, problems = [], [], []
    for r in rows:
        uid = r["id"].strip()
        if not r["email_confirmed_at"].strip():
            skipped.append((uid, r["display_name"], "email never confirmed"))
            continue
        cur = existing.get(uid)
        name = renames.get(uid) or (cur and cur["username"]) or (cur and cur["displayName"]) or (r["display_name"] or "").strip()
        if not name:
            problems.append(f"{uid}: no display name; give one with --rename {uid}=NAME")
            continue
        h = (r["encrypted_password"] or "").strip()
        if not h.startswith("$2"):
            problems.append(f"{uid} ({name}): no bcrypt hash in the CSV; will need set_password.py")
            h = None
        plan.append({"id": uid, "name": name, "hash": h, "created": _utc(r.get("created_at")), "new": cur is None,
                     "keeps_hash": bool(cur and cur["has_hash"])})

    # case-insensitive uniqueness across the planned names and everyone else's current names
    planned_ids = {p["id"] for p in plan}
    names = defaultdict(list)
    for p in plan:
        names[p["name"].lower()].append(p["id"])
    for uid, cur in existing.items():
        if uid not in planned_ids:
            n = cur["username"] or cur["displayName"]
            if n:
                names[n.lower()].append(uid)
    # only clashes involving an account being migrated matter: rows left without a username can't collide
    dupes = {n: ids for n, ids in names.items() if len(ids) > 1 and planned_ids & set(ids)}

    print(f"DB: {DB_PATH}")
    print(f"{len(plan)} accounts to migrate, {len(skipped)} skipped\n")
    for p in sorted(plan, key=lambda p: p["name"].lower()):
        flags = [f for f, on in [("new row", p["new"]), ("keeps current password", p["keeps_hash"]),
                                 ("NO HASH", p["hash"] is None), ("name not a valid new-style username",
                                 not USERNAME_RE.match(p["name"]))] if on]
        print(f"  {p['name']:<22} {p['id']}  {', '.join(flags)}")
    for uid, name, why in skipped:
        print(f"  skip {name or '?':<17} {uid}  ({why})")
    orphans = [uid for uid in existing if uid not in planned_ids and not (existing[uid]["has_hash"])]
    for uid in orphans:
        print(f"  local only, no password: {existing[uid]['displayName']} {uid} (use set_password.py)")
    for msg in problems:
        print(f"  ! {msg}")
    if dupes:
        print("\nDuplicate usernames (case-insensitive); resolve with --rename ID=NAME:")
        for n, ids in dupes.items():
            print(f"  {n}: {', '.join(ids)}")
        return 1

    if not args.apply:
        print("\nDry run. Re-run with --apply to write.")
        return 0

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup = f"{DB_PATH}.bak-auth-{stamp}"
    with sqlite3.connect(backup) as dst:
        conn.backup(dst)
    print(f"\nBacked up master.db to {backup}")

    ensure_auth_schema(conn)
    now = datetime.now(timezone.utc).strftime(TS)
    for p in plan:
        if p["new"]:
            conn.execute(
                """INSERT INTO users (id, displayName, username, password_hash, created_at, role, status)
                   VALUES (?, ?, ?, ?, ?, 'user', 'active')""",
                (p["id"], p["name"], p["name"], p["hash"], p["created"] or now),
            )
        else:
            conn.execute(
                """UPDATE users SET username = ?, displayName = ?,
                          password_hash = COALESCE(password_hash, ?), created_at = COALESCE(created_at, ?)
                   WHERE id = ?""",
                (p["name"], p["name"], p["hash"], p["created"] or now, p["id"]),
            )
    conn.commit()
    conn.close()
    print(f"Migrated {len(plan)} accounts.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
