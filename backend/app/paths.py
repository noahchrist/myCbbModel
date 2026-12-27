"""Where the API finds its config and data. Same layout locally and on the server:

    <repo>/.env      secrets and path settings (gitignored)
    <repo>/data/     master.db, collect.db, raw/, modelFits/ (gitignored)
    <repo>/logs/     ETL and cron logs (gitignored)

DB_PATH in .env can point elsewhere (tests); the model folder follows it.
"""
import os

from dotenv import load_dotenv

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
load_dotenv(os.path.join(REPO_ROOT, ".env"))

DB_PATH = os.environ.get("DB_PATH") or os.path.join(REPO_ROOT, "data", "master.db")
DATA_DIR = os.path.dirname(os.path.abspath(DB_PATH))
MODEL_DIR = os.path.join(DATA_DIR, "modelFits")
# Raw collection database written by the ETL (games, odds_lines, kenpom_raw). The API only reads it.
COLLECT_DB_PATH = os.environ.get("COLLECT_DB_PATH") or os.path.join(DATA_DIR, "collect.db")


def model_file(stored):
    """Resolve one modelPath entry to a file in MODEL_DIR.

    New rows store bare filenames. Older rows hold absolute server paths from before the data
    folder moved (/home/ubuntu/myCbbModel/backend/data/modelFits/...), so only the filename is used.
    """
    return os.path.join(MODEL_DIR, os.path.basename(stored))
