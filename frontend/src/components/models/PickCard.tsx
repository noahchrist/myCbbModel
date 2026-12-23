import { fmtPrice } from '../../lib/api';
import type { Pick } from '../../lib/models';
import { pct, pts, signedPct, tone, units } from '../../lib/models';
import PickRow from './PickRow';

/** What the model expects: "Texas A&M by 23.8" (spreads; model_value = home - away) or "Total 148.3". */
const modelCall = (p: Pick) => {
  if (p.bet_type === 'total') return `Total ${p.model_value.toFixed(1)}`;
  if (Math.abs(p.model_value) < 0.05) return 'Even game';
  const team = p.model_value > 0 ? p.home_short : p.away_short;
  return `${team} by ${Math.abs(p.model_value).toFixed(1)}`;
};

/**
 * One of a model's picks. Open: odds and stake (the units won or lost once settled), the model's call and its
 * chance, then EV and CLV ("TBD" until the game has a closing line).
 */
const PickCard = ({ p, open, onToggle }: { p: Pick; open: boolean; onToggle: () => void }) => (
  <PickRow p={p} ev={p.ev} showPrice open={open} onToggle={onToggle}>
    <dl className="mp-nums">
      <div><dt>Odds</dt><dd>{fmtPrice(p.price)}</dd></div>
      {p.result
        ? <div><dt>Result</dt><dd className={tone(p.units)}>{units(p.units, 2)}</dd></div>
        : <div><dt>Stake</dt><dd>{p.stake.toFixed(2)}u</dd></div>}
      <div><dt>Model</dt><dd className="mp-call">{modelCall(p)}</dd></div>
      <div><dt>{p.bet_type === 'spread' ? 'Chance to cover' : 'Chance to hit'}</dt><dd>{pct(p.model_prob)}</dd></div>
      <div><dt>EV</dt><dd className={tone(p.ev)}>{signedPct(p.ev)}</dd></div>
      <div><dt>CLV</dt><dd className={tone(p.clv_pts)}>{p.clv_pts !== null ? `${pts(p.clv_pts)} pts` : p.result ? '–' : 'TBD'}</dd></div>
    </dl>
  </PickRow>
);

export default PickCard;
