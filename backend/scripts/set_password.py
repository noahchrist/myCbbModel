"""Admin: reset a user's password, change their role, or disable them. Run on the server, from backend/:

    venv/bin/python scripts/set_password.py --list
    venv/bin/python scripts/set_password.py USERNAME              # prints a temporary password, once
    venv/bin/python scripts/set_password.py USERNAME --role admin
    venv/bin/python scripts/set_password.py USERNAME --disable    # or --enable

A reset sets a random temporary password, logs the user out everywhere and makes them choose a new
password right after their next login (the site opens the change-password form).
"""
import argparse
import os
import secrets
import sqlite3
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from app.auth import ensure_auth_schema, hash_password  # noqa: E402
from app.paths import DB_PATH  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("username", nargs="?")
    ap.add_argument("--list", action="store_true", help="list accounts")
    ap.add_argument("--role", choices=["user", "admin"])
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--disable", action="store_true")
    g.add_argument("--enable", action="store_true")
    args = ap.parse_args()

    conn = sqlite3.connect(DB_PATH)
    ensure_auth_schema(conn)

    if args.list:
        rows = conn.execute(
            """SELECT u.username, u.displayName, u.role, u.status, u.password_hash IS NOT NULL, u.must_change_password,
                      (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id)
               FROM users u ORDER BY lower(COALESCE(u.username, u.displayName))"""
        ).fetchall()
        print(f"{'username':<22}{'role':<7}{'status':<9}{'password':<10}{'sessions':<9}")
        for username, display, role, status, has_pw, must, n in rows:
            pw = ("temp" if must else "set") if has_pw else "NONE"
            print(f"{username or '(' + str(display) + ')':<22}{role or 'user':<7}{status or 'active':<9}{pw:<10}{n:<9}")
        return 0

    if not args.username:
        ap.error("give a USERNAME (or --list)")
    row = conn.execute("SELECT id, username FROM users WHERE lower(username) = lower(?)", (args.username,)).fetchone()
    if row is None:
        print(f"No user named {args.username!r} (see --list)")
        return 1
    uid, username = row

    if args.role:
        conn.execute("UPDATE users SET role = ? WHERE id = ?", (args.role, uid))
        print(f"{username}: role = {args.role}")
    if args.disable or args.enable:
        conn.execute("UPDATE users SET status = ? WHERE id = ?", ("disabled" if args.disable else "active", uid))
        if args.disable:
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))
        print(f"{username}: {'disabled (logged out everywhere)' if args.disable else 'enabled'}")
    if not (args.role or args.disable or args.enable):
        temp = secrets.token_urlsafe(9)  # 12 characters
        conn.execute("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?", (hash_password(temp), uid))
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))
        print(f"{username}: temporary password  {temp}")
        print("They'll be asked to choose a new one right after logging in.")
    conn.commit()
    conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
