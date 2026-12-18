import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabaseClient';
import ModelsPage from '../../pages/ModelsPage';
import CommunityPicks from './CommunityPicks';
import '../../styles/models.css';

/** The signed-in Supabase user (the landing page sits outside Layout, which owns the login modal). */
const useUser = () => {
  const [user, setUser] = useState<User | null>(null);
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setUser(session?.user ?? null));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null));
    return () => subscription.unsubscribe();
  }, []);
  return user;
};

/**
 * The landing's Models panel. Shows Community Picks for the day (shared with the Games panel's day);
 * the My Models button at the top right swaps in the user's own models, where they also build one.
 */
const ModelsPanel = ({ day, today, onDay }: { day: string; today: string; onDay: (d: string) => void }) => {
  const [view, setView] = useState<'community' | 'mine'>('community');
  const user = useUser();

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
      ) : (
        <div className="lp-empty">
          <p>Log in to see how your models are doing and to build a new one.</p>
          <p><Link to="/models/mine">Log in or sign up</Link></p>
        </div>
      )}
    </div>
  );
};

export default ModelsPanel;
