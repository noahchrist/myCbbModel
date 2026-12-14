import { useState, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { User } from '@supabase/supabase-js';
import { supabase } from './lib/supabaseClient';
import Layout from './components/Layout';
import LandingPage from './pages/LandingPage';
import GamesPage from './pages/GamesPage';
import ModelsHub from './pages/ModelsHub';
import VerifiedPage from './pages/VerifiedPage';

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
      <Route element={<Layout user={user} setUser={setUser} />}>
        <Route index element={<LandingPage />} />
        <Route path="games" element={<GamesPage />} />
        <Route path="games/:date" element={<GamesPage />} />
        <Route path="models" element={<Navigate to="/models/mine" replace />} />
        <Route path="models/:section" element={<ModelsHub user={user} setUser={setUser} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
};

export default App;
