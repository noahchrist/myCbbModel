from fastapi import FastAPI, Depends, HTTPException
from datetime import date as _date
from fastapi.middleware.cors import CORSMiddleware

import sys
print("USING PYTHON:", sys.executable)


from . import paths  # noqa: F401  (loads <repo>/.env before anything reads the environment)
from . import auth
from .auth import User, current_user
from .games import get_games_by_date
from . import pregame
from . import community
from .models import (
    get_model_names, get_user_models, create_model,
    get_community_models, delete_model, get_model_history, get_todays_top_picks, get_model_daily_picks,
    get_top_picks_performance, get_all_models_performance, get_season_summary, ModelCreate
)


app = FastAPI()
auth.ensure_auth_schema()
app.include_router(auth.router)  # /auth/me, /auth/signup, /auth/login, /auth/logout, /auth/change-password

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

# Game endpoints
@app.get("/games/{date}")
async def games_by_date(date: str):
    return await get_games_by_date(date)

# Model endpoints
# Games tab (reads collect.db). Plain `def`: FastAPI runs these in a worker thread.
@app.get("/slate/{date}")
def slate(date: str):
    """Games tipping on a Central-time day (YYYY-MM-DD), or 'today'."""
    if date == "today":
        date = pregame.today_central()
    try:
        _date.fromisoformat(date)
    except ValueError:
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")
    return pregame.get_slate(date)

@app.get("/pregame/{game_id}")
def pregame_analysis(game_id: str):
    try:
        return pregame.get_pregame(game_id)
    except pregame.NotFound:
        raise HTTPException(status_code=404, detail="game not found")

# Models tab: Community Picks (reads master.db, read-only).
@app.get("/community-picks/{date}")
def community_picks(date: str):
    """Every model's picks for a day (YYYY-MM-DD, or 'today' in Central time), grouped by game and pick."""
    if date == "today":
        date = pregame.today_central()
    try:
        _date.fromisoformat(date)
    except ValueError:
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")
    return community.get_community_picks(date)

@app.get("/model-names")
async def model_names():
    return await get_model_names()

@app.get("/user-models")
async def user_models(user: User = Depends(current_user)):
    return await get_user_models(user.id)

@app.post("/create-model")
async def create_new_model(request: ModelCreate, user: User = Depends(current_user)):
    return await create_model(request, user.id)

@app.get("/community-models")
async def community_models():
    return await get_community_models()

@app.get("/todays-top-picks")
async def todays_top_picks(date: str):
    return await get_todays_top_picks(date)

@app.get("/model-history/{model_id}")
async def model_history(model_id: int):
    """Public: any model's graded picks (community models included)."""
    return await get_model_history(model_id)

@app.delete("/delete-model/{model_id}")
async def delete_user_model(model_id: int, user: User = Depends(current_user)):
    return await delete_model(model_id, user.id)

@app.get("/model-daily-picks/{model_id}")
async def model_daily_picks(model_id: int, date: str, user: User = Depends(current_user)):
    return await get_model_daily_picks(date, model_id, user.id)

@app.get("/top-picks-performance")
async def top_picks_performance():
    return await get_top_picks_performance()

@app.get("/all-models-performance")
async def all_models_performance():
    return await get_all_models_performance()

@app.get("/season-summary")
async def season_summary():
    return await get_season_summary()