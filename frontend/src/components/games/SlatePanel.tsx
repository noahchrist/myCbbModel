import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Slate, GameSummary } from '../../lib/api';
import { getJSON, fmtSpread, fmtNum } from '../../lib/api';
import { addDays, formatDayLong, formatTime, zoneLabel } from '../../lib/time';
import GameDetail from './GameDetail';

export const TOP_N = 25; // AP Top 25
const BAR_H = 56; // the landing's docked bar (.lp-bar): keep an opened row below it

export const relDay = (day: string, today: string) =>
  day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : day === addDays(today, -1) ? 'Yesterday' : '';

const isTop = (g: GameSummary) => g.away.ap_rank !== null || g.home.ap_rank !== null;

/** "Duke -7.5" from the consensus home spread. */
const spreadLabel = (g: GameSummary) => {
  if (g.spread === null) return '–';
  if (g.spread === 0) return 'PK';
  const fav = g.spread < 0 ? g.home.name : g.away.name;
  return `${fav} ${fmtSpread(-Math.abs(g.spread))}`;
};

/** AP Top 25 rank, only for ranked teams. */
const Rank = ({ rank }: { rank: number | null }) =>
  rank === null ? null : <span className="sp-rank" title={`AP #${rank}`}>{rank}</span>;

/** One line of text that never wraps: its font shrinks (down to `min` px) until it fits its container. */
const FitLine = ({ max, min, children }: { max: number; min: number; children: React.ReactNode }) => {
  const box = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = box.current, l = line.current;
    if (!b || !l) return;
    const fit = () => {
      l.style.fontSize = `${max}px`;
      const avail = b.clientWidth, need = l.offsetWidth;
      if (need > avail && avail > 0) l.style.fontSize = `${Math.max(min, Math.floor((max * avail / need) * 10) / 10)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    // the web font is wider than the fallback: refit once it has loaded
    document.fonts?.ready.then(fit);
    document.fonts?.addEventListener('loadingdone', fit);
    return () => { ro.disconnect(); document.fonts?.removeEventListener('loadingdone', fit); };
  }, [max, min, children]);
  return <span ref={box} className="sp-fit"><span ref={line} className="sp-fit-line">{children}</span></span>;
};

/** The open game's title, one centred row: "11:00 AM · SYRACUSE @ PROVIDENCE (-2.5) · O/U 142.5", the line on the favourite. */
const HeroTitle = ({ g }: { g: GameSummary }) => {
  const final = g.status === 'final' && g.home.score !== null;
  const favSide = g.spread === null || g.spread === 0 ? null : g.spread < 0 ? 'home' : 'away';
  const team = (side: 'away' | 'home') => {
    const t = g[side];
    const won = final && t.score! > g[side === 'home' ? 'away' : 'home'].score!;
    return (
      <span className={`sp-hero-team ${won ? 'won' : ''} ${final && !won ? 'lost' : ''}`}>
        {t.ap_rank !== null && <span className="sp-hero-rank">#{t.ap_rank}</span>}
        <span className="sp-hero-name">{t.name}</span>
        {final && <span className="sp-hero-score">{t.score}</span>}
        {favSide === side && <span className="sp-hero-line">({fmtSpread(-Math.abs(g.spread!))})</span>}
        {side === 'home' && g.spread === 0 && <span className="sp-hero-line">(PK)</span>}
      </span>
    );
  };
  return (
    <span className="sp-hero">
      <FitLine max={25} min={9}>
        <span className="sp-hero-time">{formatTime(g.commence_time)}</span>
        <span className="sp-hero-sep" aria-hidden>·</span>
        {team('away')}<span className="sp-hero-at">@</span>{team('home')}
        {g.total !== null && <>
          <span className="sp-hero-sep" aria-hidden>·</span>
          <span className="sp-hero-ou">O/U {fmtNum(g.total)}</span>
        </>}
      </FitLine>
    </span>
  );
};

const StatusCell = ({ g }: { g: GameSummary }) => {
  if (g.status === 'final' && g.result) {
    const coverName = g.result.cover === 'home' ? g.home.name : g.result.cover === 'away' ? g.away.name : null;
    return (
      <div className="sp-status final">
        <span className="sp-label">Final</span>
        <span className="sp-badges">
          {g.result.cover && <span className="sp-badge">{coverName ? `${coverName} covered` : 'Push (ATS)'}</span>}
          {g.result.ou && <span className="sp-badge">{g.result.ou === 'push' ? 'Push (total)' : g.result.ou === 'over' ? 'Over' : 'Under'}</span>}
        </span>
      </div>
    );
  }
  if (g.status === 'live') return <div className="sp-status"><span className="sp-label live">In progress</span></div>;
  // live scores land within ~15 min of a final, so "pending" (3–36 h after tip) is rare: a late or long game
  if (g.status === 'pending') return <div className="sp-status"><span className="sp-label">Awaiting final</span></div>;
  if (g.status === 'unscored') return <div className="sp-status"><span className="sp-label">No score recorded</span></div>;
  return <div className="sp-status"><span className="sp-label">Upcoming</span></div>;
};

const GameRow = ({ g, open, onToggle }: { g: GameSummary; open: boolean; onToggle: () => void }) => {
  const ref = useRef<HTMLLIElement>(null);
  const final = g.status === 'final';
  const awayWon = final && g.away.score! > g.home.score!;
  const homeWon = final && g.home.score! > g.away.score!;

  // Opening a row can collapse another one above it and pull this one up under the bar; a linked game
  // (?game=) starts below the fold. Either way, put the row just under the bar.
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const top = ref.current.getBoundingClientRect().top;
    if (top < BAR_H + 8 || top > window.innerHeight - 80) window.scrollTo({ top: window.scrollY + top - BAR_H - 12 });
  }, [open]);

  return (
    <li ref={ref} className={`sp-row ${open ? 'open' : ''}`}>
      <button className={`sp-main ${open ? 'sp-main-open' : ''}`} onClick={onToggle} aria-expanded={open}>
        {open ? <HeroTitle g={g} /> : <>
        <span className="sp-time">{formatTime(g.commence_time)}</span>
        <span className="sp-teams">
          <span className={`sp-team ${awayWon ? 'won' : ''}`}>
            <span className="sp-who"><Rank rank={g.away.ap_rank} /><span className="sp-name">{g.away.name}</span></span>
            <span className="sp-score">{final ? g.away.score : ''}</span>
          </span>
          <span className={`sp-team ${homeWon ? 'won' : ''}`}>
            <span className="sp-who"><Rank rank={g.home.ap_rank} /><span className="sp-name"><span className="sp-at">@ </span>{g.home.name}</span></span>
            <span className="sp-score">{final ? g.home.score : ''}</span>
          </span>
        </span>
        <span className="sp-line">
          <span className="sp-spread">{spreadLabel(g)}</span>
          <span className="sp-total">{g.total === null ? '' : `O/U ${fmtNum(g.total)}`}</span>
        </span>
        <StatusCell g={g} />
        </>}
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </button>
      {open && <div className="sp-detail"><GameDetail game={g} /></div>}
    </li>
  );
};

/** The date the native picker opens on; clicking the day title opens it. */
export const DayPicker = ({ day, min, max, onPick, children }: {
  day: string; min?: string | null; max?: string | null; onPick: (d: string) => void; children: React.ReactNode;
}) => {
  const input = useRef<HTMLInputElement>(null);
  const open = () => {
    const el = input.current;
    if (!el) return;
    try { el.showPicker(); } catch { el.focus(); }
  };
  return (
    <div className="sp-day">
      <button className="sp-day-btn" onClick={open} aria-label={`Pick a date (showing ${formatDayLong(day)})`}>{children}</button>
      <input ref={input} type="date" className="sp-day-input" tabIndex={-1} aria-hidden="true"
        value={day} min={min ?? undefined} max={max ?? undefined}
        onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) onPick(e.target.value); }} />
    </div>
  );
};

/**
 * The landing's Games panel: day navigation, all / AP Top 25 filter, and every game of the day.
 * Clicking a game expands its full pre-game analysis in place. The parent keeps day, filter and the open
 * game in the URL.
 */
const SlatePanel = ({ day, today, topOnly, openId, onDay, onFilter, onToggle, onLoaded }: {
  day: string; today: string; topOnly: boolean; openId: string | null;
  onDay: (d: string) => void; onFilter: (top: boolean) => void; onToggle: (id: string) => void;
  onLoaded?: () => void;
}) => {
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

  // after the rows are on the page (an open row has already scrolled itself into view by then)
  useEffect(() => { if (slate || error) onLoaded?.(); }, [slate, error]); // eslint-disable-line react-hooks/exhaustive-deps

  const games = useMemo(
    () => (slate ? (topOnly ? slate.games.filter(isTop) : slate.games) : []),
    [slate, topOnly],
  );
  const nTop = slate ? slate.games.filter(isTop).length : null;

  return (
    <div className="lp-panel sp">
      <div className="sp-toolbar">
        <div className="sp-daynav">
          <button className="sp-icon" onClick={() => onDay(addDays(day, -1))} aria-label="Previous day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
          <DayPicker day={day} min={slate?.season_first} max={slate?.season_last} onPick={onDay}>
            <span className="sp-day-title">{formatDayLong(day)}</span>
            {relDay(day, today) && <span className="sp-day-sub">{relDay(day, today)}</span>}
          </DayPicker>
          <button className="sp-icon" onClick={() => onDay(addDays(day, 1))} aria-label="Next day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
        </div>
        <div className="sp-switch" role="radiogroup" aria-label="Which games" data-on={topOnly ? 'top' : 'all'}>
          <span className="sp-switch-thumb" aria-hidden="true" />
          <button role="radio" aria-checked={!topOnly} onClick={() => onFilter(false)}
            title={slate ? `${slate.games.length} games` : undefined}>All</button>
          <button role="radio" aria-checked={topOnly} onClick={() => onFilter(true)}
            title={nTop !== null ? `${nTop} games with an AP Top ${TOP_N} team` : undefined}>Top {TOP_N}</button>
        </div>
      </div>

      {error && <p className="lp-empty">Couldn't load games ({error}).</p>}
      {!error && !slate && <p className="lp-empty">Loading games…</p>}
      {slate && games.length === 0 && (
        <p className="lp-empty">{slate.games.length ? `No AP Top ${TOP_N} teams play on this day.` : 'No games with lines on this day.'}</p>
      )}
      {games.length > 0 && (
        <>
          <div className="sp-head" aria-hidden>
            <span>Tip ({zoneLabel()})</span><span>Matchup</span><span>Line</span><span>Status</span><span />
          </div>
          <ul className="sp-list">
            {games.map(g => (
              <GameRow key={g.game_id} g={g} open={openId === g.game_id} onToggle={() => onToggle(g.game_id)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export default SlatePanel;
