import { useEffect, useState } from 'react';
import { getJSON } from '../../lib/api';
import type { MyModels as MyModelsData, ModelSummary } from '../../lib/models';
import { pct, pts, record, tone, units } from '../../lib/models';
import Lifter, { colorVars } from './Lifter';

export const StatTiles = ({ s }: { s: ModelSummary['stats'] }) => (
  <dl className="mp-tiles">
    <div><dt>Record</dt><dd>{record(s)}</dd></div>
    <div><dt>Units</dt><dd className={tone(s.units)}>{units(s.units)}</dd></div>
    <div><dt>ROI</dt><dd className={tone(s.roi)}>{pct(s.roi)}</dd></div>
    <div><dt>CLV</dt><dd className={tone(s.clv_pts)}>{s.clv_pts === null ? '–' : `${pts(s.clv_pts, 2)} pts`}</dd></div>
    <div><dt>Beat the close</dt><dd>{pct(s.beat_close, 0)}</dd></div>
    <div><dt>Bankroll</dt><dd>{s.bankroll.toFixed(1)}u</dd></div>
  </dl>
);

/** The signed-in user's models as cards, plus the way into the builder. */
const MyModels = ({ onOpen, onBuild }: { onOpen: (id: number) => void; onBuild: () => void }) => {
  const [data, setData] = useState<MyModelsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    getJSON<MyModelsData>('/models/mine', ctl.signal)
      .then(setData)
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, []);

  if (error) return <p className="lp-empty">Couldn't load your models ({error}).</p>;
  if (!data) return <p className="lp-empty">Loading your models…</p>;

  return (
    <div className="mp-models">
      {data.models.length === 0 && (
        <div className="mp-empty">
          <p>You haven't built a model yet. Pick a base, set the sliders, and see how it would have done this season before you save it.</p>
        </div>
      )}
      <ul className="mp-cards">
        {data.models.map(m => (
          <li key={m.id}>
            <button className="mp-card-btn mc-themed" style={colorVars(m.colors)} onClick={() => onOpen(m.id)}>
              <Lifter colors={m.colors} offset={m.id * 337} className="am-lifter" />
              <span className="mp-card-head">
                <span className="mp-card-name">{m.name}</span>
                <span className="mp-badges"><span className="mp-badge mp-arch" title={`${m.base_label} · ${m.risk_label}`}>{m.archetype}</span></span>
              </span>
              <StatTiles s={m.stats} />
              {m.stats.pending > 0 && <span className="mp-dim">{m.stats.pending} pick{m.stats.pending === 1 ? '' : 's'} pending</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="mp-build-row">
        <button className="mp-switch" onClick={onBuild} disabled={!data.can_create}>Build a model</button>
        {!data.can_create && <span className="mp-dim">You can have {data.limit} models. Delete one to build another.</span>}
      </div>
    </div>
  );
};

export default MyModels;
