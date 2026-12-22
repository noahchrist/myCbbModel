import { useEffect, useState } from 'react';
import { getJSON } from '../../lib/api';
import type { MyModels as MyModelsData } from '../../lib/models';
import StatTiles from './StatTiles';
import Lifter, { colorVars } from './Lifter';
import BankrollChart from './BankrollChart';

/** The signed-in user's models as cards. `onLoaded` reports whether they can build another (the panel's Build button). */
const MyModels = ({ onOpen, onLoaded }: { onOpen: (id: number) => void; onLoaded: (canCreate: boolean) => void }) => {
  const [data, setData] = useState<MyModelsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    getJSON<MyModelsData>('/models/mine', ctl.signal)
      .then((d) => { setData(d); onLoaded(d.can_create); })
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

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
            <div className="mp-card-btn mc-themed mm-card" style={colorVars(m.colors)} role="button" tabIndex={0}
              aria-label={`Open ${m.name}`} onClick={() => onOpen(m.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(m.id); } }}>
              <div className="mm-left">
                <div className="mm-head">
                  <span className="mp-card-head">
                    <span className="mp-card-name">{m.name}</span>
                    <span className="mp-badges"><span className="mp-badge mp-arch" title={`${m.base_label} · ${m.risk_label}`}>{m.archetype}</span></span>
                  </span>
                  <Lifter colors={m.colors} offset={m.id * 337} />
                </div>
                <StatTiles s={m.stats} brief />
              </div>
              <BankrollChart series={m.bankroll} height={150} xCount={4} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default MyModels;
