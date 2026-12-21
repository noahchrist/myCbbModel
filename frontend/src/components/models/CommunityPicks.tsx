import { useEffect, useState } from 'react';
import { getJSON } from '../../lib/api';
import { addDays, formatDayLong, formatDayShort, formatTime } from '../../lib/time';
import { DayPicker, relDay } from '../games/SlatePanel';
import HelpTip from '../games/HelpTip';
import type { CommunityDay, CommunityPick } from '../../lib/models';
import { signedPct } from '../../lib/models';

const SupportRow = ({ label, n, of, tier }: { label: string; n: number; of: number; tier: number }) => (
  <li className={`cp-tier t${tier}`}>
    <span className="cp-tier-label">{label}</span>
    <span className="cp-bar" aria-hidden><span style={{ width: `${of ? Math.round((n / of) * 100) : 0}%` }} /></span>
    <span className="cp-tier-n"><b>{n}</b> of {of}</span>
  </li>
);

const PickRow = ({ p, open, onToggle }: { p: CommunityPick; open: boolean; onToggle: () => void }) => {
  const scored = p.home_score !== null && p.away_score !== null;
  return (
    <li className={`sp-row cp-row ${open ? 'open' : ''} ${p.result ? `res-${p.result}` : ''}`}>
      <button className="sp-main cp-main" onClick={onToggle} aria-expanded={open}>
        <span className="cp-pick">
          <span className="cp-game">
            {!scored && <>{formatTime(p.commence_time)} · </>}{p.away_team}{scored ? ` ${p.away_score}` : ''}
            {' '}<span className="sp-at">@</span> {p.home_team}{scored ? ` ${p.home_score}` : ''}
          </span>
          <span className="cp-pick-name">{p.pick}</span>
        </span>
        <span className="cp-res">
          <span className="cp-ev">{signedPct(p.consensus_ev)} EV</span>
        </span>
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </button>
      {open && (
        <div className="cp-detail">
          <ul className="cp-tiers">
            <SupportRow label="Lean" n={p.n_lean} of={p.n_priced} tier={3} />
            <SupportRow label="+EV" n={p.n_ev} of={p.n_priced} tier={2} />
            <SupportRow label="Bet" n={p.n_models} of={p.n_priced} tier={1} />
          </ul>
        </div>
      )}
    </li>
  );
};

/**
 * Community Picks: one day's community picks (sides with +EV at the all-model average chance), best first.
 * No model names (picks are private to their owners). `actions` sits at the right of the toolbar;
 * `children` (the Community Models section) follows the picks.
 */
const CommunityPicks = ({ day, today, onDay, actions, children }: {
  day: string; today: string; onDay: (d: string) => void; actions?: React.ReactNode; children?: React.ReactNode;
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

  const sub = [relDay(day, today), data && data.picks.length ? `${data.picks.length} community pick${data.picks.length === 1 ? '' : 's'} · ${data.n_models} models` : '']
    .filter(Boolean).join(' · ');

  return (
    <div className="lp-panel sp cp mp-scope">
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
          <HelpTip label="Community picks">
            <p>Models make their picks in the morning at the consensus line (the number most books are on).</p>
            <p>Only <b>community picks</b> are listed: sides with positive EV at the average chance over every model that
              priced the game (the ones that passed included), however many models took it. Open a pick to see how many models bet it, how many see +EV at the price,
              and how many lean that way at all.</p>
          </HelpTip>
        </div>
        {actions}
      </div>

      <h3 className="cp-section-h">Community Picks</h3>
      {error && <p className="lp-empty">Couldn't load picks ({error}).</p>}
      {!error && !data && <p className="lp-empty">Loading picks…</p>}
      {data && data.picks.length === 0 && (
        <div className="lp-empty cp-empty">
          <p>{day > data.today ? 'Picks are made the morning of the games.' : data.n_considered ? `No community picks on this day (models made picks on ${data.n_considered} sides, none +EV on average).` : 'No model picks on this day.'}</p>
          {(data.prev_date || data.next_date) && (
            <p className="cp-jump">
              {data.prev_date && <button className="sp-pill" onClick={() => onDay(data.prev_date!)}>← Picks on {formatDayShort(data.prev_date)}</button>}
              {data.next_date && <button className="sp-pill" onClick={() => onDay(data.next_date!)}>Picks on {formatDayShort(data.next_date)} →</button>}
            </p>
          )}
        </div>
      )}
      {data && data.picks.length > 0 && (
        <ul className="sp-list">
          {data.picks.map((p) => (
            <PickRow key={p.key} p={p} open={openKey === p.key}
              onToggle={() => setOpenKey(openKey === p.key ? null : p.key)} />
          ))}
        </ul>
      )}
      {children}
    </div>
  );
};

export default CommunityPicks;
