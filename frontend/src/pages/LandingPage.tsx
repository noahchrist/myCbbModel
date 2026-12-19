import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { todayCentral } from '../lib/time';
import SlatePanel from '../components/games/SlatePanel';
import ModelsPanel from '../components/models/ModelsPanel';
import AccountButton from '../components/auth/AccountButton';

// three.js is large: load it only on this page.
const WeightroomHero = lazy(() => import('../components/WeightroomHero'));

type Tab = 'games' | 'models';
const BAR_H = 56;                     // docked bar height (px), matches .lp-bar in games.css
const DOCK_FROM = 520, DOCK_TO = 380; // stack's distance from the top (px) where the bar starts / finishes dropping in
const SWAP_MS = 700;
const RADIUS = 20; // = .lp-card border-radius
const TITLE: Record<Tab, string> = { games: 'Games', models: 'Models' };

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
 * Each card keeps its own height. A back card taller than the front one is trimmed to the front card's height
 * with a clip mask (--clip px off its bottom), so it never sticks out below. During a swap the mask, the stack's
 * height and the cards' positions all animate together, so neither card changes size abruptly.
 */
const clipPath = (px: number) => `inset(0 0 ${Math.max(0, px)}px 0 round ${RADIUS}px)`;

const CardStack = ({ front, onSwap, stackRef, cards }: {
  front: Tab; onSwap: (to: Tab, dir: -1 | 1) => void; stackRef: React.RefObject<HTMLDivElement | null>;
  cards: Record<Tab, React.ReactNode>;
}) => {
  const els = useRef<Record<Tab, HTMLDivElement | null>>({ games: null, models: null });
  type Snap = { top: number; left: number; h: number; clip: number };
  const before = useRef<{ cards: Record<Tab, Snap>; stackH: number; dir: -1 | 1 } | null>(null);
  const back: Tab = front === 'games' ? 'models' : 'games';
  const clips = useRef<Record<Tab, number>>({ games: 0, models: 0 });

  /** Trim the back card to the front card's height (or not at all if it is shorter). */
  const fitClip = () => {
    const f = els.current[front], b = els.current[back];
    if (!f || !b) return;
    clips.current[front] = 0;
    clips.current[back] = Math.max(0, b.offsetHeight - f.offsetHeight);
    f.style.clipPath = '';
    b.style.clipPath = clipPath(clips.current[back]);
  };

  const snap = (t: Tab): Snap => {
    const r = els.current[t]!.getBoundingClientRect();
    return { top: r.top, left: r.left, h: r.height, clip: clips.current[t] };
  };

  const swap = (dir: -1 | 1) => {
    if (els.current.games && els.current.models && stackRef.current) {
      before.current = { cards: { games: snap('games'), models: snap('models') }, stackH: stackRef.current.offsetHeight, dir };
    }
    onSwap(back, dir);
  };

  // FLIP: each card starts where (and as tall as) it was and animates to its new place. The card leaving the
  // front swings out to the swipe side above everything, then drops behind and settles into the back slot.
  useLayoutEffect(() => {
    fitClip();
    const b = before.current;
    before.current = null;
    const stack = stackRef.current;
    if (!b || !stack || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const out = els.current[back]!, inn = els.current[front]!;
    const o = snap(back), i = snap(front);
    const ob = b.cards[back], ib = b.cards[front];
    const odx = ob.left - o.left, ody = ob.top - o.top, idx = ib.left - i.left, idy = ib.top - i.top;
    const swing = b.dir * Math.min(out.offsetWidth * 0.55, 460);
    const timing = { duration: SWAP_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' };
    out.animate([
      { transform: `translate(${odx}px, ${ody}px)`, clipPath: clipPath(ob.clip), zIndex: 3 },
      { transform: `translate(${odx * 0.5 + swing}px, ${ody * 0.5 + 18}px) rotate(${b.dir * 3}deg)`, zIndex: 3, offset: 0.45 },
      { transform: `translate(${swing * 0.75}px, 10px) rotate(${b.dir * 2}deg)`, zIndex: 0, offset: 0.46 },
      { transform: 'none', clipPath: clipPath(o.clip), zIndex: 0 },
    ], timing);
    inn.animate([
      { transform: `translate(${idx}px, ${idy}px) scale(0.985)`, clipPath: clipPath(ib.clip), zIndex: 1 },
      { transform: 'none', clipPath: clipPath(0), zIndex: 2 },
    ], timing);
    // the page below follows the stack's height instead of jumping
    stack.animate([{ height: `${b.stackH}px` }, { height: `${stack.offsetHeight}px` }], timing);
  }, [front]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the trim right as either card changes height (a game opened, a day loaded).
  useEffect(() => {
    const ro = new ResizeObserver(() => fitClip());
    (['games', 'models'] as Tab[]).forEach((t) => { const el = els.current[t]; if (el) ro.observe(el); });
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
 * As the stack nears the top, a top bar (centred character + title, account button) drops in and stays.
 */
const LandingPage = () => {
  const heroRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [docked, setDocked] = useState(false);
  const scatter = useRef(0);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const today = todayCentral();
  const dateParam = params.get('date');
  const day = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : today;
  const openId = params.get('game');
  const topOnly = ['top25', 'top50'].includes(params.get('filter') ?? ''); // top50 = old KenPom-filter links
  const toModels = !!(location.state as { toModels?: boolean } | null)?.toModels;
  const [tab, setTab] = useState<Tab>(toModels ? 'models' : 'games');

  // Games state lives in the URL (?date=&filter=&game=), so a game can be linked and Back works for days.
  const setParam = (k: string, v: string | null, push = false) => {
    const p = new URLSearchParams(params);
    if (v === null) p.delete(k); else p.set(k, v);
    if (k === 'date') p.delete('game');
    setParams(p, { replace: !push, preventScrollReset: true });
  };

  // A sideways trackpad swipe switches cards here, so turn off the browser's swipe-to-go-back on this page
  // (with nothing to scroll sideways, every horizontal swipe would otherwise count as back / forward).
  useEffect(() => {
    const root = document.documentElement, prev = root.style.overscrollBehaviorX;
    root.style.overscrollBehaviorX = 'none';
    document.body.style.overscrollBehaviorX = 'none';
    return () => { root.style.overscrollBehaviorX = prev; document.body.style.overscrollBehaviorX = ''; };
  }, []);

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
      // Docking: --q goes 0 -> 1 as the card stack rises from DOCK_FROM px below the top to DOCK_TO.
      const stack = viewportRef.current;
      if (stack) {
        const top = stack.getBoundingClientRect().top;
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

  // Arriving on a link to a day or the filter (or from an old /games URL or the site header): skip the hero
  // and go to the games once they have loaded, when the page is long enough to scroll there. A linked game
  // (?game=) scrolls its own row into view instead.
  const pendingScroll = useRef(
    !params.has('game') &&
    (params.has('date') || params.has('filter') || toModels || !!(location.state as { toGames?: boolean } | null)?.toGames),
  );
  const onSlateLoaded = () => {
    if (!pendingScroll.current) return;
    pendingScroll.current = false;
    const vp = viewportRef.current;
    if (vp) window.scrollTo({ top: window.scrollY + vp.getBoundingClientRect().top - BAR_H - 12 });
  };

  const scrollDown = () => sectionRef.current?.scrollIntoView({ behavior: 'smooth' });
  // After a swap deep in a long list, bring the top of the stack (the new front card) into view.
  const onSwap = (t: Tab) => {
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
          <span aria-hidden="true" />
          <button className="lp-bar-title" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="weightroom.io, back to top">
            <picture className="lp-bar-logo">
              <source srcSet="/logo.png" media="(prefers-reduced-motion: reduce)" />
              <img src="/logo-lift.gif" alt="" width={34} height={34} />
            </picture>
            <span>weightroom.io</span>
          </button>
          <div className="lp-bar-right">
            <AccountButton />
          </div>
        </div>
      </header>

      <section className="lp-launch" ref={sectionRef} aria-label="Games and models">
        <div className="lp-inner">
          <div className="reveal" style={{ '--d': '120ms' } as React.CSSProperties}>
            <CardStack front={tab} onSwap={onSwap} stackRef={viewportRef} cards={{
              games: (
                <SlatePanel day={day} today={today} topOnly={topOnly} openId={openId}
                  onDay={(d) => setParam('date', d === today ? null : d, true)}
                  onFilter={(top) => setParam('filter', top ? 'top25' : null)}
                  onToggle={(id) => setParam('game', openId === id ? null : id)}
                  onLoaded={onSlateLoaded} />
              ),
              models: <ModelsPanel day={day} today={today} onDay={(d) => setParam('date', d === today ? null : d, true)} />,
            }} />
          </div>
        </div>
        <footer className="lp-footer">Data: KenPom ratings and lines from eight sportsbooks, updated every 15 minutes. For entertainment.</footer>
      </section>
    </div>
  );
};

export default LandingPage;
