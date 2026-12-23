import { useEffect, useRef, useState } from 'react';
import { getJSON } from '../../lib/api';
import type { ModelSummary, MyModels as MyModelsData } from '../../lib/models';
import { pct, record, tone } from '../../lib/models';
import Lifter, { colorVars } from './Lifter';
import ModelDetail from './ModelDetail';

/** One model. Collapsed: character, name, season record and ROI, how many picks it made on `day` (and how
 *  they did). Open: that day's picks, season stats, bankroll and settings (ModelDetail) below. */
const ModelRow = ({ m, day, open, focus, onToggle, onDeleted }: {
  m: ModelSummary; day: string; open: boolean; focus: boolean; onToggle: () => void; onDeleted: () => void;
}) => {
  const ref = useRef<HTMLLIElement>(null);
  // opened from elsewhere (its Community Models card, or just built): bring it into view
  useEffect(() => { if (focus) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [focus]);
  const d = m.by_day[day];
  return (
    <li ref={ref} className={`mm mc-themed ${open ? 'open' : ''}`} style={colorVars(m.colors)}>
      {/* a div, not a <button>: Safari mis-sizes grid / flex content inside buttons */}
      <div className="mm-main" role="button" tabIndex={0} aria-expanded={open} onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}>
        <Lifter colors={m.colors} size={44} offset={m.id * 337} />
        <span className="mm-name">{m.name}</span>
        <span className="mm-sum">
          <span>{record(m.stats)}</span>
          {m.stats.roi !== null && <span><b className={tone(m.stats.roi)}>{pct(m.stats.roi)}</b> ROI</span>}
          <span>{d ? `${d.n} ${d.n === 1 ? 'pick' : 'picks'}` : 'No picks'}{d && d.wins + d.losses > 0 && ` (${d.wins}-${d.losses})`}</span>
        </span>
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </div>
      {open && <ModelDetail id={m.id} day={day} onDeleted={onDeleted} />}
    </li>
  );
};

/** The signed-in user's models as collapsed rows that open in place (any number at once; the parent keeps which).
 *  `onLoaded` reports whether they can build another (the panel's Build button). */
const MyModels = ({ day, openIds, focusId, onToggle, onLoaded, onDeleted }: {
  day: string; openIds: number[]; focusId: number | null; onToggle: (id: number) => void;
  onLoaded: (canCreate: boolean) => void; onDeleted: (id: number) => void;
}) => {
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
  if (data.models.length === 0) return <p className="lp-empty">You haven't built a model yet.</p>;

  return (
    <ul className="mm-list">
      {data.models.map(m => (
        <ModelRow key={m.id} m={m} day={day} open={openIds.includes(m.id)} focus={focusId === m.id}
          onToggle={() => onToggle(m.id)} onDeleted={() => onDeleted(m.id)} />
      ))}
    </ul>
  );
};

export default MyModels;
