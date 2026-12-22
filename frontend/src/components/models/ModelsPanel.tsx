import { useState } from 'react';
import { useAuth } from '../../lib/auth';
import CommunityPicks from './CommunityPicks';
import MyModels from './MyModels';
import ModelDetail from './ModelDetail';
import ModelBuilder from './ModelBuilder';
import AllModels from './AllModels';
import Popup from './Popup';
import '../../styles/models.css';

type View = { name: 'community' } | { name: 'mine' } | { name: 'model'; id: number } | { name: 'build' };

/**
 * The landing's Models panel. By default Community Picks for the day (shared with the Games panel's
 * day) and, below them, Community Models (public cards with every model's record). My Models (top
 * right) swaps in the user's models, a model's page and the builder; a model's page always goes back to My Models.
 */
const ModelsPanel = ({ day, today, onDay }: { day: string; today: string; onDay: (d: string) => void }) => {
  const [view, setView] = useState<View>({ name: 'community' });
  const [listKey, setListKey] = useState(0);   // remount the list after a create / delete
  const [canCreate, setCanCreate] = useState<boolean | null>(null);   // from /models/mine (per-user model limit)
  const [limitNote, setLimitNote] = useState(false);
  const { user, loading, openAuth } = useAuth();

  const toMine = () => setView({ name: 'mine' });

  if (view.name === 'community') {
    return (
      <CommunityPicks day={day} today={today} onDay={onDay}
        actions={<button className="mp-switch mp-orange" onClick={toMine}>My Models</button>}>
        <h3 className="cp-section-h">Community Models</h3>
        <AllModels onOpen={(id) => setView({ name: 'model', id })} />
      </CommunityPicks>
    );
  }

  // A model's page goes back to My Models wherever it was opened from (Community Models only opens your own).
  const back = view.name === 'mine'
    ? <button className="sp-pill" onClick={() => setView({ name: 'community' })}>← Community Picks</button>
    : <button className="sp-pill" onClick={toMine}>← My Models</button>;

  return (
    <div className="lp-panel mp mp-scope">
      <div className="sp-toolbar mp-toolbar">
        {back}
        {view.name === 'build' && <h2 className="mp-title">Build a model</h2>}
        {user && view.name === 'mine' && (
          <button className="mp-switch mp-orange"
            onClick={() => (canCreate === false ? setLimitNote(true) : setView({ name: 'build' }))}>
            Build a Model
          </button>
        )}
      </div>
      {view.name === 'mine' && <h3 className="cp-section-h">My Models</h3>}
      {limitNote && (
        <Popup label="Model limit" onClose={() => setLimitNote(false)} dismissOnClick>
          <p className="mp-popup-msg">2 models max per user.</p>
        </Popup>
      )}
      {!user ? (loading ? null : (
        <div className="lp-empty mp-out">
          <p>Log in to see how your models are doing and to build a new one.</p>
          <p className="cp-jump">
            <button className="mp-switch" onClick={() => openAuth('login')}>Log in</button>
            <button className="sp-pill" onClick={() => openAuth('signup')}>Create account</button>
          </p>
        </div>
      )) : view.name === 'mine' ? (
        <MyModels key={listKey} onOpen={(id) => setView({ name: 'model', id })} onLoaded={setCanCreate} />
      ) : view.name === 'model' ? (
        <ModelDetail id={view.id} day={day} today={today} onDay={onDay} onDeleted={() => { setListKey(k => k + 1); toMine(); }} />
      ) : (
        <ModelBuilder onCancel={toMine}
          onCreated={(m) => { setListKey(k => k + 1); setView({ name: 'model', id: m.id }); }} />
      )}
    </div>
  );
};

export default ModelsPanel;
