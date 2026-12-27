"""Accounts and sessions: username + password, bcrypt hashes and session cookies, all in master.db.

Who is calling is decided here and only here:
- `current_user` (FastAPI dependency) reads the `wr_session` cookie, looks up its session and returns the
  active user, or raises 401. `optional_user` returns None instead.
- Endpoints never take a user id from the client: user-specific routes depend on `current_user` and
  scope their SQL by `user.id`.
- `GET /auth/me` is what the frontend knows about the user. It holds no auth state of its own: no
  tokens, nothing in localStorage. The cookie is HttpOnly, so page scripts can't read it.

The cookie holds a random token; the sessions table stores only its sha256, so a copy of the database
can't be used to log in. Passwords are bcrypt; accounts moved over from Supabase kept their Supabase
bcrypt hashes ($2a$10$), which verify the same way and are re-hashed at our cost on the next login.
"""
import hashlib
import os
import re
import secrets
import sqlite3
import threading
import time
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from .paths import DB_PATH

COOKIE = "wr_session"
SESSION_DAYS = 30
BCRYPT_ROUNDS = 12
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "0") == "1"  # 1 on the server (https), 0 for local http
MAX_USERS = int(os.environ.get("MAX_USERS", "100"))           # sign-up closes at this many accounts

USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,20}$")
MIN_PASSWORD = 8
MAX_PASSWORD = 72  # bcrypt only uses the first 72 bytes (bcrypt 5 refuses longer input)

TS = "%Y-%m-%dT%H:%M:%SZ"


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _ts(dt: datetime) -> str:
    return dt.strftime(TS)


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


# ---------------------------------------------------------------- schema

def ensure_auth_schema(conn: sqlite3.Connection | None = None) -> None:
    """Add the auth columns to `users` and create `sessions`. Idempotent; run at startup and by the migration."""
    own = conn is None
    conn = conn or _connect()
    try:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
        for name, decl in [
            ("username", "TEXT"),
            ("password_hash", "TEXT"),
            ("created_at", "TEXT"),
            ("must_change_password", "INTEGER NOT NULL DEFAULT 0"),
        ]:
            if name not in cols:
                conn.execute(f"ALTER TABLE users ADD COLUMN {name} {decl}")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_username_nocase ON users (lower(username))")
        conn.execute(
            """CREATE TABLE IF NOT EXISTS sessions (
                   token_hash TEXT PRIMARY KEY,
                   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                   created_at TEXT NOT NULL,
                   expires_at TEXT NOT NULL,
                   last_seen_at TEXT NOT NULL
               )"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)")
        conn.commit()
    finally:
        if own:
            conn.close()


# ---------------------------------------------------------------- passwords

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(BCRYPT_ROUNDS)).decode()


def check_password(password: str, hashed: str | None) -> bool:
    if not hashed:
        return False
    pw = password.encode()
    if len(pw) > MAX_PASSWORD:
        return False
    try:
        return bcrypt.checkpw(pw, hashed.encode())
    except ValueError:  # malformed hash
        return False


def _needs_rehash(hashed: str) -> bool:
    # "$2b$12$..." -> cost 12; Supabase hashes are "$2a$10$..."
    try:
        return int(hashed.split("$")[2]) < BCRYPT_ROUNDS
    except (IndexError, ValueError):
        return True


# Spends the same bcrypt time on unknown usernames, so response time doesn't reveal which names exist.
_DUMMY_HASH = hash_password(secrets.token_hex(8))


def validate_password(password: str, confirm: str) -> None:
    if password != confirm:
        raise HTTPException(400, "Passwords don't match")
    if len(password) < MIN_PASSWORD:
        raise HTTPException(400, f"Password must be at least {MIN_PASSWORD} characters")
    if len(password.encode()) > MAX_PASSWORD:
        raise HTTPException(400, f"Password must be at most {MAX_PASSWORD} characters")


# ---------------------------------------------------------------- users and sessions

@dataclass
class User:
    id: str
    username: str
    role: str
    must_change_password: bool


def _user_from_row(row) -> User:
    uid, username, role, must_change = row
    return User(id=uid, username=username, role=role or "user", must_change_password=bool(must_change))


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(conn: sqlite3.Connection, user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    now = _now()
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
        (_token_hash(token), user_id, _ts(now), _ts(now + timedelta(days=SESSION_DAYS)), _ts(now)),
    )
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (_ts(now),))  # tidy up anyone's expired sessions
    return token


def _set_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True, secure=COOKIE_SECURE, samesite="lax", path="/",
    )


def _clear_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE, httponly=True, secure=COOKIE_SECURE, samesite="lax", path="/")


def _session_user(request: Request) -> User | None:
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    th = _token_hash(token)
    now = _now()
    conn = _connect()
    try:
        row = conn.execute(
            """SELECT u.id, u.username, u.role, u.must_change_password, s.last_seen_at
               FROM sessions s JOIN users u ON u.id = s.user_id
               WHERE s.token_hash = ? AND s.expires_at > ? AND COALESCE(u.status, 'active') = 'active'
                 AND u.username IS NOT NULL""",
            (th, _ts(now)),
        ).fetchone()
        if row is None:
            return None
        if row[4] < _ts(now - timedelta(days=1)):  # sliding expiry, written at most once a day
            conn.execute(
                "UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?",
                (_ts(now), _ts(now + timedelta(days=SESSION_DAYS)), th),
            )
            conn.commit()
        return _user_from_row(row[:4])
    finally:
        conn.close()


def optional_user(request: Request) -> User | None:
    """FastAPI dependency: the logged-in user, or None."""
    return _session_user(request)


def current_user(request: Request) -> User:
    """FastAPI dependency: the logged-in user, or 401."""
    user = _session_user(request)
    if user is None:
        raise HTTPException(401, "Not logged in")
    return user


# ---------------------------------------------------------------- rate limits

class _Limiter:
    """Fixed-window counters in memory (the API runs as one uvicorn worker). Resets on restart; fine here."""

    def __init__(self, limit: int, window_s: int):
        self.limit, self.window = limit, window_s
        self.hits: dict[str, tuple[float, int]] = {}
        self.lock = threading.Lock()

    def blocked(self, key: str) -> bool:
        with self.lock:
            start, n = self.hits.get(key, (0.0, 0))
            return time.time() - start < self.window and n >= self.limit

    def hit(self, key: str) -> None:
        with self.lock:
            now = time.time()
            start, n = self.hits.get(key, (now, 0))
            if now - start >= self.window:
                start, n = now, 0
            self.hits[key] = (start, n + 1)
            if len(self.hits) > 10_000:  # drop stale keys
                self.hits = {k: v for k, v in self.hits.items() if now - v[0] < self.window}

    def clear(self, key: str) -> None:
        with self.lock:
            self.hits.pop(key, None)


signup_limiter = _Limiter(limit=3, window_s=3600)     # accounts created per IP per hour
login_limiter = _Limiter(limit=10, window_s=15 * 60)  # failed logins per IP + username per 15 min


def client_ip(request: Request) -> str:
    # nginx sets X-Real-IP; uvicorn itself is firewalled from the internet, so the header can be trusted
    return request.headers.get("x-real-ip") or (request.client.host if request.client else "unknown")


# ---------------------------------------------------------------- routes

router = APIRouter(prefix="/auth", tags=["auth"])


def _json_only(request: Request) -> None:
    """Mutating auth calls must be JSON: a cross-site form can't send that without a CORS preflight."""
    if not request.headers.get("content-type", "").startswith("application/json"):
        raise HTTPException(415, "Expected application/json")


class SignupBody(BaseModel):
    username: str
    password: str
    confirm: str


class LoginBody(BaseModel):
    username: str
    password: str


class ChangePasswordBody(BaseModel):
    current: str
    new: str
    confirm: str


@router.get("/me")
def me(user: User | None = Depends(optional_user)):
    """The logged-in user, or null. 200 either way."""
    return {"user": asdict(user) if user else None}


@router.post("/signup", dependencies=[Depends(_json_only)])
def signup(body: SignupBody, request: Request, response: Response):
    ip = client_ip(request)
    if signup_limiter.blocked(ip):
        raise HTTPException(429, "Too many new accounts from here. Try again later.")
    username = body.username.strip()
    if not USERNAME_RE.match(username):
        raise HTTPException(400, "Username must be 3–20 letters, numbers, dots, dashes or underscores")
    validate_password(body.password, body.confirm)

    conn = _connect()
    try:
        if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] >= MAX_USERS:
            raise HTTPException(403, "Sign-up is closed for now")
        # displayName too: it is what other people see, and older rows may not have a username yet
        if conn.execute(
            "SELECT 1 FROM users WHERE lower(username) = lower(?) OR lower(displayName) = lower(?)", (username, username)
        ).fetchone():
            raise HTTPException(409, "That username is taken")
        uid = str(uuid.uuid4())
        conn.execute(
            """INSERT INTO users (id, displayName, username, password_hash, created_at, role, status)
               VALUES (?, ?, ?, ?, ?, 'user', 'active')""",
            (uid, username, username, hash_password(body.password), _ts(_now())),
        )
        token = create_session(conn, uid)
        conn.commit()
    except sqlite3.IntegrityError:
        raise HTTPException(409, "That username is taken")
    finally:
        conn.close()
    signup_limiter.hit(ip)
    _set_cookie(response, token)
    return {"user": asdict(User(id=uid, username=username, role="user", must_change_password=False))}


