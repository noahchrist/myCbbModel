import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { Slate, GameSummary } from '../lib/api';
import { getJSON, fmtSpread } from '../lib/api';
import { todayCentral, addDays, formatDayLong, formatTime, zoneLabel } from '../lib/time';
import GameDetail from '../components/games/GameDetail';

const TOP_N = 50;

const relDay = (day: string, today: string) =>
  day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : day === addDays(today, -1) ? 'Yesterday' : '';

const isTop = (g: GameSummary) =>
  (g.away.rank !== null && g.away.rank <= TOP_N) || (g.home.rank !== null && g.home.rank <= TOP_N);

/** "Duke -7.5" from the consensus home spread. */
const spreadLabel = (g: GameSummary) => {
  if (g.spread === null) return '–';
  if (g.spread === 0) return 'PK';
  const fav = g.spread < 0 ? g.home.name : g.away.name;
  return `${fav} ${fmtSpread(-Math.abs(g.spread))}`;
};

const Rank = ({ rank }: { rank: number | null }) =>
  rank === null ? null : <span className={`rank ${rank <= TOP_N ? 'top' : ''}`}>{rank}</span>;

const StatusCell = ({ g }: { g: GameSummary }) => {
  if (g.status === 'final' && g.result) {
    const coverName = g.result.cover === 'home' ? g.home.name : g.result.cover === 'away' ? g.away.name : null;
    return (
      <div className="gr-status final">
        <span className="gr-label">Final</span>
        <span className="gr-badges">
          {g.result.cover && <span className="badge">{coverName ? `${coverName} covered` : 'Push (ATS)'}</span>}
          {g.result.ou && <span className="badge">{g.result.ou === 'push' ? 'Push (total)' : g.result.ou === 'over' ? 'Over' : 'Under'}</span>}
        </span>
      </div>
    );
  }
  if (g.status === 'live') return <div className="gr-status"><span className="gr-label live">In progress</span></div>;
  if (g.status === 'pending') return <div className="gr-status"><span className="gr-label">Score pending</span></div>;
  if (g.status === 'unscored') return <div className="gr-status"><span className="gr-label">No score recorded</span></div>;
  return <div className="gr-status"><span className="gr-label">Upcoming</span></div>;
};

const GameRow = ({ g, open, onToggle }: { g: GameSummary; open: boolean; onToggle: () => void }) => {
  const final = g.status === 'final';
  const awayWon = final && g.away.score! > g.home.score!;
  const homeWon = final && g.home.score! > g.away.score!;
  return (
    <li className={`game-row ${open ? 'open' : ''}`}>
      <button className="gr-main" onClick={onToggle} aria-expanded={open}>
        <span className="gr-time">{formatTime(g.commence_time)}</span>
        <span className="gr-teams">
          <span className={`gr-team ${awayWon ? 'won' : ''}`}>
            <Rank rank={g.away.rank} /><span className="gr-name">{g.away.name}</span>
            {final && <span className="gr-score">{g.away.score}</span>}
          </span>
          <span className={`gr-team ${homeWon ? 'won' : ''}`}>
            <Rank rank={g.home.rank} /><span className="gr-at">@</span><span className="gr-name">{g.home.name}</span>
            {final && <span className="gr-score">{g.home.score}</span>}
          </span>
        </span>
        <span className="gr-line">
          <span className="gr-spread">{spreadLabel(g)}</span>
          <span className="gr-total">{g.total === null ? '' : `O/U ${g.total}`}</span>
        </span>
        <StatusCell g={g} />
        <span className="gr-chevron" aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open && <GameDetail game={g} />}
    </li>
  );
};

const GamesPage = () => {
  const { date } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = todayCentral();
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today;
  const openId = params.get('game');
  const topOnly = params.get('filter') === 'top50';

  const [slate, setSlate] = useState<Slate | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setSlate(null);
    setError(null);
    getJSON<Slate>(`/slate/${day}`, ctl.signal)
      .then(setSlate)
      .catch(e => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, [day]);

  const games = useMemo(
    () => (slate ? (topOnly ? slate.games.filter(isTop) : slate.games) : []),
    [slate, topOnly],
  );

  const go = (d: string) => {
    const keep = topOnly ? '?filter=top50' : '';
    navigate(d === today ? `/games${keep}` : `/games/${d}${keep}`);
  };

  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v === null) p.delete(k); else p.set(k, v);
    setParams(p, { replace: true });
  };

  return (
    <div className="page games-page">
      <div className="games-toolbar">
        <div className="day-nav">
          <button className="btn btn-outline icon" onClick={() => go(addDays(day, -1))} aria-label="Previous day">←</button>
          <div className="day-title">
            <h1>{formatDayLong(day)}</h1>
            <span className="muted">
              {[relDay(day, today), `times in ${zoneLabel()}`].filter(Boolean).join(' · ')}
            </span>
          </div>
          <button className="btn btn-outline icon" onClick={() => go(addDays(day, 1))} aria-label="Next day">→</button>
          {day !== today && <button className="btn btn-outline" onClick={() => go(today)}>Today</button>}
        </div>
        <div className="seg" role="group" aria-label="Which games">
          <button className={!topOnly ? 'on' : ''} onClick={() => setParam('filter', null)}>
            All games{slate ? ` (${slate.games.length})` : ''}
          </button>
          <button className={topOnly ? 'on' : ''} onClick={() => setParam('filter', 'top50')}>
            KenPom top {TOP_N}{slate ? ` (${slate.games.filter(isTop).length})` : ''}
          </button>
        </div>
      </div>

      {error && <div className="empty-state">Could not load games ({error}).</div>}
      {!error && !slate && <div className="loading">Loading games…</div>}
      {slate && games.length === 0 && (
        <div className="empty-state">
          {slate.games.length ? `No top-${TOP_N} teams play on this day.` : 'No games with lines on this day.'}
        </div>
      )}
      {games.length > 0 && (
        <>
          <div className="games-head" aria-hidden>
            <span>Tip</span><span>Matchup <span className="muted">(KenPom rank)</span></span>
            <span>Line <span className="muted">(consensus)</span></span><span>Status</span><span />
          </div>
          <ul className="games-list">
            {games.map(g => (
              <GameRow key={g.game_id} g={g} open={openId === g.game_id}
                onToggle={() => setParam('game', openId === g.game_id ? null : g.game_id)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export default GamesPage;
