import { fmtPrice } from '../../lib/api';
import { formatTime } from '../../lib/time';
import type { Pick } from '../../lib/models';
import { impliedProb, pct, pts, signedPct, tone, units } from '../../lib/models';

/** What the model expects: "Texas A&M by 23.8" (spreads; model_value = home - away) or "Total 148.3". */
const modelCall = (p: Pick) => {
  if (p.bet_type === 'total') return `Total ${p.model_value.toFixed(1)}`;
  if (Math.abs(p.model_value) < 0.05) return 'Even game';
  const team = p.model_value > 0 ? p.home_short : p.away_short;
  return `${team} by ${Math.abs(p.model_value).toFixed(1)}`;
};

/**
 * One pick. Collapsed: the game, the pick and its value (EV) on the right. Open: what the model
 * expects, its chance of the pick hitting vs what the line implies, how far the model is from the
 * line, the stake, and how it closed (CLV) / paid. A finished pick is tinted green / red (push and
 * no-result say so in words).
 */
const PickCard = ({ p, open, onToggle }: { p: Pick; open: boolean; onToggle: () => void }) => {
  const scored = p.home_score !== null && p.away_score !== null;
  const spread = p.bet_type === 'spread';
  return (
    <li className={`mp-pick ${p.result ? `res-${p.result}` : ''} ${open ? 'open' : ''}`}>
      <button className="mp-pick-main" onClick={onToggle} aria-expanded={open}>
        <span className="mp-pick-top">
          <span className="mp-pick-game">
            {!scored && <>{formatTime(p.commence_time)} · </>}{p.away_team}{scored ? ` ${p.away_score}` : ''}
            {' '}<span className="sp-at">@</span> {p.home_team}{scored ? ` ${p.home_score}` : ''}
            {(p.result === 'push' || p.result === 'void') && <span className="mp-pick-tag">{p.result === 'push' ? 'Push' : 'No result'}</span>}
          </span>
          <span className="mp-pick-name">{p.pick} <span className="mp-dim">({fmtPrice(p.price)})</span></span>
          <span className="cp-ev mp-pick-ev">{signedPct(p.ev)} EV</span>
        </span>
        <span className="sp-chevron" aria-hidden><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      </button>
      {open && (
        <div className="mp-pick-more">
          <dl className="mp-nums">
            <div><dt>Model</dt><dd>{modelCall(p)}</dd></div>
            <div>
              <dt>{spread ? 'Chance to cover' : 'Chance to hit'}</dt>
              <dd>{pct(p.model_prob)}<small> vs {pct(impliedProb(p.price))} line</small></dd>
            </div>
            <div><dt>Edge on the line</dt><dd className={tone(p.edge)}>{pts(p.edge, 1)} pts</dd></div>
            <div><dt>Stake</dt><dd>{p.stake.toFixed(2)}u</dd></div>
          </dl>
          <p className="mp-pick-foot">
            {p.close_line !== null
              ? <>Closed {p.bet_type === 'total' ? p.close_line : pts(p.close_line)} · CLV <b className={tone(p.clv_pts)}>{pts(p.clv_pts)} pts</b></>
              : 'Closing line and CLV once the game tips.'}
            {p.result && p.result !== 'void' && <> · <b className={tone(p.units)}>{units(p.units, 2)}</b></>}
          </p>
        </div>
      )}
    </li>
  );
};

export default PickCard;
