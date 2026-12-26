import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AUTH_EXPIRED, getJSON, sendJSON } from './api';
import AuthModal, { type AuthMode } from '../components/auth/AuthModal';
import Popup from '../components/models/Popup';

const NOTICE_MS = 2500; // the success notices close themselves

/**
 * Who is logged in, as the API says. The session is an HttpOnly cookie the API sets; this provider keeps
 * no token and nothing in localStorage. `user` is only ever set from /auth/me or from the login, signup
 * and change-password responses (the same shape), and is cleared on logout or on any 401.
 */
export interface AuthUser {
  id: string;
  username: string;
  role: 'user' | 'admin';
  must_change_password: boolean;
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean; // true until the first /auth/me answers
  login: (username: string, password: string) => Promise<void>;
  signup: (username: string, password: string, confirm: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (current: string, next: string, confirm: string) => Promise<void>;
  openAuth: (mode?: AuthMode) => void;
  isNew: boolean; // just created their account: the landing page shows the welcome pop-up
  welcomed: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

type UserResponse = { user: AuthUser | null };

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<AuthMode | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const userRef = useRef<AuthUser | null>(null);   // for the 401 listener
  useEffect(() => { userRef.current = user; }, [user]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    getJSON<UserResponse>('/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
    // a 401 without a user is a failed login or a request that was still out at logout
    const expired = () => {
      if (userRef.current) setNotice("You've been logged out. Log in to continue.");
      setUser(null);
    };
    window.addEventListener(AUTH_EXPIRED, expired);
    return () => window.removeEventListener(AUTH_EXPIRED, expired);
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const r = await sendJSON<UserResponse>('POST', '/auth/login', { username, password });
    setUser(r.user);
    setNotice(r.user ? `Welcome back, ${r.user.username}!` : null);
  }, []);
  const signup = useCallback(async (username: string, password: string, confirm: string) => {
    const r = await sendJSON<UserResponse>('POST', '/auth/signup', { username, password, confirm });
    setUser(r.user);
    setIsNew(true);
  }, []);
  const logout = useCallback(async () => {
    try {
      await sendJSON('POST', '/auth/logout');
      setNotice('Logged out successfully.');
    } finally { setUser(null); setModal(null); setIsNew(false); }
  }, []);
  const changePassword = useCallback(async (current: string, next: string, confirm: string) => {
    const r = await sendJSON<UserResponse>('POST', '/auth/change-password', { current, new: next, confirm });
    setUser(r.user);
    setNotice('Password changed successfully.');
  }, []);
  const welcomed = useCallback(() => setIsNew(false), []);
  const openAuth = useCallback((mode: AuthMode = 'login') => setModal(mode), []);

  // A temporary password (set by the admin) must be replaced before anything else.
  const forced = !!user?.must_change_password;
  const shown: AuthMode | null = forced ? 'change' : modal;

  const value = useMemo(
    () => ({ user, loading, login, signup, logout, changePassword, openAuth, isNew, welcomed }),
    [user, loading, login, signup, logout, changePassword, openAuth, isNew, welcomed],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {shown && <AuthModal key={shown} mode={shown} forced={forced} onMode={setModal} onClose={() => setModal(null)} />}
      {notice && !shown && (
        <Popup label={notice} onClose={() => setNotice(null)} dismissOnClick>
          <p className="mp-popup-msg" role="status">{notice}</p>
        </Popup>
      )}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthState => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
};
