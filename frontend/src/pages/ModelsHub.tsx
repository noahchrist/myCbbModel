import { User } from '@supabase/supabase-js';
import { useLocation, useNavigate, useParams, Navigate } from 'react-router-dom';
import ModelsPage from './ModelsPage';
import CommunityPage from './CommunityPage';
import AccountPage from './AccountPage';

interface Props {
  user: User | null;
  setUser: (u: User | null) => void;
}

const SECTIONS = [
  { key: 'mine', label: 'My Models' },
  { key: 'community', label: 'Community Picks' },
  { key: 'account', label: 'Account', authOnly: true },
];

/** The Models tab: the user's models (and creating one), community picks, account. */
const ModelsHub = ({ user, setUser }: Props) => {
  const { section = 'mine' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  if (!SECTIONS.some(s => s.key === section)) return <Navigate to="/models/mine" replace />;

  return (
    <div className="page">
      <div className="subnav" role="tablist">
        {SECTIONS.filter(s => !s.authOnly || user).map(s => (
          <button
            key={s.key}
            role="tab"
            aria-selected={section === s.key}
            className={`subnav-btn ${section === s.key ? 'active' : ''}`}
            // Navigating again to the same section resets it (back to the model list).
            onClick={() => navigate(`/models/${s.key}`, { state: { reset: Date.now() } })}
          >
            {s.label}
          </button>
        ))}
      </div>
      {section === 'mine' && <ModelsPage key={location.state?.reset ?? 'mine'} user={user} />}
      {section === 'community' && <CommunityPage />}
      {section === 'account' && (user
        ? <AccountPage user={user} onLogout={() => { setUser(null); navigate('/'); }} />
        : <Navigate to="/models/mine" replace />)}
    </div>
  );
};

export default ModelsHub;
