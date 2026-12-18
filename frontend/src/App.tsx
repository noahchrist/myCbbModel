import { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { User } from '@supabase/supabase-js';
import { supabase } from './lib/supabaseClient';
import Layout from './components/Layout';
import LandingPage from './pages/LandingPage';
import ModelsHub from './pages/ModelsHub';
import VerifiedPage from './pages/VerifiedPage';

/** The Games tab moved onto the landing page: /games[/:date]?game=&filter= -> /?date=&game=&filter=. */
const GamesRedirect = () => {
  const { date } = useParams();
  const [params] = useSearchParams();
  const p = new URLSearchParams(params);
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) p.set('date', date);
  const q = p.toString();
  return <Navigate to={q ? `/?${q}` : '/'} state={{ toGames: true }} replace />;
};

const App = () => {
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  return (
    <Routes>
      <Route path="/auth/verified" element={<VerifiedPage />} />
      {/* The landing page is full-screen, without the site header. */}
      <Route index element={<LandingPage />} />
      <Route path="games" element={<GamesRedirect />} />
      <Route path="games/:date" element={<GamesRedirect />} />
      <Route element={<Layout user={user} setUser={setUser} />}>
        <Route path="models" element={<Navigate to="/models/mine" replace />} />
        <Route path="models/:section" element={<ModelsHub user={user} setUser={setUser} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
};

export default App;
