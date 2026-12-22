import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Slate, GameSummary } from '../../lib/api';
import { getJSON, fmtSpread, fmtNum } from '../../lib/api';
import { addDays, formatDayLong, formatTime, zoneLabel } from '../../lib/time';
import GameDetail from './GameDetail';

export const TOP_N = 25; // AP Top 25
const BAR_H = 56; // the landing's docked bar (.lp-bar): keep an opened row below it

const isTop = (g: GameSummary) => g.away.ap_rank !== null || g.home.ap_rank !== null;

/** Total text: the long form, with the short one swapped in on phones (CSS). */
const TotalText = ({ long, short }: { long: string; short: string }) =>
  long === short ? <>{long}</> : <><span className="t-long">{long}</span><span className="t-short">{short}</span></>;

/** The line and total as shown for a game. Before the result: the spread on the favourite ("-3.5") and
    "O/U 141.5". Once final: the spread on the team that covered, with its own sign, and "Over" / "Under", both
    flagged as hits (green). A push keeps the pre-game look. `side` is null for a pick'em / no spread. */
const markets = (g: GameSummary) => {
  const final = g.status === 'final' && g.result;
  const cover = final && (g.result!.cover === 'home' || g.result!.cover === 'away') ? g.result!.cover as 'home' | 'away' : null;
  const ou = final && (g.result!.ou === 'over' || g.result!.ou === 'under') ? g.result!.ou : null;
  let side: 'away' | 'home' | null = null, spread = '';
  if (g.spread !== null) {
    if (cover) { side = cover; spread = fmtSpread(cover === 'home' ? g.spread : -g.spread); }
    else if (g.spread === 0) spread = 'PK';
    else { side = g.spread < 0 ? 'home' : 'away'; spread = fmtSpread(-Math.abs(g.spread)); }
  }
  const total = g.total === null ? '' : `${ou === 'over' ? 'Over' : ou === 'under' ? 'Under' : 'O/U'} ${fmtNum(g.total)}`;
  // phones: "o151.5" / "u151.5" once final
  const totalShort = g.total === null ? '' : ou ? `${ou[0]}${fmtNum(g.total)}` : total;
  return { side, spread, spreadHit: !!cover, total, totalShort, totalHit: !!ou };
};

