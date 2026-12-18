import { useAuth } from '../lib/auth';

const AccountPage = ({ onLogout }: { onLogout: () => void }) => {
  const { user, logout, openAuth } = useAuth();

  const handleLogout = async () => {
    await logout();
    onLogout();
  };

  return (
    <div className="page">
      <div className="page-header">
        <h2>Account</h2>
      </div>

      <div className="page-content">
        <div className="account-info">
          <h2>Welcome, {user?.username}</h2>
          <p>Profile settings and preferences coming soon...</p>
        </div>

        <div style={{ marginTop: '2rem', paddingTop: '2rem', borderTop: '1px solid #333', display: 'flex', gap: '1rem', justifyContent: 'center' }}>
          <button onClick={() => openAuth('change')} className="btn btn-outline">
            Change password
          </button>
          <button
            onClick={handleLogout}
            className="btn btn-outline"
            style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
          >
            Logout
          </button>
        </div>
      </div>
    </div>
  );
};

export default AccountPage;
