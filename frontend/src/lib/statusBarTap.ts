/**
 * iPhone / iPad: a tap on the status bar (the very top of the screen) scrolls the page to 0. The browser sends no
 * event for it and it can't be turned off, but it is recognisable: the page starts gliding up, over several
 * frames, with no touch, click, wheel or key just before. `onTap` is called with the scroll position it started
 * from, and can take over with its own scroll (a scroll from script ends the browser's).
 */
const INPUT_MS = 500;  // a scroll starting this soon after an input belongs to that input (a button, a flick)
const REST_MS = 400;   // no scrolling for this long = at rest, so a hiccup in a flick's coasting isn't a new scroll
const MIN_STEPS = 3, MIN_PX = 24; // a jump (a script's scroll, the page getting shorter) is a single step

export const watchStatusBarTap = (onTap: (from: number) => void): (() => void) => {
  if (!CSS.supports('-webkit-touch-callout', 'none')) return () => {}; // only WebKit on iOS / iPadOS has it

  let touching = false, inputAt = -Infinity;
  let y = window.scrollY, at = -Infinity, dir = 0;
  let from = 0, steps = 0, candidate = false; // the current upward run

  const onInput = (e: Event) => {
    if (e.type.startsWith('touch')) touching = (e as TouchEvent).touches.length > 0;
    inputAt = performance.now();
    candidate = false;
  };
  const onScroll = () => {
    const now = performance.now(), prev = y, d = Math.sign(window.scrollY - prev);
    y = window.scrollY;
    if (!d) return;
    const rested = now - at > REST_MS;
    // A coasting page that turns round by itself: also a tap, unless it is bouncing back from the bottom.
    const turned = d < 0 && dir > 0 && prev < document.documentElement.scrollHeight - window.innerHeight - 2;
    if (d > 0) candidate = false;
    else if (rested || turned) {
      candidate = !touching && now - inputAt > INPUT_MS;
      from = prev; steps = 0;
    }
    at = now; dir = d;
    if (candidate && ++steps >= MIN_STEPS && from - y >= MIN_PX) { candidate = false; onTap(from); }
  };

  const inputs = ['touchstart', 'touchend', 'touchcancel', 'click', 'wheel', 'keydown'];
  const opts = { passive: true, capture: true };
  inputs.forEach((ev) => window.addEventListener(ev, onInput, opts));
  window.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    inputs.forEach((ev) => window.removeEventListener(ev, onInput, opts));
    window.removeEventListener('scroll', onScroll);
  };
};
