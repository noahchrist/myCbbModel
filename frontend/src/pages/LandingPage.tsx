import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { formatStamp, isDay, todayCentral } from '../lib/time';
import { useBackToClose } from '../lib/useBackToClose';
import SlatePanel from '../components/games/SlatePanel';
import ModelsPanel from '../components/models/ModelsPanel';
import AccountButton from '../components/auth/AccountButton';
import WelcomePopup from '../components/auth/WelcomePopup';
import { useAuth } from '../lib/auth';
import HeroTicker from '../components/HeroTicker';
import FlatHero, { HeroBoundary } from '../components/FlatHero';

// three.js is large: load it only on this page.
const WeightroomHero = lazy(() => import('../components/WeightroomHero'));

type Tab = 'games' | 'models';
const BAR_H = 56;                     // docked bar height (px), matches .lp-bar in games.css
const DOCK_FROM = 520, DOCK_TO = 380; // stack's distance from the top (px) where the bar starts / finishes dropping in
const SWAP_MS = 700;
const CUE_OFFSET = 'calc(46px + clamp(10px, 2.5vh, 24px))'; // the scroll cue sits just above the picks strip
const TAB_KEY = 'wr-tab';             // sessionStorage: the card in front, so a refresh keeps it
const DOCKED_KEY = 'wr-docked';       // sessionStorage: '1' while down at the cards, so a refresh returns there
const TITLE: Record<Tab, string> = { games: 'Games', models: 'Models' };

const savedTab = (): Tab | null => {
  try { return sessionStorage.getItem(TAB_KEY) === 'models' ? 'models' : null; } catch { return null; }
};
const savedDocked = () => { try { return sessionStorage.getItem(DOCKED_KEY) === '1'; } catch { return false; } };
const isReload = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';

/** True if the event started inside something that scrolls sideways (a wide table): leave the swipe to it. */
const inSideScroller = (el: EventTarget | null, stop: HTMLElement) => {
  for (let n = el as HTMLElement | null; n && n !== stop; n = n.parentElement) {
    const ox = getComputedStyle(n).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 1) return true;
  }
  return false;
};

/**
 * Games and Models as two stacked cards. The back one peeks out above and to the right of the front one,
 * showing its title. Clicking it, or swiping sideways (touch or trackpad), shuffles it to the front:
 * the front card slides out to the side and tucks in behind while the back card moves forward.
 *
 * The front card keeps its own height; the back one is given the same (overflow hidden), cut or stretched, so its
 * edge shows all the way down and it never sticks out below or lengthens the page. During a swap both cards'
 * heights animate from where they were to where they end up, so the page grows or shrinks smoothly with them.
 */
const BACKDROP_EDGE = '#E2EFFA'; // = --lp-edge in games.css: the backdrop fades to it at the top and bottom edges
const SWAP_EASE: [number, number, number, number] = [0.4, 0, 0.2, 1];

/** CSS cubic-bezier(x1, y1, x2, y2) as a JS function, so a scroll can move in step with a CSS animation. */
const bezier = ([x1, y1, x2, y2]: [number, number, number, number]) => {
  const f = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => {
    let lo = 0, hi = 1, t = x;
    for (let k = 0; k < 30; k++) { t = (lo + hi) / 2; if (f(x1, x2, t) < x) lo = t; else hi = t; }
    return f(y1, y2, t);
  };
};

/** Scroll to `to` over `ms` with an easing, frame by frame; any wheel, touch or key press hands control back. */
const glideTo = (to: number, ms: number, ease: (x: number) => number) => {
  const from = window.scrollY;
  if (Math.abs(to - from) < 1) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { window.scrollTo({ top: to }); return; }
  const evs = ['wheel', 'touchstart', 'keydown'];
  let stopped = false;
  const stop = () => { stopped = true; };
  evs.forEach((ev) => window.addEventListener(ev, stop, { once: true, passive: true }));
  const t0 = performance.now();
  const step = (now: number) => {
    if (stopped) return;
    const x = Math.min(1, (now - t0) / ms);
    window.scrollTo({ top: from + (to - from) * ease(x), behavior: 'instant' });
    if (x < 1) requestAnimationFrame(step);
    else evs.forEach((ev) => window.removeEventListener(ev, stop));
  };
  requestAnimationFrame(step);
};
const swapEase = bezier(SWAP_EASE);

