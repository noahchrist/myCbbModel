import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth';

/** A plain person silhouette in a circle. */
const Avatar = () => (
  <svg className="lp-avatar" viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="16" className="lp-avatar-bg" />
    <circle cx="16" cy="12.5" r="5.5" className="lp-avatar-fg" />
    <path d="M5.5 27.5c1.6-5.2 5.6-8 10.5-8s8.9 2.8 10.5 8a15.9 15.9 0 0 1-21 0z" className="lp-avatar-fg" />
  </svg>
);

/** Landing top bar: an avatar. Logged out it opens log in; logged in, a small menu (username,
 *  change password, log out). */
const AccountButton = () => {
  const { user, loading, openAuth, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  if (loading) return <span className="lp-account" />;
  if (!user) return <button className="lp-account-btn" onClick={() => openAuth('login')} aria-label="Log in"><Avatar /></button>;

  return (
    <div className="lp-account" ref={ref}>
      <button className="lp-account-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Account: ${user.username}`}
        onClick={() => setOpen(!open)}>
        <Avatar />
      </button>
      {open && (
        <div className="lp-account-menu" role="menu">
          <span className="lp-account-name">{user.username}</span>
          <button role="menuitem" onClick={() => { setOpen(false); openAuth('change'); }}>Change password</button>
          <button role="menuitem" onClick={() => { setOpen(false); logout(); }}>Log out</button>
        </div>
      )}
    </div>
  );
};

export default AccountButton;
