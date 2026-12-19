import { useEffect, useState } from 'react';
import { getJSON, fmtNum } from '../../lib/api';
import { addDays, formatDayLong, formatDayShort } from '../../lib/time';
import { DayPicker, relDay } from '../games/SlatePanel';

// ---- GET /community-picks/{date}

export interface PickModel {
  id: number;
  name: string;
  deleted: boolean;
  edge: number | null;
  units: number | null;
  units_won: number | null;
}

export interface CommunityPick {
  game_id: string;
  home: string;
  away: string;
  home_score: number | null;
  away_score: number | null;
  bet_type: 'spread' | 'total';
  pick: string; // "Over 160.5", "Duke Blue Devils -3.5"
  result: 'win' | 'loss' | 'push' | null;
  models: PickModel[];
  n_models: number;
  avg_edge: number | null;
  units: number;
  opposed: number; // models on the other side of the same game + bet type
}

export interface CommunityDay {
  date: string;
  n_models: number; // models with at least one pick on the day
  picks: CommunityPick[];
  first_date: string | null;
  last_date: string | null;
  prev_date: string | null; // nearest earlier / later day with picks
  next_date: string | null;
}

const RESULT_LABEL = { win: 'Win', loss: 'Loss', push: 'Push' } as const;

const Result = ({ p }: { p: CommunityPick }) => (
  <span className={`cp-result ${p.result ?? 'pending'}`}>{p.result ? RESULT_LABEL[p.result] : 'Pending'}</span>
);

const PickRow = ({ p, nModels, open, onToggle }: { p: CommunityPick; nModels: number; open: boolean; onToggle: () => void }) => {
  const share = nModels ? p.n_models / nModels : 0;
  const scored = p.home_score !== null && p.away_score !== null;
  return (
    <li className={`sp-row cp-row ${open ? 'open' : ''}`}>
      <button className="sp-main cp-main" onClick={onToggle} aria-expanded={open}>
        <span className="cp-pick">
          <span className="cp-pick-name">{p.pick}</span>
          <span className="cp-game">
            {p.away}{scored ? ` ${p.away_score}` : ''} <span className="sp-at">@</span> {p.home}{scored ? ` ${p.home_score}` : ''}
          </span>
        </span>
        <span className="cp-models">
          <span className="cp-count"><b>{p.n_models}</b> of {nModels}</span>
          <span className="cp-bar" aria-hidden><span style={{ width: `${Math.round(share * 100)}%` }} /></span>
          {p.opposed > 0 && <span className="cp-against">{p.opposed} on the other side</span>}
        </span>
        <span className="cp-num cp-edge"><span className="cp-mlabel">avg edge </span>{p.avg_edge === null ? '–' : `${fmtNum(p.avg_edge)} pts`}</span>
        <span className="cp-num cp-units"><span className="cp-mlabel">units </span>{fmtNum(p.units, 0)}u</span>
        <Result p={p} />
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </button>
      {open && (
        <div className="cp-detail">
          <p className="cp-detail-head">
            {p.n_models === 1 ? 'One model' : `${p.n_models} models`} on {p.pick} ({p.bet_type === 'total' ? 'total' : 'spread'})
          </p>
          <ul className="cp-model-list">
            {p.models.map((m) => (
              <li key={m.id}>
                <span className="cp-model-name">{m.name}{m.deleted && <span className="sp-dim"> (deleted)</span>}</span>
                <span className="cp-num">{m.edge === null ? '–' : `${fmtNum(m.edge)} pts edge`}</span>
                <span className="cp-num">{fmtNum(m.units, 0)}u</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
};

/**
 * Community Picks: what every model picked on one day, grouped by game and pick, most-agreed first.
 * `actions` is rendered at the right of the toolbar (the My Models button).
 */
const CommunityPicks = ({ day, today, onDay, actions }: {
  day: string; today: string; onDay: (d: string) => void; actions?: React.ReactNode;
}) => {
  const [data, setData] = useState<CommunityDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setData(null);
    setError(null);
    setOpenKey(null);
    getJSON<CommunityDay>(`/community-picks/${day}`, ctl.signal)
      .then(setData)
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, [day]);

  const sub = [relDay(day, today), data && data.picks.length ? `${data.n_models} models, ${data.picks.length} picks` : '']
    .filter(Boolean).join(' · ');

  return (
    <div className="lp-panel sp cp">
      <div className="sp-toolbar">
        <div className="sp-daynav">
          <button className="sp-icon" onClick={() => onDay(addDays(day, -1))} aria-label="Previous day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
          <DayPicker day={day} min={data?.first_date} onPick={onDay}>
            <span className="sp-day-title">{formatDayLong(day)}</span>
            <span className="sp-day-sub">{sub || '\u00a0'}</span>
          </DayPicker>
          <button className="sp-icon" onClick={() => onDay(addDays(day, 1))} aria-label="Next day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
          {day !== today && <button className="sp-pill" onClick={() => onDay(today)}>Today</button>}
        </div>
        {actions}
      </div>

      {error && <p className="lp-empty">Couldn't load picks ({error}).</p>}
      {!error && !data && <p className="lp-empty">Loading picks…</p>}
      {data && data.picks.length === 0 && (
        <div className="lp-empty cp-empty">
          <p>No model picks on this day.</p>
          {(data.prev_date || data.next_date) && (
            <p className="cp-jump">
              {data.prev_date && <button className="sp-pill" onClick={() => onDay(data.prev_date!)}>← Picks on {formatDayShort(data.prev_date)}</button>}
              {data.next_date && <button className="sp-pill" onClick={() => onDay(data.next_date!)}>Picks on {formatDayShort(data.next_date)} →</button>}
            </p>
          )}
        </div>
      )}
      {data && data.picks.length > 0 && (
        <>
          <div className="sp-head cp-main" aria-hidden>
            <span>Pick</span><span>Models</span><span>Avg edge</span><span>Units</span><span>Result</span><span />
          </div>
          <ul className="sp-list">
            {data.picks.map((p) => {
              const key = `${p.game_id}|${p.bet_type}|${p.pick}`;
              return <PickRow key={key} p={p} nModels={data.n_models} open={openKey === key}
                onToggle={() => setOpenKey(openKey === key ? null : key)} />;
            })}
          </ul>
        </>
      )}
    </div>
  );
};

export default CommunityPicks;