/** Collapsed row: "(spread)" on the line of the team it belongs to (a pick'em: top), "(total)" on the other. */
const rowVals = (g: GameSummary) => {
  const m = markets(g);
  const sp = m.spread && <span className={`sp-mval ${m.spreadHit ? 'hit' : ''}`}>({m.spread})</span>;
  const tot = m.total && <span className={`sp-mval ${m.totalHit ? 'hit' : ''}`}>(<TotalText long={m.total} short={m.totalShort} />)</span>;
  return m.side === 'home' ? { away: tot || <span />, home: sp || <span /> } : { away: sp || <span />, home: tot || <span /> };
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
      if (!(need > avail && avail > 0)) return;
      let size = Math.max(min, Math.floor((max * avail / need) * 10) / 10);
      l.style.fontSize = `${size}px`;
      // text doesn't always scale exactly with font size (letter spacing, rounding): step down until it fits
      while (l.offsetWidth > avail && size > min) { size = Math.max(min, size - 0.5); l.style.fontSize = `${size}px`; }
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

/** The open game's title, one centred row: "11:00 AM · SYRACUSE @ PROVIDENCE (-2.5) · O/U 142.5", the line on the
    favourite; once final, "... (+2.5) ... · Under 142.5" in green: the side that covered and the total that hit. */
const HeroTitle = ({ g }: { g: GameSummary }) => {
  const final = g.status === 'final' && g.home.score !== null;
  const m = markets(g);
  const lineFor = (side: 'away' | 'home') => (m.side === side || (m.side === null && side === 'home') ? m.spread : '');
  const team = (side: 'away' | 'home') => {
    const t = g[side];
    const won = final && t.score! > g[side === 'home' ? 'away' : 'home'].score!;
    return (
      <span className={`sp-hero-team ${won ? 'won' : ''} ${final && !won ? 'lost' : ''}`}>
        {t.ap_rank !== null && <span className="sp-hero-rank">#{t.ap_rank}</span>}
        <span className="sp-hero-name">{t.name}</span>
        {final && <span className="sp-hero-score">{t.score}</span>}
        {lineFor(side) && <span className={`sp-hero-line ${m.spreadHit ? 'hit' : ''}`}>({lineFor(side)})</span>}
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
          <span className={`sp-hero-ou ${m.totalHit ? 'hit' : ''}`}><TotalText long={m.total} short={m.totalShort} /></span>
        </>}
      </FitLine>
    </span>
  );
};

const GameRow = ({ g, open, onToggle }: { g: GameSummary; open: boolean; onToggle: () => void }) => {
  const ref = useRef<HTMLLIElement>(null);
  const final = g.status === 'final';
  const awayWon = final && g.away.score! > g.home.score!;
  const homeWon = final && g.home.score! > g.away.score!;
  const vals = rowVals(g);

  // Opening a row can collapse another one above it and pull this one up under the bar; a linked game
  // (?game=) starts below the fold. Either way, put the row just under the bar.
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const top = ref.current.getBoundingClientRect().top;
    if (top < BAR_H + 8 || top > window.innerHeight - 80) window.scrollTo({ top: window.scrollY + top - BAR_H - 12 });
  }, [open]);

  return (
    <li ref={ref} className={`sp-row ${open ? 'open' : ''}`}>
      <button className={`sp-main sp-game ${open ? 'sp-main-open' : ''}`} onClick={onToggle} aria-expanded={open}>
        {open ? <HeroTitle g={g} /> : <>
        <span className="sp-time" title={`Tip (${zoneLabel()})`}>{formatTime(g.commence_time)}</span>
        <span className="sp-teams">
          <span className={`sp-team ${awayWon ? 'won' : ''}`}>
            <span className="sp-who"><Rank rank={g.away.ap_rank} /><span className="sp-name">{g.away.name}</span></span>
            <span className="sp-score">{final ? g.away.score : ''}</span>
            {vals.away}
          </span>
          <span className={`sp-team ${homeWon ? 'won' : ''}`}>
            <span className="sp-who"><span className="sp-at">@</span><Rank rank={g.home.ap_rank} /><span className="sp-name">{g.home.name}</span></span>
            <span className="sp-score">{final ? g.home.score : ''}</span>
            {vals.home}
          </span>
        </span>
        </>}
        {open && <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>}
      </button>
      {open && <div className="sp-detail"><GameDetail game={g} /></div>}
    </li>
  );
};

/** The day title (today's date in orange); clicking it opens the native date picker. */
export const DayPicker = ({ day, today, min, max, onPick }: {
  day: string; today: string; min?: string | null; max?: string | null; onPick: (d: string) => void;
}) => {
  const input = useRef<HTMLInputElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  // Full size unless the date is wider than the button (long dates on phones): then shrink it just enough.
  useLayoutEffect(() => {
    const b = btn.current, t = title.current;
    if (!b || !t) return;
    const fit = () => {
      t.style.removeProperty('--fit');
      const cs = getComputedStyle(b);
      const room = b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const w = t.getBoundingClientRect().width;
      if (w > room && room > 0) t.style.setProperty('--fit', String(Math.max(0.7, room / w)));
    };
    fit();
    document.fonts?.ready.then(fit);
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    return () => ro.disconnect();
  }, [day]);
  const open = () => {
    const el = input.current;
    if (!el) return;
    try { el.showPicker(); } catch { el.focus(); }
  };
  return (
    <div className="sp-day">
      <button ref={btn} className="sp-day-btn" onClick={open}
        aria-label={`Pick a date (showing ${day === today ? 'today, ' : ''}${formatDayLong(day)})`}>
        <span ref={title} className={`sp-day-title${day === today ? ' is-today' : ''}`}>{formatDayLong(day)}</span>
      </button>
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
          <DayPicker day={day} today={today} min={slate?.season_first} max={slate?.season_last} onPick={onDay} />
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
        <p className="lp-empty">{slate.games.length ? `No AP Top ${TOP_N} teams play on this day.` : 'No data yet, check back later.'}</p>
      )}
      {games.length > 0 && (
        <>
          <ul className="sp-list sp-games">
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
