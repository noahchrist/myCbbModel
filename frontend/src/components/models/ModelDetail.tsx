import { Fragment, useEffect, useState } from 'react';
import { apiFetch, getJSON, fmtPrice } from '../../lib/api';
import { formatDayShort } from '../../lib/time';
import type { ModelDetail as Detail } from '../../lib/models';
import { pct, pts, record, signedPct, tone, units } from '../../lib/models';
import PickCard, { ResultTag } from './PickCard';
import { StatTiles } from './MyModels';

const PAGE = 25;

/** One of the user's models: stats, today's picks with their reasons, history, settings. */
const ModelDetail = ({ id, onDeleted }: { id: number; onDeleted: () => void }) => {
  const [m, setM] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    getJSON<Detail>(`/models/${id}`, ctl.signal)
      .then(setM)
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, [id]);

  if (error) return <p className="lp-empty">Couldn't load this model ({error}).</p>;
  if (!m) return <p className="lp-empty">Loading model…</p>;

  const today = m.picks.filter(p => p.pick_day === m.today);
  const history = m.picks.filter(p => p.pick_day !== m.today);
  const del = async () => {
    const r = await apiFetch(`/models/${id}`, { method: 'DELETE' });
    if (r.ok) onDeleted();
  };

  return (
    <div className="mp-detail">
      <header className="mp-detail-head">
        <h3 className="mp-detail-name">{m.name}</h3>
        <span className="mp-badges">
          <span className="mp-badge">{m.base_label}</span><span className="mp-badge">{m.risk_label}</span>
          <span className="mp-badge">{m.settings.bet_types === 'both' ? 'Spreads + totals' : m.settings.bet_types === 'spreads' ? 'Spreads' : 'Totals'}</span>
        </span>
      </header>
      <StatTiles s={m.stats} />
      <p className="mp-dim mp-note">
        Spreads {record(m.by_type.spread)} ({units(m.by_type.spread.units)}) · Totals {record(m.by_type.total)} ({units(m.by_type.total.units)}).
        Stakes are a share of a fixed 100-unit bankroll. Picks before the model was built are what it would have picked that morning.
      </p>

      <section>
        <h4 className="mp-h">Today's picks</h4>
        {today.length === 0
          ? <p className="mp-dim">No picks today. Picks are made each morning around 6 AM Central, at the line most books are on, and only when the edge is worth a bet.</p>
          : <div className="mp-pick-grid">{today.map(p => <PickCard key={p.id} p={p} />)}</div>}
      </section>

      <section>
        <h4 className="mp-h">History</h4>
        {history.length === 0 ? <p className="mp-dim">No picks yet.</p> : (
          <div className="mp-table-wrap">
            <table className="mp-table">
              <thead>
                <tr><th>Day</th><th>Pick</th><th>Close</th><th>CLV</th><th>EV</th><th>Stake</th><th>Result</th><th>Units</th></tr>
              </thead>
              <tbody>
                {history.slice(0, shown).map(p => (
                  <Fragment key={p.id}>
                    <tr className={open === p.id ? 'open' : ''} onClick={() => setOpen(open === p.id ? null : p.id)}
                      tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(open === p.id ? null : p.id); }}>
                      <td>{formatDayShort(p.pick_day)}</td>
                      <td className="mp-td-pick">{p.pick} <span className="mp-dim">{fmtPrice(p.price)}</span></td>
                      <td>{p.close_line === null ? '–' : p.bet_type === 'total' ? p.close_line : pts(p.close_line)}</td>
                      <td className={tone(p.clv_pts)}>{pts(p.clv_pts)}</td>
                      <td>{signedPct(p.ev)}</td>
                      <td>{p.stake.toFixed(2)}u</td>
                      <td><ResultTag result={p.result} /></td>
                      <td className={tone(p.units)}>{units(p.units, 2)}</td>
                    </tr>
                    {open === p.id && <tr className="mp-tr-card"><td colSpan={8}><PickCard p={p} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {history.length > shown && <button className="sp-pill" onClick={() => setShown(shown + PAGE)}>Show more</button>}
          </div>
        )}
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
        <p className="mp-dim mp-note">Home court is worth {m.home_court} pts in this model. Win rate needed at −110: {pct(110 / 210)}.</p>
        <div className="mp-build-row">
          {!confirm
            ? <button className="sp-pill" onClick={() => setConfirm(true)}>Delete model</button>
            : <><span>Delete {m.name}? Its picks stay in Community Picks history.</span>
                <button className="sp-pill mp-danger" onClick={del}>Delete</button>
                <button className="sp-pill" onClick={() => setConfirm(false)}>Keep</button></>}
        </div>
      </section>
    </div>
  );
};

export default ModelDetail;
