import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { addDays } from '../../lib/time';
import { DayPicker } from '../games/SlatePanel';
import CommunityPicks from './CommunityPicks';
import MyModels from './MyModels';
import ModelBuilder from './ModelBuilder';
import AllModels from './AllModels';
import BuildPopup from './BuildPopup';
import Popup from './Popup';
import type { DayState } from '../../lib/api';
import type { ModelSummary } from '../../lib/models';
import '../../styles/models.css';

/**
 * The landing's Models panel, one page: a date picker (the site's shared day; it stays under the top bar while
 * scrolling) that drives every pick below it, My Models (rows that open in place), Community Picks and
 * Community Models. Only the builder replaces the page.
 */
const ModelsPanel = ({ day, today, onDay, building, setBuilding }: {
  day: string; today: string; onDay: (d: string) => void; 
  building: boolean; setBuilding: (b: boolean) => void; // held by the page: Back closes the builder
}) => {
  const [openIds, setOpenIds] = useState<number[]>([]);
  const [focusId, setFocusId] = useState<number | null>(null);   // the model to scroll to (opened from elsewhere)
  const [listKey, setListKey] = useState(0);   // reload the lists after a create / delete
  const [canCreate, setCanCreate] = useState<boolean | null>(null);   // from /models/mine (per-user model limit)
  const [limitNote, setLimitNote] = useState(false);
  const [built, setBuilt] = useState<ModelSummary | null>(null);   // the model just built, for its pop-up
  const [firstDate, setFirstDate] = useState<string | null>(null);
  const [dayInfo, setDayInfo] = useState<{ day: string; state: DayState } | null>(null);   // from Community Picks
  const { user, loading, openAuth } = useAuth();

  // logged out, or someone else logged in
  useEffect(() => { setBuilding(false); setBuilt(null); setOpenIds([]); setFocusId(null); setCanCreate(null); }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: number) => {
    setFocusId(null);
    setOpenIds(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]));
  };
  const openModel = (id: number) => {
    setOpenIds(ids => (ids.includes(id) ? ids : [...ids, id]));
    setFocusId(null);
    requestAnimationFrame(() => setFocusId(id));   // again even if it was the last one focused
  };

  // over the builder while it "trains", then over the page with the new model open; one element in both, so it isn't restarted
  const popup = built && (
    <BuildPopup key={built.id} model={built} onClose={() => setBuilt(null)}
      onTrained={() => { setListKey(k => k + 1); setBuilding(false); openModel(built.id); }} />
  );

  if (building && user) {
    return (
      <>
      <div className="lp-panel mp mp-scope">
        <div className="sp-toolbar mp-toolbar">
          <button className="sp-pill" onClick={() => setBuilding(false)}>← Models</button>
        </div>
        <ModelBuilder onCreated={setBuilt} onCancel={() => setBuilding(false)} />
      </div>
      {popup}
      </>
    );
  }

  return (
    <>
    <div className="lp-panel sp cp mp-scope">
      <div className="mp-daybar">
        <div className="sp-daynav">
          <button className="sp-icon" onClick={() => onDay(addDays(day, -1))} aria-label="Previous day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
          <DayPicker day={day} today={today} min={firstDate} onPick={onDay} />
          <button className="sp-icon" onClick={() => onDay(addDays(day, 1))} aria-label="Next day">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
        </div>
      </div>

      <section>
        <div className="cp-head-row">
          <h3 className="cp-section-h">My Models</h3>
          {user && (
            <button className="mp-switch mp-orange" onClick={() => (canCreate === false ? setLimitNote(true) : setBuilding(true))}>
              Build a Model
            </button>
          )}
        </div>
        {user ? (
          <MyModels key={`${user.id}-${listKey}`} day={day} today={today} state={dayInfo?.day === day ? dayInfo.state : null} openIds={openIds} focusId={focusId} onToggle={toggle} onLoaded={setCanCreate}
            onDeleted={(id) => { setOpenIds(ids => ids.filter(x => x !== id)); setListKey(k => k + 1); }} />
        ) : !loading && (
          <div className="mp-out">
            <p>Log in to see your models or build one.</p>
            <button className="mp-switch mp-orange" onClick={() => openAuth('login')}>Log in</button>
            <button className="sp-pill mp-out-create" onClick={() => openAuth('signup')}>Create account</button>
          </div>
        )}
        {limitNote && (
          <Popup label="Model limit" onClose={() => setLimitNote(false)} dismissOnClick>
            <p className="mp-popup-msg">2 models max per user.</p>
          </Popup>
        )}
      </section>

      <CommunityPicks day={day} onLoaded={(d) => { if (d) setFirstDate(d.first_date); setDayInfo({ day, state: d?.state ?? 'unknown' }); }} />

      <section>
        <h3 className="cp-section-h">Community Models</h3>
        <AllModels key={listKey} onOpen={openModel} />
      </section>
    </div>
    {popup}
    </>
  );
};

export default ModelsPanel;
