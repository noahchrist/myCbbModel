import { useState, useEffect } from 'react';
import { NavLink, Link, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/** Site header + page frame for the account page (/models/account). Login opens the shared modal (lib/auth.tsx). */
const Layout = () => {
  const { user, openAuth } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
            <NavLink to="/" end state={{ toModels: true }} className={navClass}>Models</NavLink>
          </nav>
          <div className="header-right">
            {user ? (
              <NavLink to="/models/account" className={navClass}>Account</NavLink>
            ) : (
              <button onClick={() => openAuth('login')} className="btn btn-primary">Login</button>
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
        <NavLink to="/" end state={{ toModels: true }} className={navClass} onClick={closeMenu}>Models</NavLink>
        {user ? (
          <NavLink to="/models/account" className={navClass} onClick={closeMenu}>Account</NavLink>
        ) : (
          <button className="nav-link" onClick={() => { openAuth('login'); closeMenu(); }}>Login</button>
        )}
      </nav>

      <main className="main">
        <Outlet />
      </main>

    </div>
  );
};

export default Layout;