const CardStack = ({ front, onSwap, stackRef, cards }: {
  front: Tab; onSwap: (to: Tab, dir: -1 | 1) => void; stackRef: React.RefObject<HTMLDivElement | null>;
  cards: Record<Tab, React.ReactNode>;
}) => {
  const els = useRef<Record<Tab, HTMLDivElement | null>>({ games: null, models: null });
  type Snap = { top: number; left: number; h: number };
  const before = useRef<{ cards: Record<Tab, Snap>; dir: -1 | 1 } | null>(null);
  const back: Tab = front === 'games' ? 'models' : 'games';
  const animating = useRef(false);

  /** Give the back card the front card's height, cut or stretched: it starts higher, so it ends just above the front's bottom. */
  const fit = () => {
    const f = els.current[front], b = els.current[back];
    if (!f || !b || animating.current) return;
    f.style.height = ''; f.style.overflow = '';
    b.style.height = `${f.offsetHeight}px`;
  };

  const snap = (t: Tab): Snap => {
    const r = els.current[t]!.getBoundingClientRect();
    return { top: r.top, left: r.left, h: r.height };
  };

  const swap = (dir: -1 | 1) => {
    if (els.current.games && els.current.models) {
      before.current = { cards: { games: snap('games'), models: snap('models') }, dir };
    }
    onSwap(back, dir);
  };

  // FLIP: each card starts where (and as tall as) it was and animates to its new place and height. The card
  // leaving the front swings out to the swipe side above everything, then drops behind and settles into the
  // back slot. The front card is in the page flow, so the page's length follows its animated height.
  useLayoutEffect(() => {
    const b = before.current;
    before.current = null;
    animating.current = false;
    const out = els.current[back], inn = els.current[front];
    if (!b || !out || !inn || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { fit(); return; }
    // final heights: the new front at its full height, the new back the same
    inn.style.height = '';
    const innH = inn.offsetHeight;
    out.style.height = `${innH}px`;
    const o = snap(back), i = snap(front);
    const ob = b.cards[back], ib = b.cards[front];
    const odx = ob.left - o.left, ody = ob.top - o.top, idx = ib.left - i.left, idy = ib.top - i.top;
    const swing = b.dir * Math.min(out.offsetWidth * 0.55, 460);
    const timing = { duration: SWAP_MS, easing: `cubic-bezier(${SWAP_EASE.join(', ')})` };
    animating.current = true;
    inn.style.overflow = 'hidden';
    const done = () => { animating.current = false; fit(); };
    out.animate([
      { transform: `translate(${odx}px, ${ody}px)`, height: `${ob.h}px`, zIndex: 3 },
      { transform: `translate(${odx * 0.5 + swing}px, ${ody * 0.5 + 18}px) rotate(${b.dir * 3}deg)`, zIndex: 3, offset: 0.45 },
      { transform: `translate(${swing * 0.75}px, 10px) rotate(${b.dir * 2}deg)`, zIndex: 0, offset: 0.46 },
      { transform: 'none', height: `${innH}px`, zIndex: 0 },
    ], timing).finished.then(done, done);
    inn.animate([
      { transform: `translate(${idx}px, ${idy}px) scale(0.985)`, height: `${ib.h}px`, zIndex: 1 },
      { transform: 'none', height: `${innH}px`, zIndex: 2 },
    ], timing);
  }, [front]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the trim right as either card changes height (a game opened, a day loaded).
  useEffect(() => {
    const ro = new ResizeObserver(() => fit());
    (['games', 'models'] as Tab[]).forEach((t) => { const el = els.current[t]; if (el) { ro.observe(el); if (el.firstElementChild) ro.observe(el.firstElementChild); } });
    return () => ro.disconnect();
  }, [front]); // eslint-disable-line react-hooks/exhaustive-deps
  // Touch swipe: a mostly-horizontal drag of 60px+ anywhere on the stack.
  const touch = useRef<{ x: number; y: number; skip: boolean } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY, skip: e.touches.length > 1 || inSideScroller(e.target, e.currentTarget as HTMLElement) };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s0 = touch.current;
    touch.current = null;
    if (!s0 || s0.skip) return;
    const t = e.changedTouches[0], dx = t.clientX - s0.x, dy = t.clientY - s0.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy)) swap(dx < 0 ? -1 : 1);
  };

  // Trackpad swipe: sideways wheel deltas add up to 140px with little vertical movement; one swap per gesture.
  const wheel = useRef({ sum: 0, at: 0, lock: 0 });
  useEffect(() => {
    const el = stackRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5 || inSideScroller(e.target, el)) return;
      const w = wheel.current, now = performance.now();
      if (now < w.lock) return;
      if (now - w.at > 250) w.sum = 0;
      w.at = now;
      w.sum += e.deltaX;
      if (Math.abs(w.sum) > 140) { w.lock = now + SWAP_MS + 350; w.sum = 0; swapRef.current(e.deltaX > 0 ? -1 : 1); }
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => el.removeEventListener('wheel', onWheel);
  }, [stackRef]);
  const swapRef = useRef(swap);
  swapRef.current = swap;

  return (
    <div className="lp-stack" ref={stackRef} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {(['games', 'models'] as Tab[]).map((t) => {
        const isBack = t === back;
        return (
          <div key={t} id={`lp-${t}`} className="lp-card" data-pos={isBack ? 'back' : 'front'}
            ref={(el) => { els.current[t] = el; }}>
            <section className="lp-card-body" aria-label={TITLE[t]} aria-hidden={isBack} inert={isBack}>
              <h2 className="lp-card-title">{TITLE[t]}</h2>
              <div className="lp-card-content">{cards[t]}</div>
            </section>
            {isBack && <button className="lp-card-hit" onClick={() => swap(-1)} aria-label={`Show ${TITLE[t]}`} />}
          </div>
        );
      })}
    </div>
  );
};

