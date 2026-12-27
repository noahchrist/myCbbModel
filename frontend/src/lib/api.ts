export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

// ---- /slate/{date}

export interface TeamSide {
  kpid: number | null;
  name: string;
  full_name: string;
  ap_rank: number | null; // AP Top 25 rank in the latest poll before tip (null = unranked)
  score: number | null;
}

export interface GameResult {
  margin: number; // home - away
  total: number;
  cover: 'home' | 'away' | 'push' | null;
  ou: 'over' | 'under' | 'push' | null;
}

export type GameStatus = 'upcoming' | 'live' | 'pending' | 'unscored' | 'final';

export interface GameSummary {
  game_id: string;
  commence_time: string; // UTC
  status: GameStatus;
  away: TeamSide;
  home: TeamSide;
  spread: number | null; // consensus (median) home spread
  total: number | null;
  n_books: number;
  fanduel_spread: number | null;
  result: GameResult | null;
}

/** Whether a day has games: 'none' = there are none, 'unknown' = too early to tell, or not posted by the books yet. */
export type DayState = 'games' | 'none' | 'unknown';

/** What an empty Games day says. */
export const noGames = (state: DayState) => (state === 'none' ? 'No games this day.' : 'No data yet.');

export interface Slate {
  date: string;
  today: string;
  state: DayState;
  updated_at: string | null; // when lines were last checked
  kenpom_snapshot: string | null;
  season_first: string | null;
  season_last: string | null;
  games: GameSummary[];
}

// ---- /pregame/{game_id}

export interface StatCell { value: number; rank: number; pct: number }

export interface KenpomStat {
  key: string;
  label: string;
  group: string;
  direction: 1 | -1 | 0;
  away: StatCell | null;
  home: StatCell | null;
}

export interface LogEntry {
  game_id: string;
  commence_time: string;
  game_date: string;
  home: boolean;
  opponent: string;
  pts: number;
  opp_pts: number;
  margin: number;
  total: number;
  spread: number | null; // the team's own spread (-12 = 12-point favourite)
  line_total: number | null;
  cover_margin: number | null;
  ats: 'W' | 'L' | 'P' | null;
  total_vs_line: number | null;
  ou: 'O' | 'U' | 'P' | null;
  kp_snapshot?: string;
  adjO?: number;
  adjO_pct?: number;
  adjO_rank?: number;
  adjD?: number;
  adjD_pct?: number;
  adjD_rank?: number;
}

export type LeagueRank = { rank: number; pct: number };

export interface RecordBlock {
  games: number;
  wins: number;
  losses: number;
  ats: { W: number; L: number; P: number };
  ou: { O: number; U: number; P: number };
  avg_margin: number | null;
  avg_cover_margin: number | null;
  avg_pts: number | null;
  avg_opp_pts: number | null;
  avg_total: number | null;
  avg_total_vs_line: number | null;
  // league rank and percentile over the same window (1 = best record / cover % / margin, most overs / highest
  // totals; ties share a rank)
  record_rank: LeagueRank | null;
  ats_rank: LeagueRank | null;
  avg_margin_rank: LeagueRank | null;
  avg_cover_margin_rank: LeagueRank | null;
  ou_rank: LeagueRank | null;
  avg_total_rank: LeagueRank | null;
  avg_total_vs_line_rank: LeagueRank | null;
}

export interface TeamAnalysis {
  recent: LogEntry[];
  records: { season: RecordBlock; last10: RecordBlock };
}

export interface BookLine {
  book: string;
  name: string;
  open_spread: number | null;
  spread: number | null;
  home_spread_price: number | null;
  away_spread_price: number | null;
  open_total: number | null;
  total: number | null;
  over_price: number | null;
  under_price: number | null;
  updated: string;
}

export interface MovementPoint {
  t: string;
  fanduel_spread: number | null;
  fanduel_total: number | null;
  draftkings_spread: number | null;
  draftkings_total: number | null;
}

export interface Pregame {
  game: GameSummary;
  kenpom: { snapshot: string | null; data_through: string | null; n_teams: number; stats: KenpomStat[] };
  teams: { away: TeamAnalysis; home: TeamAnalysis };
  n_ranked_teams: number; // teams ranked for margin vs spread / total vs line
  books: BookLine[];
  movement: MovementPoint[];
  generated_at: string;
}

// ---- requests
// Every call sends the session cookie (HttpOnly, set by the API; scripts never see it). A 401 means the
// session is gone, so the auth provider (lib/auth.tsx) is told to drop the user it shows.

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const AUTH_EXPIRED = 'auth:expired';

export const apiFetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, credentials: 'include' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, "Couldn't reach the server. Try again."); // the browser's own text is "Failed to fetch"
  }
  if (res.status === 401) window.dispatchEvent(new Event(AUTH_EXPIRED));
  return res;
};

const fail = async (res: Response): Promise<never> => {
  let msg = 'Something went wrong. Try again.';
  try {
    const body = await res.json();
    if (typeof body?.detail === 'string') msg = body.detail;
  } catch { /* not JSON */ }
  throw new ApiError(res.status, msg);
};

export const getJSON = async <T,>(path: string, signal?: AbortSignal): Promise<T> => {
  const res = await apiFetch(path, { signal });
  if (!res.ok) return fail(res);
  return res.json() as Promise<T>;
};

/** POST/DELETE/... with an optional JSON body; throws ApiError with the API's `detail` message. */
export const sendJSON = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const res = await apiFetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) return fail(res);
  return res.json() as Promise<T>;
};

// ---- formatting

/** +3.5 / -7 / PK */
export const fmtSpread = (s: number | null | undefined) => {
  if (s === null || s === undefined) return '–';
  if (s === 0) return 'PK';
  const v = Number.isInteger(s * 2) ? s : Math.round(s * 100) / 100;
  return s > 0 ? `+${v}` : `${v}`;
};

/** 1 -> "1st", 2 -> "2nd", 3 -> "3rd", 11 -> "11th", 22 -> "22nd". */
export const ordinal = (n: number) => {
  const r100 = n % 100, r10 = n % 10;
  const suf = r100 >= 11 && r100 <= 13 ? 'th' : r10 === 1 ? 'st' : r10 === 2 ? 'nd' : r10 === 3 ? 'rd' : 'th';
  return `${n}${suf}`;
};

export const fmtNum = (n: number | null | undefined, digits = 1) =>
  n === null || n === undefined ? '–' : Number(n.toFixed(digits)).toString();

export const fmtSigned = (n: number | null | undefined, digits = 1) =>
  n === null || n === undefined ? '–' : `${n > 0 ? '+' : ''}${Number(n.toFixed(digits))}`;

export const fmtPrice = (p: number | null | undefined) =>
  p === null || p === undefined ? '' : p > 0 ? `+${p}` : `${p}`;
