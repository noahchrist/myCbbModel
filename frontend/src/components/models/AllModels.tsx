import { useEffect, useState } from 'react';
import { getJSON } from '../../lib/api';
import type { AllModels as AllModelsData } from '../../lib/models';
import StatTiles from './StatTiles';
import Lifter, { colorVars } from './Lifter';

/**
 * Every active model's season so far, as cards (best ROI first), with the all-model total first.
 * Public: names, owners and records only. A signed-in user's own cards open their model page.
 */
const AllModels = ({ onOpen }: { onOpen: (id: number) => void }) => {
  const [data, setData] = useState<AllModelsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    getJSON<AllModelsData>('/models/all', ctl.signal)
      .then(setData)
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, []);

  if (error) return <p className="lp-empty">Couldn't load the models ({error}).</p>;
  if (!data) return <p className="lp-empty">Loading models…</p>;

  return (
    <div className="am">
      <ul className="am-grid">
        <li className="am-card am-total">
          <div className="am-head">
            <span className="am-name">All models</span>
            <span className="am-owner">every pick, every model</span>
          </div>
          <StatTiles s={data.all} />
        </li>
        {data.models.map((m) => {
          const body = (
            <>
              <Lifter colors={m.colors} offset={m.id * 337} className="am-lifter" />
              <div className="am-head">
                <span className="am-name">{m.name}</span>
                <span className="am-owner">{m.owner}{m.mine && <span className="am-yours">yours</span>}</span>
              </div>
              <span className="mp-badges">
                <span className="mp-badge mp-arch" title={`${m.base_label} · ${m.risk_label}`}>{m.archetype}</span>
              </span>
              <StatTiles s={m.stats} />
            </>
          );
          return (
            <li key={m.id} className={`am-card mc-themed ${m.mine ? 'am-mine' : ''}`} style={colorVars(m.colors)}>
              {m.mine ? <button className="am-open" onClick={() => onOpen(m.id)}>{body}</button> : body}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default AllModels;
