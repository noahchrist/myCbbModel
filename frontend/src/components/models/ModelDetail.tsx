import { useEffect, useState } from 'react';
import { apiFetch, getJSON } from '../../lib/api';
import { addDays, formatDayLong } from '../../lib/time';
import { DayPicker, relDay } from '../games/SlatePanel';
import type { ModelDetail as Detail } from '../../lib/models';
import PickCard from './PickCard';
import StatTiles from './StatTiles';
import Lifter, { colorVars } from './Lifter';
import BankrollChart from './BankrollChart';
import Popup from './Popup';

/** One of the user's models, in its colours. Top to bottom: name + day picker (the panel's shared day,
 *  so it moves with the Games / Community day), that day's picks (best EV first, tap to open), season
 *  stats, bankroll chart, settings, and its archetype / base / risk last. */
const ModelDetail = ({ id, day, today, onDay, onDeleted }: {
  id: number; day: string; today: string; onDay: (d: string) => void; onDeleted: () => void;
}) => {
  const [m, setM] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [openPick, setOpenPick] = useState<number | null>(null);

  useEffect(() => setOpenPick(null), [day]);

  useEffect(() => {
    const ctl = new AbortController();
    getJSON<Detail>(`/models/${id}`, ctl.signal)
      .then(setM)
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, [id]);

  if (error) return <p className="lp-empty">Couldn't load this model ({error}).</p>;
  if (!m) return <p className="lp-empty">Loading model…</p>;

  const picks = m.picks.filter(p => p.pick_day === day).sort((a, b) => b.ev - a.ev);
  const first = m.picks.length ? m.picks.reduce((a, p) => (p.pick_day < a ? p.pick_day : a), m.picks[0].pick_day) : null;
  const n = picks.length;
  const sub = relDay(day, today);
  const del = async () => {
    const r = await apiFetch(`/models/${id}`, { method: 'DELETE' });
    if (r.ok) onDeleted();
  };

  return (
    <div className="mp-detail mc-themed" style={colorVars(m.colors)}>
      <header className="mp-detail-head">
        <div className="mp-detail-title">
          <h3 className="mp-detail-name">{m.name}</h3>
          <Lifter colors={m.colors} size={48} offset={m.id * 337} />
        </div>
        <div className="sp-daynav mp-daynav">
          <button className="sp-icon" onClick={() => onDay(addDays(day, -1))} aria-label="Previous day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
          <DayPicker day={day} min={first} onPick={onDay}>
            <span className="sp-day-title">{formatDayLong(day)}</span>
            <span className="sp-day-sub">{sub || '\u00a0'}</span>
          </DayPicker>
          <button className="sp-icon" onClick={() => onDay(addDays(day, 1))} aria-label="Next day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
        </div>
      </header>

      <section>
        <h4 className="mp-h">Picks</h4>
        {n > 0
          ? <ul className="mp-pick-grid">{picks.map(p => (
              <PickCard key={p.id} p={p} open={openPick === p.id} onToggle={() => setOpenPick(openPick === p.id ? null : p.id)} />
            ))}</ul>
          : <p className="mp-dim mp-nopicks">{day > m.today
              ? 'Picks are made the morning of the games, around 6 AM Central.'
              : day === m.today
                ? 'No picks today. Picks are made each morning around 6 AM Central, only when the edge is worth a bet.'
                : first !== null && day < first ? 'This model has no picks before this day.' : 'No picks on this day.'}</p>}
      </section>

      <section>
        <h4 className="mp-h">Season</h4>
        <StatTiles s={m.stats} row />
      </section>

      <section>
        <h4 className="mp-h">Bankroll</h4>
        <BankrollChart series={m.bankroll} height={220} xCount={6} />
      </section>

      <section>
        <h4 className="mp-h">Settings</h4>
        <ul className="mp-settings">
          {m.weights.map(w => (
            <li key={w.cat}>
              <span>{w.label}</span>
              <span className="mp-slider-read" aria-label={`${m.settings.sliders[w.cat]} of 10`}>
                <span style={{ width: `${m.settings.sliders[w.cat] * 10}%` }} />
              </span>
              <span className="mp-dim">{m.settings.sliders[w.cat]}</span>
            </li>
          ))}
          <li><span>Market trust</span><span className="mp-slider-read"><span style={{ width: `${m.settings.trust * 10}%` }} /></span><span className="mp-dim">{m.settings.trust}</span></li>
        </ul>
        <div className="mp-build-row mp-delete-row">
          <button className="mp-btn-danger" onClick={() => setConfirm(true)}>Delete Model</button>
        </div>
        {confirm && (
          <Popup label={`Delete ${m.name}`} onClose={() => setConfirm(false)}>
            <p className="mp-popup-msg">Are you sure you want to delete {m.name}? This action cannot be undone.</p>
            <div className="mp-popup-actions">
              <button className="mp-btn-danger solid" onClick={del}>Delete</button>
              <button className="mp-btn-cancel" onClick={() => setConfirm(false)}>Cancel</button>
            </div>
          </Popup>
        )}
      </section>

      <span className="mp-badges mp-detail-style">
        <span className="mp-badge mp-arch">{m.archetype}</span><span className="mp-badge">{m.base_label}</span><span className="mp-badge">{m.risk_label}</span>
      </span>
    </div>
  );
};

export default ModelDetail;
