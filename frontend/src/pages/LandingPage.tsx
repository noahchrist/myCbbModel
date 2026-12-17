import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { GameSummary, Slate } from '../lib/api';
import { getJSON, fmtSpread, fmtNum } from '../lib/api';
import { formatDayLong, formatTime, zoneLabel } from '../lib/time';

// three.js is large: load it only on this page.
const WeightroomHero = lazy(() => import('../components/WeightroomHero'));

type Tab = 'games' | 'models';
const BAR_H = 56;                   // docked bar height (px), matches .lp-bar in games.css
const DOCK_FROM = 120, DOCK_TO = 8; // head's distance from the top (px) where docking starts / completes

const spreadLabel = (g: GameSummary) => {
  if (g.spread === null) return '–';
  if (g.spread === 0) return 'PK';
  return `${g.spread < 0 ? g.home.name : g.away.name} ${fmtSpread(-Math.abs(g.spread))}`;
};

const GamesPanel = ({ slate, error }: { slate: Slate | null; error: boolean }) => {
  const games = slate?.games ?? [];
  return (
    <div className="lp-panel">
      <p className="lp-panel-desc">Detailed pre-game analysis</p>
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
          {games.map((g) => (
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
    <p className="lp-panel-desc">Build your own model or view the community's picks</p>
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
 * Games | Models switch. The one in the page is the tablist; the docked copy in the top bar uses
 * pressed buttons (a page has one tablist per set of panels).
 */
const Toggle = ({ tab, onChange, docked = false }: { tab: Tab; onChange: (t: Tab) => void; docked?: boolean }) => (
  <div
    className={docked ? 'lp-toggle lp-toggle-sm' : 'lp-toggle'}
    role={docked ? 'group' : 'tablist'} aria-label="Games or models" data-tab={tab}
  >
    <span className="lp-toggle-thumb" aria-hidden="true" />
    {(['games', 'models'] as Tab[]).map((t) => (
      <button
        key={t}
        {...(docked
          ? { 'aria-pressed': tab === t }
          : { role: 'tab', 'aria-selected': tab === t, 'aria-controls': `lp-${t}`, id: `lp-tab-${t}` })}
        onClick={() => onChange(t)}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') onChange('models'); if (e.key === 'ArrowLeft') onChange('games'); }}
      >
        {t === 'games' ? 'Games' : 'Models'}
      </button>
    ))}
  </div>
);

/**
 * First page. A full-screen voxel hero; scrolling breaks it apart (every voxel floats off) while the
 * "launch" section rises over it, with Games on the left and Models on the right behind a toggle.
 * The hero stays behind the whole page as the backdrop (vignette + drifting background voxels).
 * As the section's title + toggle reach the top they cross-fade into a docked top bar (title left,
 * small toggle right) that stays for the rest of the page, and back again on the way up.
 */
const LandingPage = () => {
  const heroRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [docked, setDocked] = useState(false);
  const scatter = useRef(0);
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
      scatter.current = Math.min(1, p / 0.8);   // fully scattered a little before the section reaches the top
      // Reveal the launch section's content (staggered in CSS) once it is a third of the way up; it stays revealed.
      if (p > 0.35) sectionRef.current?.classList.add('revealed');
      // Docking: --q goes 0 -> 1 as the title + toggle rise from DOCK_FROM px below the top to DOCK_TO.
      const head = headRef.current;
      if (head) {
        const top = head.getBoundingClientRect().top;
        const q = Math.min(1, Math.max(0, (DOCK_FROM - top) / (DOCK_FROM - DOCK_TO)));
        document.documentElement.style.setProperty('--lp-q', q.toFixed(3));
        setDocked(q > 0.5);
      }
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); cancelAnimationFrame(raf);
      document.documentElement.style.removeProperty('--lp-q');
    };
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    getJSON<Slate>('/slate/today', ctrl.signal).then(setSlate).catch((e) => { if (e.name !== 'AbortError') setSlateError(true); });
    return () => ctrl.abort();
  }, []);

  const scrollDown = () => sectionRef.current?.scrollIntoView({ behavior: 'smooth' });
  // Switching from the top bar deep in a long list: bring the top of the other panel into view.
  const pickFromBar = (t: Tab) => {
    setTab(t);
    const vp = viewportRef.current;
    if (vp && vp.getBoundingClientRect().top < 0) {
      window.scrollTo({ top: window.scrollY + vp.getBoundingClientRect().top - BAR_H - 12, behavior: 'smooth' });
    }
  };

  return (
    <div className="landing">
      <h1 className="visually-hidden">weightroom.io: college basketball games and prediction models</h1>
      <div className="lp-hero" ref={heroRef}>
        <div className="lp-hero-stage">
          <Suspense fallback={<div className="hero-fallback" />}>
            <WeightroomHero height="100dvh" scatter={scatter} background="transparent">
              <button className="lp-scroll-cue" onClick={scrollDown} aria-label="Scroll to games and models">
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 6l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
              </button>
            </WeightroomHero>
          </Suspense>
        </div>
      </div>

      <header className="lp-bar" aria-hidden={!docked} inert={!docked}>
        <div className="lp-bar-inner">
          <button className="lp-bar-title" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="weightroom.io, back to top">
            weightroom.io
          </button>
          <Toggle tab={tab} onChange={pickFromBar} docked />
        </div>
      </header>

      <section className="lp-launch" ref={sectionRef} aria-label="Games and models">
        <div className="lp-inner">
          <div className="lp-head" ref={headRef}>
            <p className="lp-kicker reveal">weightroom.io</p>
            <div className="reveal" style={{ '--d': '120ms' } as React.CSSProperties}>
              <Toggle tab={tab} onChange={setTab} />
            </div>
          </div>

          <div className="lp-viewport reveal" ref={viewportRef} style={{ '--d': '220ms' } as React.CSSProperties}>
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
