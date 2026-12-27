import { useEffect, useState } from 'react';
import { getJSON } from '../lib/api';
import type { CommunityDay, CommunityPick } from '../lib/models';
import { signedPct } from '../lib/models';

const ROLL_MS = 2800;
const NARROW = '(max-width: 720px)';
const PX_PER_S = 60;   // side-to-side ticker speed

const useNarrow = () => {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const mq = window.matchMedia(NARROW), on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
};

/** One pick: the pick itself blurred (letters you can see but not read), its +EV in green. */
const Item = ({ p, short }: { p: CommunityPick; short?: boolean }) => (
  <span className="lp-ticker-item">
    {/* blurred, so on phones a shortened string looks the same and leaves room for the EV */}
    <span className="lp-ticker-pick">{short ? p.pick.slice(0, 12) : p.pick}</span>
    <span className="lp-ticker-ev">{signedPct(p.consensus_ev)} EV</span>
  </span>
);

/**
 * Landing hero teaser: "Community picks:" then today's picks, the pick blurred and only its +EV readable, so the
 * way to see it is to scroll down into the app. Wide screens: a side-to-side ticker; phones: a vertical roller,
 * one pick at a time. Shows the games that haven't tipped yet (or all of today's if every game has started);
 * hidden if there are none.
 */
const HeroTicker = ({ today, onOpen }: { today: string; onOpen: () => void }) => {
  const [picks, setPicks] = useState<CommunityPick[]>([]);
  const [i, setI] = useState(0);
  const [snap, setSnap] = useState(false);
  const narrow = useNarrow();

  useEffect(() => {
    const ctl = new AbortController();
    getJSON<CommunityDay>(`/community-picks/${today}`, ctl.signal)
      .then((d) => {
        const now = Date.now();
        const upcoming = d.picks.filter((p) => new Date(p.commence_time).getTime() > now);
        setPicks(upcoming.length ? upcoming : d.picks);
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [today]);

  // Vertical roll: a column of every pick (the first repeated at the end) slides up one line at a time; after the
  // repeat it jumps back to the top with no transition, so the loop looks endless.
  useEffect(() => {
    if (!narrow || picks.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Past the repeated first pick (a transition that never ended, e.g. in a background tab): jump back to the top.
    const t = window.setInterval(() => setI((x) => {
      if (x >= picks.length) { setSnap(true); return 0; }
      setSnap(false);
      return x + 1;
    }), ROLL_MS);
    return () => window.clearInterval(t);
  }, [narrow, picks.length]);
  const onRolled = () => { if (i >= picks.length) { setSnap(true); setI(0); } };

  if (!picks.length) return null;
  const column = picks.length > 1 ? [...picks, picks[0]] : picks;

  return (
    <button className={`lp-ticker ${narrow ? 'vertical' : 'marquee'}`} onClick={onOpen} aria-label="See today's community picks">
      <span className="lp-ticker-label"><span className="lp-ticker-dot" aria-hidden="true" />Community picks:</span>
      {narrow ? (
        <span className="lp-ticker-roll" aria-hidden="true">
          <span className={`lp-ticker-col ${snap ? 'snap' : ''}`} style={{ transform: `translateY(${-i * 100 / column.length}%)` }}
            onTransitionEnd={onRolled}>
            {column.map((p, k) => <Item key={k} p={p} short />)}
          </span>
        </span>
      ) : (
        <span className="lp-ticker-track" aria-hidden="true">
          {/* the list twice over, sliding left by one copy's width, so it loops seamlessly */}
          <span className="lp-ticker-run" style={{ animationDuration: `${Math.max(20, picks.length * 260 / PX_PER_S)}s` }}>
            {[0, 1].map((c) => <span key={c} className="lp-ticker-copy">{picks.map((p, k) => <Item key={k} p={p} />)}</span>)}
          </span>
        </span>
      )}
    </button>
  );
};

export default HeroTicker;
