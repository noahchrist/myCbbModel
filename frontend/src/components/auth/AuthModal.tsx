import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth';
import '../../styles/auth.css';

export type AuthMode = 'login' | 'signup' | 'change';

const TITLES: Record<AuthMode, string> = { login: 'Log in', signup: 'Create Account', change: 'Change Password' };
const MIN_PASSWORD = 8; // matches backend/app/auth.py

/**
 * Login / sign-up / change-password form, in the site's existing modal style (.modal in index.css).
 * `forced`: the user logged in with a temporary password and must pick a new one; the modal can't be
 * dismissed (logging out is the way out).
 */
const AuthModal = ({ mode, forced, onMode, onClose }: {
  mode: AuthMode; forced: boolean; onMode: (m: AuthMode) => void; onClose: () => void;
}) => {
  const { login, signup, changePassword, logout } = useAuth();
  const [f, setF] = useState({ username: '', password: '', current: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    if (forced) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [forced, onClose]);

  const set = (e: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [e.target.name]: e.target.value }); setError(null); };
  const needsConfirm = mode !== 'login';
  const mismatch = needsConfirm && f.confirm.length > 0 && f.confirm !== f.password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needsConfirm && f.password !== f.confirm) { setError("Passwords don't match"); return; }
    if (needsConfirm && f.password.length < MIN_PASSWORD) { setError(`Password must be at least ${MIN_PASSWORD} characters`); return; }
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(f.username.trim(), f.password);
      else if (mode === 'signup') await signup(f.username.trim(), f.password, f.confirm);
      else await changePassword(f.current, f.password, f.confirm);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={forced ? undefined : onClose}>
      <div className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={(e) => e.stopPropagation()}>
        {!forced && <button className="modal-close" onClick={onClose} aria-label="Close">×</button>}
        <h2 id="auth-title">{TITLES[mode]}</h2>
        {forced && <p className="auth-note">You logged in with a temporary password. Choose a new one to continue.</p>}
        <form onSubmit={submit} noValidate>
          {mode !== 'change' && (
            <div className="form-group">
              <label htmlFor="auth-username">Username</label>
              <input ref={first} id="auth-username" name="username" type="text" value={f.username} onChange={set}
                autoComplete="username" autoCapitalize="none" spellCheck={false} required />
            </div>
          )}
          {mode === 'change' && (
            <div className="form-group">
              <label htmlFor="auth-current">{forced ? 'Temporary password' : 'Current password'}</label>
              <input ref={first} id="auth-current" name="current" type="password" value={f.current} onChange={set}
                autoComplete="current-password" required />
            </div>
          )}
          <div className="form-group">
            <label htmlFor="auth-password">{mode === 'change' ? 'New password' : 'Password'}</label>
            <input id="auth-password" name="password" type="password" value={f.password} onChange={set}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />
            {needsConfirm && <small className="auth-hint">At least {MIN_PASSWORD} characters</small>}
          </div>
          {needsConfirm && (
            <div className="form-group">
              <label htmlFor="auth-confirm">Confirm password</label>
              <input id="auth-confirm" name="confirm" type="password" value={f.confirm} onChange={set}
                autoComplete="new-password" aria-invalid={mismatch} required />
              {mismatch && <small className="auth-hint bad">Passwords don't match</small>}
            </div>
          )}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary full-width" disabled={busy}>
            {busy ? 'Loading...' : TITLES[mode]}
          </button>
        </form>

        {mode === 'login' && (
          <>
            <p className="auth-toggle">
              Don't have an account?
              <button type="button" className="link-btn" onClick={() => onMode('signup')}>Create Account</button>
            </p>
            <p className="auth-note">Forgot your password? Ask the site admin to reset it.</p>
          </>
        )}
        {mode === 'signup' && (
          <p className="auth-toggle">
            Already have an account?
            <button type="button" className="link-btn" onClick={() => onMode('login')}>Log in</button>
          </p>
        )}
        {forced && (
          <p className="auth-toggle">
            <button type="button" className="link-btn" onClick={() => logout()}>Log out instead</button>
          </p>
        )}
      </div>
    </div>
  );
};

export default AuthModal;
