import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { GameSummary, Slate } from '../lib/api';
import { getJSON, fmtSpread, fmtNum } from '../lib/api';
import { formatDayLong, formatTime, zoneLabel } from '../lib/time';

// three.js is large: load it only on this page.
const WeightroomHero = lazy(() => import('../components/WeightroomHero'));

const PREVIEW_N = 6;
type Tab = 'games' | 'models';

const spreadLabel = (g: GameSummary) => {
  if (g.spread === null) return '–';
  if (g.spread === 0) return 'PK';
  return `${g.spread < 0 ? g.home.name : g.away.name} ${fmtSpread(-Math.abs(g.spread))}`;
};

const GamesPanel = ({ slate, error }: { slate: Slate | null; error: boolean }) => {
  const games = slate?.games ?? [];
  const upcoming = games.filter((g) => g.status === 'upcoming' || g.status === 'live');
  const shown = (upcoming.length ? upcoming : games).slice(0, PREVIEW_N);
  return (
    <div className="lp-panel">
      <div className="lp-panel-head">
        <div>
          <h2>Games</h2>
          <p>Every game, every day: line movement, recent form against the spread and total, and KenPom matchups.</p>
        </div>
        <Link to="/games" className="lp-cta">All games →</Link>
      </div>
      <div className="lp-slate-head">
        <span>{slate ? formatDayLong(slate.date) : 'Today'}</span>
        <span>{games.length ? `${games.length} game${games.length === 1 ? '' : 's'} · times in ${zoneLabel(games[0].commence_time)}` : ''}</span>
      </div>
      {error ? (
        <p className="lp-empty">Couldn't load today's games.</p>
      ) : !slate ? (
        <p className="lp-empty">Loading today's games…</p>
      ) : !games.length ? (
        <p className="lp-empty">No games today. <Link to="/games">Browse other days →</Link></p>
      ) : (
        <ul className="lp-games">
          {shown.map((g) => (
            <li key={g.game_id}>
              <Link to={`/games?game=${encodeURIComponent(g.game_id)}`} className="lp-game">
                <span className="lp-time">{g.status === 'live' ? 'Live' : g.status === 'upcoming' ? formatTime(g.commence_time) : 'Final'}</span>
                <span className="lp-teams">
                  <span>{g.away.rank !== null && <b>{g.away.rank}</b>}{g.away.name}</span>
                  <span>{g.home.rank !== null && <b>{g.home.rank}</b>}@ {g.home.name}</span>
                </span>
                <span className="lp-line">
                  <span>{spreadLabel(g)}</span>
                  <span className="lp-ou">O/U {g.total === null ? '–' : fmtNum(g.total)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {games.length > shown.length && (
        <Link to="/games" className="lp-more">+{games.length - shown.length} more today</Link>
      )}
    </div>
  );
};

const MODEL_TILES = [
  { to: '/models/mine', title: 'Build a model', body: 'Weight the KenPom stats you trust and fit a model. Log in to save it.' },
  { to: '/models/mine', title: 'Daily picks', body: 'Each model picks every game against the spread and tracks its record.' },
  { to: '/models/community', title: 'Community picks', body: "See what everyone's models like today, and how they've done." },
];

const ModelsPanel = () => (
  <div className="lp-panel">
    <div className="lp-panel-head">
      <div>
        <h2>Models</h2>
        <p>Build your own college basketball model from KenPom stats, then compare its picks with the community's.</p>
      </div>
      <Link to="/models" className="lp-cta">Open models →</Link>
    </div>
    <div className="lp-tiles">
      {MODEL_TILES.map((t) => (
        <Link key={t.title} to={t.to} className="lp-tile">
          <h3>{t.title}</h3>
          <p>{t.body}</p>
        </Link>
      ))}
    </div>
  </div>
);

/**
 * First page. A full-screen voxel hero; scrolling slides the green "launch" section up over it
 * (the hero fades and drifts back), with Games on the left and Models on the right behind a toggle.
 */
const LandingPage = () => {
  const heroRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [heroActive, setHeroActive] = useState(true);
  const [tab, setTab] = useState<Tab>('games');
  const [slate, setSlate] = useState<Slate | null>(null);
  const [slateError, setSlateError] = useState(false);

  // Scroll progress 0→1 over the first screen drives the hero's fade (a CSS variable, no re-render).
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const p = Math.min(1, Math.max(0, window.scrollY / window.innerHeight));
      heroRef.current?.style.setProperty('--p', p.toFixed(3));
      setHeroActive(p < 0.98);
      // Reveal the launch section's content (staggered in CSS) once it is a third of the way up; it stays revealed.
      if (p > 0.35) sectionRef.current?.classList.add('revealed');
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); cancelAnimationFrame(raf); };
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    getJSON<Slate>('/slate/today', ctrl.signal).then(setSlate).catch((e) => { if (e.name !== 'AbortError') setSlateError(true); });
    return () => ctrl.abort();
  }, []);

  const scrollDown = () => sectionRef.current?.scrollIntoView({ behavior: 'smooth' });

  return (
    <div className="landing">
      <h1 className="visually-hidden">weightroom.io: college basketball games and prediction models</h1>
      <div className="lp-hero" ref={heroRef}>
        <div className="lp-hero-stage">
          <Suspense fallback={<div className="hero-fallback" />}>
            <WeightroomHero height="100dvh" active={heroActive} background="transparent">
              <button className="lp-scroll-cue" onClick={scrollDown} aria-label="Scroll to games and models">
                <span>scroll</span>
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 6l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
              </button>
            </WeightroomHero>
          </Suspense>
        </div>
      </div>

      <section className="lp-launch" ref={sectionRef} aria-label="Games and models">
        <div className="lp-inner">
          <p className="lp-kicker reveal">weightroom.io</p>
          <p className="lp-lede reveal" style={{ '--d': '80ms' } as React.CSSProperties}>
            College basketball, by the numbers. Scout today's games, or build a model and let it make the picks.
          </p>

          <div className="lp-toggle reveal" role="tablist" aria-label="Games or models" data-tab={tab} style={{ '--d': '160ms' } as React.CSSProperties}>
            <span className="lp-toggle-thumb" aria-hidden="true" />
            {(['games', 'models'] as Tab[]).map((t) => (
              <button
                key={t} role="tab" aria-selected={tab === t} aria-controls={`lp-${t}`} id={`lp-tab-${t}`}
                onClick={() => setTab(t)}
                onKeyDown={(e) => { if (e.key === 'ArrowRight') setTab('models'); if (e.key === 'ArrowLeft') setTab('games'); }}
              >
                {t === 'games' ? 'Games' : 'Models'}
              </button>
            ))}
          </div>

          <div className="lp-viewport reveal" style={{ '--d': '240ms' } as React.CSSProperties}>
            <div className="lp-track" data-tab={tab}>
              <div id="lp-games" role="tabpanel" aria-labelledby="lp-tab-games" aria-hidden={tab !== 'games'} inert={tab !== 'games'}>
                <GamesPanel slate={slate} error={slateError} />
              </div>
              <div id="lp-models" role="tabpanel" aria-labelledby="lp-tab-models" aria-hidden={tab !== 'models'} inert={tab !== 'models'}>
                <ModelsPanel />
              </div>
            </div>
          </div>
        </div>
        <footer className="lp-footer">Data: KenPom ratings and lines from eight sportsbooks, updated every 15 minutes. For entertainment.</footer>
      </section>
    </div>
  );
};

export default LandingPage;
