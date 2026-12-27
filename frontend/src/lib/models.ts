// Models tab: types for the model engine API (backend/app/models_api.py) and small formatters.

import type { DayState } from './api';

export type BaseKey = 'modern' | 'hybrid' | 'oldschool';
export type RiskKey = 'reserved' | 'moderate' | 'aggressive';

export interface Settings {
  sliders: Record<string, number>;
  trust: number;   // how far the model backs itself against the line; shown the other way round (marketTrust)
  risk: RiskKey;
}

export interface Meta {
  bases: { key: BaseKey; label: string; share: number; blurb: string; k_spread: number }[];
  categories: { key: string; label: string; stats: string[] }[];
  risk: { key: RiskKey; label: string; kelly: number; min_ev: number; max_picks: number; blurb: string }[];
  defaults: Settings;
  max_models: number;
  bankroll: number;
  max_stake: number;
  picks_from: string;
}

export interface Stats {
  picks: number;
  pending: number;
  wins: number;
  losses: number;
  pushes: number;
  units: number;
  staked: number;
  roi: number | null;
  bankroll: number;
  clv_pts: number | null;
  beat_close: number | null;
}

export interface Explain {
  cat: string;
  label: string;
  pts: number;
  slider: number;
  boosted: boolean;
  stat?: string;
  home_rank?: number;
  away_rank?: number;
}

export interface Pick {
  id: number;
  game_id: string;
  pick_day: string;
  commence_time: string;
  home_team: string;
  away_team: string;
  home_short: string;
  away_short: string;
  bet_type: 'spread' | 'total';
  side: 'home' | 'away' | 'over' | 'under';
  pick: string;
  pick_short: string; // no mascot (phones, tablets)
  line: number;
  price: number;
  market_prob: number;
  model_value: number;
  model_prob: number;
  edge: number;
  ev: number;
  stake: number;
  explain: Explain[];
  close_line: number | null;
  close_price: number | null;
  clv_pts: number | null;
  clv_prob: number | null;
  home_score: number | null;
  away_score: number | null;
  result: 'win' | 'loss' | 'push' | 'void' | null;
  units: number | null;
  source: 'live' | 'backfill';
}

/** A model's lifter colours (hair, weights, belt), from its settings + seed. */
export interface LifterColors { hair: string; weights: string; belt: string; accent: string; character?: string }

export interface ModelSummary {
  id: number;
  bankroll: { day: string; bankroll: number }[];
  colors: LifterColors;
  name: string;
  base: BaseKey;
  base_label: string;
  created_at: string;
  settings: Settings;
  risk_label: string;
  archetype: string;
  stats: Stats;
  by_day: Record<string, { n: number; wins: number; losses: number }>; // picks made each day and how they did
  last_run: string | null; // the last day it looked for picks
}

export interface ModelDetail extends ModelSummary {
  weights: { cat: string; label: string; learned: number; reach: number }[];
  home_court: number;
  by_type: { spread: Stats; total: Stats };
  today: string;
  picks: Pick[];
}

export interface MyModels {
  models: ModelSummary[];
  limit: number | null;
  can_create: boolean;
}

export interface Preview {
  base: BaseKey;
  from: string;
  to: string;
  days: number;
  picks: number;
  wins: number;
  losses: number;
  pushes: number;
  units: number;
  staked: number;
  roi: number | null;
  avg_ev: number | null;
  avg_stake: number | null;
  clv_pts: number | null;
  beat_close: number | null;
  picks_per_day: number;
  totals: number;
  curve: { date: string; units: number }[];
}

export interface CommunityPick {
  key: string;
  game_id: string;
  bet_type: 'spread' | 'total';
  side: 'home' | 'away' | 'over' | 'under';
  pick: string;
  pick_short: string;
  line: number;
  price: number;
  home_team: string;
  away_team: string;
  home_short: string;
  away_short: string;
  commence_time: string;
  home_score: number | null;
  away_score: number | null;
  result: 'win' | 'loss' | 'push' | 'void' | null;
  n_models: number; // models that bet this side
  n_ev: number;     // models whose chance gives +EV at this price (includes the bettors)
  n_lean: number;   // models that give this side more than 50% (includes the +EV ones)
  n_priced: number; // models that priced this market (the average is over these)
  consensus_prob: number; // average chance over every model that priced the market
  consensus_ev: number;   // EV of that chance at the line's price
  clv_pts: number | null;
  community_pick: boolean;
}

export interface CommunityDay {
  date: string;
  n_models: number; // models that ran on the day
  n_active: number;
  min_ev: number;
  picks: CommunityPick[]; // community picks only
  n_considered: number;   // sides any model picked, before the +EV filter
  state: DayState;
  first_date: string | null;
  last_date: string | null;
  prev_date: string | null;
  next_date: string | null;
  today: string;
}

// ---- formatters

export const pct = (p: number | null | undefined, digits = 1) =>
  p === null || p === undefined ? '–' : `${(p * 100).toFixed(digits)}%`;

export const signedPct = (p: number | null | undefined, digits = 1) =>
  p === null || p === undefined ? '–' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p * 100).toFixed(digits)}%`;

export const units = (u: number | null | undefined, digits = 1) =>
  u === null || u === undefined ? '–' : `${u > 0 ? '+' : u < 0 ? '−' : ''}${Math.abs(u).toFixed(digits)}u`;

export const pts = (p: number | null | undefined, digits = 1) =>
  p === null || p === undefined ? '–' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(digits)}`;

export const record = (s: { wins: number; losses: number; pushes: number }) =>
  `${s.wins}-${s.losses}${s.pushes ? `-${s.pushes}` : ''}`;

export const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

/** `Settings.trust` as the Market Trust slider shows it, and back: 10 = lean on the market most. */
export const marketTrust = (t: number) => 10 - t;

export const tone = (n: number | null | undefined) => (n === null || n === undefined || n === 0 ? '' : n > 0 ? 'pos' : 'neg');

export interface PublicModel {
  id: number;
  colors: LifterColors;
  name: string;
  owner: string;
  mine: boolean;
  base: BaseKey;
  base_label: string;
  risk: RiskKey;
  risk_label: string;
  archetype: string;
  created_at: string;
  stats: Stats;
}

export interface AllModels {
  models: PublicModel[];
  all: Stats;
  all_series: { day: string; units: number }[];      // every model's units won, by day
  community: Stats;                                  // community picks, 1 unit on each
  community_series: { day: string; net: number }[];  // wins minus losses, by day
  picks_from: string;
}

/** What a day without picks says: no games, games but no pick, or too early (`ran`: today's picks have been made). */
export const noPicks = (state: DayState, day: string, today: string, ran: boolean) =>
  state === 'none' ? 'No games this day.'
    : state === 'games' && (day < today || (day === today && ran)) ? 'No picks identified.'
      : 'No data yet.';
