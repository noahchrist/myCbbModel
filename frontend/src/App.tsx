import { Routes, Route, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import LandingPage from './pages/LandingPage';

/** The Games tab moved onto the landing page: /games[/:date]?game=&filter= -> /?date=&game=&filter=. */
const GamesRedirect = () => {
  const { date } = useParams();
  const [params] = useSearchParams();
  const p = new URLSearchParams(params);
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) p.set('date', date);
  const q = p.toString();
  return <Navigate to={q ? `/?${q}` : '/'} state={{ toGames: true }} replace />;
};

const App = () => (
  <AuthProvider>
    <Routes>
      {/* One page. Old /games and /models links land on their card; anything else goes to the top. */}
      <Route index element={<LandingPage />} />
      <Route path="games" element={<GamesRedirect />} />
      <Route path="games/:date" element={<GamesRedirect />} />
      <Route path="models/*" element={<Navigate to="/" state={{ toModels: true }} replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </AuthProvider>
);

export default App;
