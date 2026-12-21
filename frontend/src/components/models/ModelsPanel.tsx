import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import CommunityPicks from './CommunityPicks';
import MyModels from './MyModels';
import ModelDetail from './ModelDetail';
import ModelBuilder from './ModelBuilder';
import AllModels from './AllModels';
import '../../styles/models.css';

type View = { name: 'community' } | { name: 'all' } | { name: 'mine' } | { name: 'model'; id: number; from: 'mine' | 'all' } | { name: 'build' };

/**
 * The landing's Models panel. Community Picks for the day (shared with the Games panel's day) by
 * default; All Models (public cards with every model's record) and My Models (top right) swap in
 * the model cards, the user's models, a model's picks, and the builder.
 */
const ModelsPanel = ({ day, today, onDay }: { day: string; today: string; onDay: (d: string) => void }) => {
  const [view, setView] = useState<View>({ name: 'community' });
  const [listKey, setListKey] = useState(0);   // remount the list after a create / delete
  const { user, loading, openAuth } = useAuth();

  if (view.name === 'community') {
    return (
      <CommunityPicks day={day} today={today} onDay={onDay}
        actions={<span className="mp-actions">
          <button className="sp-pill" onClick={() => setView({ name: 'all' })}>All Models</button>
          <button className="mp-switch" onClick={() => setView({ name: 'mine' })}>My Models</button>
        </span>} />
    );
  }

  if (view.name === 'all') {
    return (
      <div className="lp-panel mp mp-scope">
        <div className="sp-toolbar">
          <button className="sp-pill" onClick={() => setView({ name: 'community' })}>← Community Picks</button>
          <h2 className="mp-title">All Models</h2>
          <button className="mp-switch" onClick={() => setView({ name: 'mine' })}>My Models</button>
        </div>
        <AllModels onOpen={(id) => setView({ name: 'model', id, from: 'all' })} />
      </div>
    );
  }

  const title = view.name === 'build' ? 'Build a model' : 'My Models';
  const back = view.name === 'mine'
    ? <button className="sp-pill" onClick={() => setView({ name: 'community' })}>← Community Picks</button>
    : view.name === 'model' && view.from === 'all'
      ? <button className="sp-pill" onClick={() => setView({ name: 'all' })}>← All Models</button>
      : <button className="sp-pill" onClick={() => setView({ name: 'mine' })}>← My Models</button>;

  return (
    <div className="lp-panel mp mp-scope">
      <div className="sp-toolbar">
        {back}
        <h2 className="mp-title">{title}</h2>
        {user && view.name === 'mine' && <Link className="sp-pill mp-account" to="/models/account">Account</Link>}
      </div>
      {!user ? (loading ? null : (
        <div className="lp-empty mp-out">
          <p>Log in to see how your models are doing and to build a new one.</p>
          <p className="cp-jump">
            <button className="mp-switch" onClick={() => openAuth('login')}>Log in</button>
            <button className="sp-pill" onClick={() => openAuth('signup')}>Create account</button>
          </p>
        </div>
      )) : view.name === 'mine' ? (
        <MyModels key={listKey} onOpen={(id) => setView({ name: 'model', id, from: 'mine' })} onBuild={() => setView({ name: 'build' })} />
      ) : view.name === 'model' ? (
        <ModelDetail id={view.id} onDeleted={() => { setListKey(k => k + 1); setView({ name: 'mine' }); }} />
      ) : (
        <ModelBuilder onCancel={() => setView({ name: 'mine' })}
          onCreated={(m) => { setListKey(k => k + 1); setView({ name: 'model', id: m.id, from: 'mine' }); }} />
      )}
    </div>
  );
};

export default ModelsPanel;