/**
 * First page. A full-screen voxel hero; scrolling breaks it apart (every voxel floats off) while the
 * "launch" section rises over it: the Games and Models cards, stacked (CardStack).
 * The hero stays behind the whole page as the backdrop (vignette + drifting background voxels).
 * As the stack nears the top, a top bar (character + title left, account avatar right) drops in and stays.
 */
const LandingPage = () => {
  const heroRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const scatter = useRef(0);
  const [params] = useSearchParams();
  const location = useLocation();
  const today = todayCentral();
  // The day, filter and open game start from the URL (a link or a refresh) and are written back to it below.
  const [picked, setPicked] = useState(() => {   // null = today, also after midnight; a date that doesn't exist opens today
    const d = params.get('date');
    return isDay(d) ? d : null;
  });
  const day = picked ?? today;
  const [openId, setOpenId] = useState(() => params.get('game'));
  const [topOnly, setTopOnly] = useState(() => ['top25', 'top50'].includes(params.get('filter') ?? '')); // top50 = old KenPom-filter links
  const onDay = (d: string) => { setPicked(d === today ? null : d); setOpenId(null); };
  const toModels = !!(location.state as { toModels?: boolean } | null)?.toModels;
  // A refresh keeps the card that was in front; a link to a day, filter or game opens Games.
  const [tab, setTab] = useState<Tab>(() => {
    const linked = params.has('game') || params.has('date') || params.has('filter')
      || !!(location.state as { toGames?: boolean } | null)?.toGames || toModels;
    return (isReload() || !linked ? savedTab() : null) ?? (toModels && !isReload() ? 'models' : 'games');
  });
  useEffect(() => { try { sessionStorage.setItem(TAB_KEY, tab); } catch { /* storage blocked: a refresh shows Games */ } }, [tab]);
  const [building, setBuilding] = useState(false);   // the model builder is open
  const { user, isNew, welcomed } = useAuth();

  // Back closes what is open on the front card (lib/useBackToClose.ts).
  const query = new URLSearchParams();
  if (day !== today) query.set('date', day);
  if (topOnly) query.set('filter', 'top25');
  if (openId) query.set('game', openId);
  useBackToClose(
    tab === 'games' ? !!openId : building,
    () => (tab === 'games' ? setOpenId(null) : setBuilding(false)),
    query.size ? `?${query}` : '',
  );

  // A sideways trackpad swipe switches cards here, so turn off the browser's swipe-to-go-back on this page
  // (with nothing to scroll sideways, every horizontal swipe would otherwise count as back / forward).
  useEffect(() => {
    const root = document.documentElement, prev = root.style.overscrollBehaviorX;
    root.style.overscrollBehaviorX = 'none';
    document.body.style.overscrollBehaviorX = 'none';
    // Past the top or bottom (rubber-band overscroll, the area under Safari's bars) the browser shows the root's
    // colour: make it the backdrop's edge blue rather than the near-white page colour.
    root.style.backgroundColor = BACKDROP_EDGE;
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = BACKDROP_EDGE;
    document.head.appendChild(meta);
    return () => {
      root.style.overscrollBehaviorX = prev; document.body.style.overscrollBehaviorX = '';
      root.style.backgroundColor = ''; meta.remove();
    };
  }, []);

  // Scroll progress 0→1 over the first screen drives the hero's fade (a CSS variable, no re-render).
  useEffect(() => {
    let raf = 0, lastP = '', lastQ = '', docked: boolean | null = null;
    // Runs on every scrolled frame, so: read first, then write only what changed, only on the elements that use it
    // (a variable on <html> restyles the whole page), and no React state (it would re-render every panel mid-scroll).
    const update = () => {
      raf = 0;
      const hero = heroRef.current, bar = barRef.current, stack = viewportRef.current;
      if (!hero || !bar) return;
      // the hero's own height, not innerHeight: that one changes as the iPhone toolbar folds away
      const p = Math.min(1, Math.max(0, window.scrollY / (hero.offsetHeight || window.innerHeight)));
      const top = stack ? stack.getBoundingClientRect().top : Infinity;
      if (p.toFixed(3) !== lastP) hero.style.setProperty('--p', lastP = p.toFixed(3));
      scatter.current = Math.min(1, p / 0.8);   // fully scattered a little before the section reaches the top
      // Reveal the launch section's content (staggered in CSS) once it is a third of the way up; it stays revealed.
      if (p > 0.35) sectionRef.current?.classList.add('revealed');
      // Docking: --q goes 0 -> 1 as the card stack rises from DOCK_FROM px below the top to DOCK_TO.
      const q = Math.min(1, Math.max(0, (DOCK_FROM - top) / (DOCK_FROM - DOCK_TO)));
      if (q.toFixed(3) !== lastQ) bar.style.setProperty('--lp-q', lastQ = q.toFixed(3));
      if (docked !== q > 0.5) {
        docked = q > 0.5;
        bar.inert = !docked;
        bar.setAttribute('aria-hidden', String(!docked));
        try { sessionStorage.setItem(DOCKED_KEY, docked ? '1' : '0'); } catch { /* storage blocked */ }
      }
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    // Safari can run this before the styles apply, when the cards still sit at the top: measure again once the hero has its size.
    const sized = new ResizeObserver(onScroll);
    if (heroRef.current) sized.observe(heroRef.current);
    return () => {
      window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); sized.disconnect(); cancelAnimationFrame(raf);
    };
  }, []);

  // Arriving on a link to a day or the filter (or from an old /games URL or the site header): skip the hero
  // and go to the games once they have loaded, when the page is long enough to scroll there. A linked game
  // (?game=) scrolls its own row into view instead. A refresh down at the cards does the same, for either card.
  const pendingScroll = useRef(
    !params.has('game') &&
    (params.has('date') || params.has('filter') || toModels || !!(location.state as { toGames?: boolean } | null)?.toGames || (isReload() && savedDocked())),
  );
  // Scroll position with the cards just under the bar, by offsets: their entrance shifts them on screen until it ends.
  const cardsTop = () => {
    let y = 0;
    for (let n: HTMLElement | null = viewportRef.current; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
    return y - BAR_H - 12;
  };
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);   // when our data was last pulled (footer)
  const onSlateLoaded = (at: string | null) => {
    if (at) setUpdatedAt(at);
    if (!pendingScroll.current) return;
    pendingScroll.current = false;
    window.scrollTo({ top: cardsTop() });
  };

  // The scroll cue glides down slowly (not the browser's quick smooth scroll) so the voxels visibly break apart.
  const scrollDown = () => {
    const el = sectionRef.current;
    if (el) glideTo(window.scrollY + el.getBoundingClientRect().top, 2200, (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2));
  };
  // The hero's community-picks ticker: bring the Models card to the front and glide down to it.
  const openPicks = () => { setTab('models'); scrollDown(); };
  // The welcome pop-up's two ways out. Both end at the top of the cards: slowly from the hero, quickly from below.
  const toCards = () => {
    const top = cardsTop();
    if (window.scrollY < top) glideTo(top, 1600, (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2));
    else glideTo(top, SWAP_MS, swapEase);
  };
  const startBuilding = () => { welcomed(); setTab('models'); setBuilding(true); toCards(); };
  const explore = () => { welcomed(); toCards(); };
  // After a swap deep in a long list, bring the top of the stack (the new front card) into view.
  const onSwap = (t: Tab) => {
    setTab(t);
    const vp = viewportRef.current;
    // same duration and easing as the swap, so the scroll and the page's shrinking length move together
    if (vp && vp.getBoundingClientRect().top < 0) glideTo(window.scrollY + vp.getBoundingClientRect().top - BAR_H - 12, SWAP_MS, swapEase);
  };

  const scrollCue = (
    <button className="lp-scroll-cue" onClick={scrollDown} aria-label="Scroll to games and models">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 6l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
    </button>
  );

  return (
    <div className="landing">
      <h1 className="visually-hidden">weightroom.io: college basketball games and prediction models</h1>
      <div className="lp-hero" ref={heroRef}>
        <div className="lp-hero-stage">
          <HeroBoundary fallback={<FlatHero scatter={scatter} overlayOffset={CUE_OFFSET}>{scrollCue}</FlatHero>}>
            <Suspense fallback={<div className="hero-fallback" />}>
              <WeightroomHero height="100%" scatter={scatter} background="transparent" overlayOffset={CUE_OFFSET}>{scrollCue}</WeightroomHero>
            </Suspense>
          </HeroBoundary>
        </div>
        <div className="lp-hero-edges" aria-hidden="true" />
        <p className="lp-tagline">Train your model.<br className="lp-tagline-br" /> Beat the book.</p>
        <HeroTicker today={today} onOpen={openPicks} />
      </div>

      <header className="lp-bar" ref={barRef}>
        <div className="lp-bar-inner">
          <button className="lp-bar-title" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="weightroom.io, back to top">
            <picture className="lp-bar-logo">
              <source srcSet="/logo.png" media="(prefers-reduced-motion: reduce)" />
              <img src="/logo-lift.gif" alt="" width={34} height={34} />
            </picture>
            <span>weightroom.io</span>
          </button>
        </div>
      </header>
      {/* The account avatar stays in the top right the whole time: over the hero, then on the docked bar. */}
      <div className="lp-account-fixed">
        <div className="lp-bar-inner"><AccountButton /></div>
      </div>

      <section className="lp-launch" ref={sectionRef} aria-label="Games and models">
        <div className="lp-inner">
          <div className="reveal" style={{ '--d': '120ms' } as React.CSSProperties}>
            <CardStack front={tab} onSwap={onSwap} stackRef={viewportRef} cards={{
              games: (
                <SlatePanel day={day} today={today} topOnly={topOnly} openId={openId}
                  onDay={onDay}
                  onFilter={setTopOnly}
                  onToggle={(id) => setOpenId(openId === id ? null : id)}
                  onLoaded={onSlateLoaded} />
              ),
              models: <ModelsPanel day={day} today={today} onDay={onDay} building={building} setBuilding={setBuilding} />,
            }} />
          </div>
        </div>
        <footer className="lp-footer">
          {updatedAt && <>Last updated <b>{formatStamp(updatedAt)}</b><br /></>}
          Data courtesy of KenPom, ESPN, and The Odds API. For entertainment purposes only.
        </footer>
      </section>
      {isNew && user && <WelcomePopup username={user.username} onBuild={startBuilding} onExplore={explore} onClose={welcomed} />}
    </div>
  );
};

export default LandingPage;
