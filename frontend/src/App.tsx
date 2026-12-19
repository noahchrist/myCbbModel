import { Routes, Route, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import Layout from './components/Layout';
import LandingPage from './pages/LandingPage';
import AccountPage from './pages/AccountPage';

/** The Games tab moved onto the landing page: /games[/:date]?game=&filter= -> /?date=&game=&filter=. */
const GamesRedirect = () => {
  const { date } = useParams();
  const [params] = useSearchParams();
  const p = new URLSearchParams(params);
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) p.set('date', date);
  const q = p.toString();
  return <Navigate to={q ? `/?${q}` : '/'} state={{ toGames: true }} replace />;
};

/** The Models tab lives on the landing page now; only the account page stays at /models/account. */
const ToModels = () => <Navigate to="/" state={{ toModels: true }} replace />;

const Account = () => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  if (loading) return null;
  return user ? <AccountPage onLogout={() => navigate('/')} /> : <ToModels />;
};

const App = () => (
  <AuthProvider>
    <Routes>
      {/* The landing page is full-screen, without the site header. */}
      <Route index element={<LandingPage />} />
      <Route path="games" element={<GamesRedirect />} />
      <Route path="games/:date" element={<GamesRedirect />} />
      {/* old email-confirmation link target (accounts no longer use email) */}
      <Route path="auth/verified" element={<Navigate to="/" replace />} />
      <Route element={<Layout />}>
        <Route path="models" element={<ToModels />} />
        <Route path="models/account" element={<Account />} />
        <Route path="models/:section" element={<ToModels />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  </AuthProvider>
);

export default App;
