import { useEffect, useState } from 'react';
import { getJSON, fmtPrice } from '../../lib/api';
import { addDays, formatDayLong, formatDayShort, formatTime } from '../../lib/time';
import { DayPicker, relDay } from '../games/SlatePanel';
import HelpTip from '../games/HelpTip';
import type { CommunityDay, CommunityPick } from '../../lib/models';
import { pct, pts, signedPct, tone } from '../../lib/models';
import { CategoryBars, ResultTag } from './PickCard';

const shortName = (team: string) => team.split(' ').slice(0, -1).join(' ') || team;

const PickRow = ({ p, nModels, open, onToggle }: { p: CommunityPick; nModels: number; open: boolean; onToggle: () => void }) => {
  const share = nModels ? p.n_models / nModels : 0;
  const scored = p.home_score !== null && p.away_score !== null;
  const home = shortName(p.home_team), away = shortName(p.away_team);
  return (
    <li className={`sp-row cp-row ${open ? 'open' : ''}`}>
      <button className="sp-main cp-main" onClick={onToggle} aria-expanded={open}>
        <span className="cp-pick">
          {p.community_pick && <span className="cp-badge">Community pick</span>}
          <span className="cp-pick-name">{p.pick} <span className="mp-dim">{fmtPrice(p.price)}</span></span>
          <span className="cp-game">
            {p.away_team}{scored ? ` ${p.away_score}` : ''} <span className="sp-at">@</span> {p.home_team}{scored ? ` ${p.home_score}` : ''}
            {!scored && <> · {formatTime(p.commence_time)}</>}
          </span>
        </span>
        <span className="cp-models">
          <span className="cp-count"><b>{p.n_models}</b> of {nModels}</span>
          <span className="cp-bar" aria-hidden><span style={{ width: `${Math.round(share * 100)}%` }} /></span>
          {p.opposed > 0 && <span className="cp-against">{p.opposed} on the other side</span>}
        </span>
        <span className="cp-num cp-probs"><span className="cp-mlabel">line → models </span>{pct(p.market_prob, 0)} → {pct(p.consensus_prob, 0)}</span>
        <span className={`cp-num cp-ev ${tone(p.consensus_ev)}`}><span className="cp-mlabel">EV </span>{signedPct(p.consensus_ev)}</span>
        <span className="cp-num cp-stake"><span className="cp-mlabel">avg stake </span>{p.avg_stake.toFixed(1)}u</span>
        <span className="cp-res">
          <ResultTag result={p.result} />
          {p.clv_pts !== null && <span className={`cp-clv ${tone(p.clv_pts)}`}>CLV {pts(p.clv_pts)}</span>}
        </span>
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </button>
      {open && (
        <div className="cp-detail">
          <div className="cp-detail-grid">
            <div>
              <p className="cp-detail-head">What stood out (average over the {p.n_models === 1 ? 'model' : `${p.n_models} models`})</p>
              <CategoryBars home={home} away={away}
                items={p.categories.map(c => ({ ...c, pts: c.avg_pts, note: c.n < p.n_models ? `(${c.n} of ${p.n_models})` : undefined }))} />
            </div>
            <div>
              <p className="cp-detail-head">Each model that took it ({p.n_priced} priced the game)</p>
              <ul className="cp-spread">
                {p.spread_of_models.map((m, i) => (
                  <li key={i}>
                    <span>{pct(m.prob)}</span>
                    <span className={tone(m.ev)}>{signedPct(m.ev)} EV</span>
                    <span>{m.stake.toFixed(2)}u</span>
                  </li>
                ))}
              </ul>
              <p className="cp-detail-note">
                Avg edge {pts(p.avg_edge)} pts vs the morning line
                {p.close_line !== null && <> · closed {p.bet_type === 'total' ? p.close_line : pts(p.close_line)}</>}
              </p>
            </div>
          </div>
        </div>
      )}
    </li>
  );
};

/**
 * Community Picks: every model's picks for one day, grouped by game and side, community picks first.
 * No model names (picks are private to their owners). `actions` sits at the right of the toolbar.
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
          {day !== today && <button className="sp-pill" onClick={() => onDay(today)}>Today</button>}
          <HelpTip label="Community picks">
            <p>Every model's picks for the day, made in the morning at the consensus line (the number most books are on).</p>
            <p><b>Line → models</b>: the chance the line implies (margin removed), then the average chance over every model
              that priced the game, including the ones that passed. <b>EV</b>: expected return per unit at that average chance and the line's price.</p>
            <p>A <b>community pick</b> has positive average EV, however many models took it. <b>Models</b>: how many picked this side.
              <b> CLV</b>: points the line moved toward the pick by tip-off.</p>
          </HelpTip>
        </div>
        {actions}
      </div>

      {error && <p className="lp-empty">Couldn't load picks ({error}).</p>}
      {!error && !data && <p className="lp-empty">Loading picks…</p>}
      {data && data.picks.length === 0 && (
        <div className="lp-empty cp-empty">
          <p>{day > data.today ? 'Picks are made the morning of the games.' : 'No model picks on this day.'}</p>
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
            <span>Pick</span><span>Models</span><span>Line → models</span><span>EV</span><span>Avg stake</span><span>Result</span><span />
          </div>
          <ul className="sp-list">
            {data.picks.map((p) => (
              <PickRow key={p.key} p={p} nModels={data.n_models} open={openKey === p.key}
                onToggle={() => setOpenKey(openKey === p.key ? null : p.key)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export default CommunityPicks;
