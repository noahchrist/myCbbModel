import { useEffect, useRef, useState } from 'react';
import type { DayState } from '../../lib/api';
import { getJSON } from '../../lib/api';
import type { ModelSummary, MyModels as MyModelsData } from '../../lib/models';
import { noPicks, pct, record, tone } from '../../lib/models';
import Lifter, { colorVars } from './Lifter';
import ModelDetail from './ModelDetail';

/** One model. Collapsed: character, name, season record and ROI, how many picks it made on `day` (and how
 *  they did). Open: that day's picks, season stats, bankroll and settings (ModelDetail) below. */
const ModelRow = ({ m, day, none, open, focus, onToggle, onDeleted }: {
  m: ModelSummary; day: string; none: string; open: boolean; focus: boolean; onToggle: () => void; onDeleted: () => void;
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
          <span>{d ? `${d.n} ${d.n === 1 ? 'pick' : 'picks'}` : none}{d && d.wins + d.losses > 0 && ` (${d.wins}-${d.losses})`}</span>
        </span>
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </div>
      {open && <ModelDetail id={m.id} day={day} none={none} onDeleted={onDeleted} />}
    </li>
  );
};

/** The signed-in user's models as collapsed rows that open in place (any number at once; the parent keeps which).
 *  `state`: whether the day has games (null while loading), for the text on a day without picks. `onLoaded` reports whether they can build another (the panel's Build button). */
const MyModels = ({ day, today, state, openIds, focusId, onToggle, onLoaded, onDeleted }: {
  day: string; today: string; state: DayState | null; openIds: number[]; focusId: number | null; onToggle: (id: number) => void;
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

  if (error) return <p className="lp-empty">Couldn't load your models. Try refreshing.</p>;
  if (!data) return <p className="lp-empty">Loading your models…</p>;
  if (data.models.length === 0) return <p className="lp-empty">You haven't built a model yet.</p>;

  return (
    <ul className="mm-list">
      {data.models.map(m => (
        <ModelRow key={m.id} m={m} day={day} none={state ? noPicks(state, day, today, m.last_run === today) : ''} open={openIds.includes(m.id)} focus={focusId === m.id}
          onToggle={() => onToggle(m.id)} onDeleted={() => onDeleted(m.id)} />
      ))}
    </ul>
  );
};

export default MyModels;
