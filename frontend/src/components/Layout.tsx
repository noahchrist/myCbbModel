import { useState, useEffect } from 'react';
import { NavLink, Link, Outlet, useNavigate } from 'react-router-dom';
import { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';

import { API_URL } from '../lib/api';

interface LayoutProps {
  user: User | null;
  setUser: (user: User | null) => void;
}

const Layout = ({ user, setUser }: LayoutProps) => {
  const navigate = useNavigate();
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const [loginForm, setLoginForm] = useState({ email: '', password: '', displayName: '' });
  const [authLoading, setAuthLoading] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const showToast = (message: string, type: 'info' | 'success' | 'error' = 'info') => {
    toast[type](message, {
      position: 'top-center',
      autoClose: 3000,
      hideProgressBar: true,
      closeOnClick: true,
      pauseOnHover: true,
      draggable: true,
      style: {
        backgroundColor: 'white',
        color: 'black',
        border: '2px solid #00ff00',
        borderRadius: '8px',
        fontFamily: 'inherit'
      }
    });
  };

  const handleLoginClick = () => {
    setShowLoginModal(true);
    setIsSignUp(false);
  };

  const handleCloseModal = () => {
    setShowLoginModal(false);
    setLoginForm({ email: '', password: '', displayName: '' });
  };

  const signUp = async (email: string, password: string, displayName: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { display_name: displayName },
        emailRedirectTo: `${window.location.origin}/auth/verified`
      },
    });
    if (error) throw error;
    return data.user;
  };

  const signIn = async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data.user;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    try {
      if (isSignUp) {
        await signUp(loginForm.email, loginForm.password, loginForm.displayName);
        showToast('Check your email for verification!', 'success');
        handleCloseModal();
      } else {
        const user = await signIn(loginForm.email, loginForm.password);
        setUser(user);
        navigate('/models/mine');
        handleCloseModal();
        
        // Sync user to local database after successful login
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.access_token) {
            await fetch(`${API_URL}/me`, {
              headers: { Authorization: `Bearer ${session.access_token}` }
            });
          }
        } catch (error) {
          console.error('Error syncing user to local DB:', error);
        }
      }
    } catch (error) {
      console.error('Auth error:', error);
      showToast((error as Error).message, 'error');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setLoginForm({ ...loginForm, [e.target.name]: e.target.value });
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (mobileMenuOpen && !target.closest('.nav-mobile') && !target.closest('.mobile-menu-btn')) {
        setMobileMenuOpen(false);
      }
    };

    if (mobileMenuOpen) {
      document.addEventListener('click', handleClickOutside);
    }

    return () => {
      document.removeEventListener('click', handleClickOutside);
    };
  }, [mobileMenuOpen]);

  const navClass = ({ isActive }: { isActive: boolean }) => `nav-link ${isActive ? 'active' : ''}`;
  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <div className="app">
      <header className="header">
        <div className="header-content">
          <Link to="/" className="logo" onClick={closeMenu}>
            <img src="/logo.png" alt="" width={36} height={36} />
            weightroom
          </Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end state={{ toGames: true }} className={navClass}>Games</NavLink>
            <NavLink to="/models" className={navClass}>Models</NavLink>
          </nav>
          <div className="header-right">
            {user ? (
              <NavLink to="/models/account" className={navClass}>Account</NavLink>
            ) : (
              <button onClick={handleLoginClick} className="btn btn-primary">Login</button>
            )}
            <button
              className="mobile-menu-btn"
              aria-label="Menu"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            >
              ☰
            </button>
          </div>
        </div>
      </header>

      <nav className={`nav-mobile ${mobileMenuOpen ? 'open' : ''}`} aria-label="Main (mobile)">
        <NavLink to="/" end state={{ toGames: true }} className={navClass} onClick={closeMenu}>Games</NavLink>
        <NavLink to="/models" className={navClass} onClick={closeMenu}>Models</NavLink>
        {user ? (
          <NavLink to="/models/account" className={navClass} onClick={closeMenu}>Account</NavLink>
        ) : (
          <button className="nav-link" onClick={() => { handleLoginClick(); closeMenu(); }}>Login</button>
        )}
      </nav>

      <main className="main">
        <Outlet />
      </main>

      {showLoginModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={handleCloseModal}>×</button>
            <h2>{isSignUp ? 'Create Account' : 'Login'}</h2>
            <form onSubmit={handleSubmit}>
              {isSignUp && (
                <div className="form-group">
                  <label>Username</label>
                  <input
                    type="text"
                    name="displayName"
                    value={loginForm.displayName}
                    onChange={handleInputChange}
                    required
                  />
                </div>
              )}
              <div className="form-group">
                <label>Email</label>
                <input
                  type="email"
                  name="email"
                  value={loginForm.email}
                  onChange={handleInputChange}
                  required
                />
              </div>
              <div className="form-group">
                <label>Password</label>
                <input
                  type="password"
                  name="password"
                  value={loginForm.password}
                  onChange={handleInputChange}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary full-width" disabled={authLoading}>
                {authLoading ? 'Loading...' : (isSignUp ? 'Create Account' : 'Login')}
              </button>
            </form>
            <p className="auth-toggle">
              {isSignUp ? 'Already have an account?' : "Don't have an account?"}
              <button 
                type="button" 
                className="link-btn"
                onClick={() => setIsSignUp(!isSignUp)}
              >
                {isSignUp ? 'Login' : 'Create Account'}
              </button>
            </p>
          </div>
        </div>
      )}
      
      <ToastContainer />
    </div>
  );
};

export default Layout;