@router.post("/login", dependencies=[Depends(_json_only)])
def login(body: LoginBody, request: Request, response: Response):
    username = body.username.strip()
    key = f"{client_ip(request)}|{username.lower()}"
    if login_limiter.blocked(key):
        raise HTTPException(429, "Too many attempts. Wait a few minutes and try again.")

    conn = _connect()
    try:
        row = conn.execute(
            """SELECT id, username, role, must_change_password, password_hash FROM users
               WHERE lower(username) = lower(?) AND COALESCE(status, 'active') = 'active'""",
            (username,),
        ).fetchone()
        ok = check_password(body.password, row[4] if row else _DUMMY_HASH) and row is not None
        if not ok:
            login_limiter.hit(key)
            raise HTTPException(401, "Wrong username or password")
        login_limiter.clear(key)
        user = _user_from_row(row[:4])
        if _needs_rehash(row[4]):
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(body.password), user.id))
        token = create_session(conn, user.id)
        conn.commit()
    finally:
        conn.close()
    _set_cookie(response, token)
    return {"user": asdict(user)}


@router.post("/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        conn = _connect()
        try:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(token),))
            conn.commit()
        finally:
            conn.close()
    _clear_cookie(response)
    return {"user": None}


@router.post("/change-password", dependencies=[Depends(_json_only)])
def change_password(body: ChangePasswordBody, request: Request, user: User = Depends(current_user)):
    validate_password(body.new, body.confirm)
    conn = _connect()
    try:
        (hashed,) = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user.id,)).fetchone()
        if not check_password(body.current, hashed):
            raise HTTPException(400, "Current password is wrong")
        conn.execute(
            "UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?",
            (hash_password(body.new), user.id),
        )
        # log out every other session (e.g. a lost device); keep this one
        conn.execute(
            "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
            (user.id, _token_hash(request.cookies.get(COOKIE, ""))),
        )
        conn.commit()
    finally:
        conn.close()
    user.must_change_password = False
    return {"user": asdict(user)}
