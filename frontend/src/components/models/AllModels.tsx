import { useEffect, useState } from 'react';
import { getJSON } from '../../lib/api';
import { formatDayShort } from '../../lib/time';
import type { AllModels as AllModelsData, Stats } from '../../lib/models';
import { pct, pts, tone, units } from '../../lib/models';

const BET_TYPES: Record<string, string> = { both: 'Spreads + totals', spreads: 'Spreads', totals: 'Totals' };

const winPct = (s: Stats) => (s.wins + s.losses ? s.wins / (s.wins + s.losses) : null);

const CardStats = ({ s }: { s: Stats }) => (
  <dl className="mp-tiles am-tiles">
    <div><dt>Record</dt><dd>{s.wins}-{s.losses}{s.pushes ? `-${s.pushes}` : ''} <span className="am-sub">{pct(winPct(s))}</span></dd></div>
    <div><dt>Units won</dt><dd className={tone(s.units)}>{units(s.units, 2)}</dd></div>
    <div><dt>ROI</dt><dd className={tone(s.roi)}>{pct(s.roi)}</dd></div>
    <div><dt>Units bet</dt><dd>{s.staked.toFixed(1)}u</dd></div>
    <div><dt>CLV</dt><dd className={tone(s.clv_pts)}>{s.clv_pts === null ? '–' : `${pts(s.clv_pts, 2)} pts`}</dd></div>
    <div><dt>Beat close</dt><dd>{pct(s.beat_close, 0)}</dd></div>
  </dl>
);

/**
 * Every active model's season so far, as cards (best units first), with the all-model total first.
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
      <p className="mp-dim am-note">
        {data.models.length} models · picks since {formatDayShort(data.picks_from)} · units on a 100-unit bankroll
      </p>
      <ul className="am-grid">
        <li className="am-card am-total">
          <div className="am-head">
            <span className="am-name">All models</span>
            <span className="am-owner">every pick, every model</span>
          </div>
          <CardStats s={data.all} />
        </li>
        {data.models.map((m, i) => {
          const body = (
            <>
              <div className="am-head">
                <span className="am-rank">{i + 1}</span>
                <span className="am-name">{m.name}</span>
                <span className="am-owner">{m.owner}{m.mine && <span className="am-yours">yours</span>}</span>
              </div>
              <span className="mp-badges">
                <span className="mp-badge">{m.base_label}</span>
                <span className="mp-badge">{m.risk_label}</span>
                <span className="mp-badge">{BET_TYPES[m.bet_types]}</span>
              </span>
              <CardStats s={m.stats} />
            </>
          );
          return (
            <li key={m.id} className={`am-card ${m.mine ? 'am-mine' : ''}`}>
              {m.mine ? <button className="am-open" onClick={() => onOpen(m.id)}>{body}</button> : body}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default AllModels;
