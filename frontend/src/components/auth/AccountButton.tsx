import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth';

/** Landing top bar: "Log in", or the username with a small menu (change password, log out). */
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
  if (!user) return <button className="lp-account-btn" onClick={() => openAuth('login')}>Log in</button>;

  return (
    <div className="lp-account" ref={ref}>
      <button className="lp-account-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {user.username}
      </button>
      {open && (
        <div className="lp-account-menu" role="menu">
          <button role="menuitem" onClick={() => { setOpen(false); openAuth('change'); }}>Change password</button>
          <button role="menuitem" onClick={() => { setOpen(false); logout(); }}>Log out</button>
        </div>
      )}
    </div>
  );
};

export default AccountButton;
