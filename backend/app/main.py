from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

import sys
print("USING PYTHON:", sys.executable)


from . import paths  # noqa: F401  (loads <repo>/.env before anything reads the environment)
from . import auth
from . import pregame
from . import models_api
from .engine.store import ensure_schema as ensure_engine_schema

app = FastAPI()
auth.ensure_auth_schema()
app.include_router(auth.router)  # /auth/me, /auth/signup, /auth/login, /auth/logout, /auth/change-password
ensure_engine_schema()
app.include_router(models_api.router)  # /models/*, /community-picks/{date} (model engine)

origins = [
    "http://localhost:5173",
    "http://localhost:5174",  # second local worktree (models-tab session)
    "https://weightroom.io",
    "https://www.weightroom.io",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Input nothing can store: text that isn't valid Unicode, a number too big for SQLite. The caller's mistake, not a 500.
@app.exception_handler(UnicodeEncodeError)
@app.exception_handler(OverflowError)
def bad_input(request, exc):
    return JSONResponse({"detail": "Invalid input"}, status_code=400)

# Games tab (reads collect.db). Plain `def`: FastAPI runs these in a worker thread.
@app.get("/slate/{date}")
def slate(date: str):
    """Games tipping on a Central-time day (YYYY-MM-DD), or 'today'."""
    if date == "today":
        date = pregame.today_central()
    try:
        pregame.parse_day(date)
    except ValueError:
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")
    return pregame.get_slate(date)

@app.get("/pregame/{game_id}")
def pregame_analysis(game_id: str):
    try:
        return pregame.get_pregame(game_id)
    except pregame.NotFound:
        raise HTTPException(status_code=404, detail="game not found")
