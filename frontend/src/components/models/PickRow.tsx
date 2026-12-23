import { fmtPrice } from '../../lib/api';
import { formatTime } from '../../lib/time';
import type { CommunityPick, Pick } from '../../lib/models';
import { signedPct, tone } from '../../lib/models';

/** Full text, with the short one swapped in on phones and tablets, 1024 px and below (CSS). */
const Fit = ({ long, short }: { long: string; short: string }) =>
  long === short ? <>{long}</> : <><span className="t-long">{long}</span><span className="t-short">{short}</span></>;

/**
 * One pick, the same row for a model's picks and Community Picks: the pick, the game in small text under it,
 * and its EV at the right. Phones drop the EV (and `showPrice`'s odds): they're in the opened part, `children`,
 * which should repeat them. A settled pick is tinted green / red.
 */
const PickRow = ({ p, ev, showPrice, open, onToggle, children }: {
  p: Pick | CommunityPick; ev: number; showPrice?: boolean; open: boolean; onToggle: () => void; children: React.ReactNode;
}) => {
  const scored = p.home_score !== null && p.away_score !== null;
  return (
    <li className={`pk ${p.result ? `res-${p.result}` : ''} ${open ? 'open' : ''}`}>
      <button className="pk-main" onClick={onToggle} aria-expanded={open}>
        <span className="pk-text">
          <span className="pk-name"><Fit long={p.pick} short={p.pick_short} />{showPrice && <span className="pk-price"> ({fmtPrice(p.price)})</span>}</span>
          <span className="pk-game">
            {!scored && <>{formatTime(p.commence_time)} · </>}
            <Fit long={p.away_team} short={p.away_short} />{scored ? ` ${p.away_score}` : ''} @ <Fit long={p.home_team} short={p.home_short} />{scored ? ` ${p.home_score}` : ''}
            {p.result === 'push' && ' · Push'}{p.result === 'void' && ' · No result'}
          </span>
        </span>
        <span className={`pk-ev ${tone(ev)}`}>{signedPct(ev)} EV</span>
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </button>
      {open && <div className="pk-more">{children}</div>}
    </li>
  );
};

export default PickRow;
