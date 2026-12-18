import { useState } from 'react';
import { useAuth } from '../../lib/auth';
import ModelsPage from '../../pages/ModelsPage';
import CommunityPicks from './CommunityPicks';
import '../../styles/models.css';

/**
 * The landing's Models panel. Shows Community Picks for the day (shared with the Games panel's day);
 * the My Models button at the top right swaps in the user's own models, where they also build one.
 */
const ModelsPanel = ({ day, today, onDay }: { day: string; today: string; onDay: (d: string) => void }) => {
  const [view, setView] = useState<'community' | 'mine'>('community');
  const { user, loading, openAuth } = useAuth();

  if (view === 'community') {
    return (
      <CommunityPicks day={day} today={today} onDay={onDay}
        actions={<button className="mp-switch" onClick={() => setView('mine')}>My Models</button>} />
    );
  }

  return (
    <div className="lp-panel mp">
      <div className="sp-toolbar">
        <button className="sp-pill" onClick={() => setView('community')}>← Community Picks</button>
        <h2 className="mp-title">My Models</h2>
      </div>
      {user ? (
        <div className="mp-card"><ModelsPage user={user} /></div>
      ) : loading ? null : (
        <div className="lp-empty mp-out">
          <p>Log in to see how your models are doing and to build a new one.</p>
          <p className="cp-jump">
            <button className="mp-switch" onClick={() => openAuth('login')}>Log in</button>
            <button className="sp-pill" onClick={() => openAuth('signup')}>Create account</button>
          </p>
        </div>
      )}
    </div>
  );
};

export default ModelsPanel;
