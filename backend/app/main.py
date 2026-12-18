from fastapi import FastAPI, Request, Depends, HTTPException
from datetime import date as _date
from fastapi.middleware.cors import CORSMiddleware
from supabase import create_client, Client
import os

import sys
print("USING PYTHON:", sys.executable)


from . import paths  # noqa: F401  (loads <repo>/.env before anything reads the environment)
from .auth import get_current_user, sync_user_in_local_db, UserCreate
from .games import get_games_by_date
from . import pregame
from . import community
from .models import (
    get_model_names, get_user_models, create_model,
    get_community_models, delete_model, get_model_history, get_todays_top_picks, get_model_daily_picks,
    get_top_picks_performance, get_all_models_performance, get_season_summary, ModelCreate
)


SUPABASE_URL = os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL")
SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")

if SUPABASE_SERVICE_ROLE_KEY:
    supabase: Client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

app = FastAPI()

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

# Create dependency function
def get_user_dependency():
    async def _get_current_user(request: Request):
        return await get_current_user(request, supabase)
    return _get_current_user

# Auth endpoints
@app.get("/me")
async def me(request: Request, user_id: str = Depends(get_user_dependency())):
    try:
        auth_header = request.headers.get("Authorization")
        if auth_header:
            token = auth_header.split(" ", 1)[1]
            user_data = supabase.auth.get_user(jwt=token)
            
            email = user_data.user.email if user_data.user else None
            display_name = user_data.user.user_metadata.get('display_name') if user_data.user and user_data.user.user_metadata else None
            sync_user_in_local_db(user_id, email, display_name)
        else:
            sync_user_in_local_db(user_id)
    except Exception as e:
        print(f"Error in GET /me: {e}")
        sync_user_in_local_db(user_id)
    
    return {"supabase_user_id": user_id}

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
async def user_models(user_id: str = Depends(get_user_dependency())):
    return await get_user_models(user_id)

@app.post("/create-model")
async def create_new_model(request: ModelCreate, user_id: str = Depends(get_user_dependency())):
    return await create_model(request, user_id)

@app.get("/community-models")
async def community_models():
    return await get_community_models()

@app.get("/todays-top-picks")
async def todays_top_picks(date: str):
    return await get_todays_top_picks(date)

@app.get("/model-history/{model_id}")
async def model_history(model_id: int, request: Request):
    # Try to get user_id, but don't require it for community models
    try:
        user_id = await get_user_dependency()(request)
    except:
        user_id = None
    return await get_model_history(model_id, user_id)

@app.delete("/delete-model/{model_id}")
async def delete_user_model(model_id: int, user_id: str = Depends(get_user_dependency())):
    return await delete_model(model_id, user_id)

@app.get("/model-daily-picks/{model_id}")
async def model_daily_picks(model_id: int, date: str, user_id: str = Depends(get_user_dependency())):
    return await get_model_daily_picks(date, model_id, user_id)

@app.get("/top-picks-performance")
async def top_picks_performance():
    return await get_top_picks_performance()

@app.get("/all-models-performance")
async def all_models_performance():
    return await get_all_models_performance()

@app.get("/season-summary")
async def season_summary():
    return await get_season_summary()