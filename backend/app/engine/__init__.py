"""Model engine: training data, model fits, pricing (EV / Kelly), daily picks, grading.

Layout:
  common.py     stats, categories, bases, risk presets, db connections
  training.py   builds master.db `train_games` (history, last season, this season; one layout)
  model.py      features, fit (ridge, per-model seed), predict with sliders, explain
  markets.py    consensus lines and prices from collect.db `odds_lines` at a point in time
  pricing.py    probabilities, EV, Kelly stake, pick selection
  calibrate.py  base fits + calibration slope k per base and bet type
  store.py      schema for models / model_picks / model_runs / base_models / model_calibration
  picks.py      run a model over one day's games (shared by daily and backfill)
  daily.py      cron: today's picks for every active model
  grade.py      cron: closing lines, CLV, results, units
  backfill.py   picks for past days (demo models, new models' history)
  preview.py    fast backtest of builder settings on this season
"""
