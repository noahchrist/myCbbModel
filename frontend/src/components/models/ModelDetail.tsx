import { useEffect, useState } from 'react';
import { apiFetch, getJSON } from '../../lib/api';
import type { ModelDetail as Detail } from '../../lib/models';
import PickCard from './PickCard';
import StatTiles from './StatTiles';
import BankrollChart from './BankrollChart';
import Popup from './Popup';

/** The opened part of one of the user's models (MyModels): the day's picks (best EV first, tap to open), season
 *  stats, bankroll chart, and its settings with Delete, folded away. */
const ModelDetail = ({ id, day, onDeleted }: { id: number; day: string; onDeleted: () => void }) => {
  const [m, setM] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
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
  const n = picks.length;
  const del = async () => {
    const r = await apiFetch(`/models/${id}`, { method: 'DELETE' });
    if (r.ok) onDeleted();
  };

  return (
    <div className="mp-detail">
      <section>
        <h4 className="mp-h">Picks</h4>
        {n > 0
          ? <ul className="pk-list">{picks.map(p => (
              <PickCard key={p.id} p={p} open={openPick === p.id} onToggle={() => setOpenPick(openPick === p.id ? null : p.id)} />
            ))}</ul>
          : <p className="mp-dim mp-nopicks">{m.picks.length === 0 ? 'No picks yet. It makes its first ones the morning after it was built.' : day === m.today ? 'No picks today.' : 'No picks on this day.'}</p>}
      </section>

      <section>
        <h4 className="mp-h">Season</h4>
        <StatTiles s={m.stats} row />
      </section>

      <section>
        <h4 className="mp-h">Bankroll</h4>
        <BankrollChart series={m.bankroll} height={190} xCount={5} />
      </section>

      <section>
        <button className="mp-h mp-fold" onClick={() => setShowSettings(!showSettings)} aria-expanded={showSettings}>
          Model Settings
          <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
        </button>
        {showSettings && <>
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
        <dl className="mp-style">
          <div><dt>Base model</dt><dd>{m.base_label}</dd></div>
          <div><dt>Betting style</dt><dd>{m.risk_label}</dd></div>
        </dl>
        <div className="mp-build-row mp-delete-row">
          <button className="mp-btn-danger" onClick={() => setConfirm(true)}>Delete Model</button>
        </div>
        </>}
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
    </div>
  );
};

export default ModelDetail;
