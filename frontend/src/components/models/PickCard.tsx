import { fmtPrice } from '../../lib/api';
import { formatDateTime } from '../../lib/time';
import type { Pick } from '../../lib/models';
import { impliedProb, ordinal, pct, pts, signedPct, tone, units } from '../../lib/models';

const STAT_LABEL: Record<string, string> = {
  adjOffEff: 'adj. offense', adjDefEff: 'adj. defense', adjTempo: 'tempo', threesPct: '3-pt %',
  ftRate: 'FT rate', defEffFgPct: 'opp. eFG%', blockPct: 'block %', offRebPct: 'off. reb. %',
  trnvrPct: 'turnover %', expRtg: 'experience',
};

export interface CatItem {
  cat: string;
  label: string;
  pts: number;
  boosted?: boolean;
  stat?: string;
  home_rank?: number;
  away_rank?: number;
  note?: string;
}

/** The categories behind a pick: points each one adds toward it, and the two teams' ranks on its lead stat. */
export const CategoryBars = ({ items, home, away }: { items: CatItem[]; home: string; away: string }) => {
  if (!items.length) return <p className="mp-dim">No single category stood out.</p>;
  const max = Math.max(...items.map(i => i.pts), 1);
  return (
    <ul className="mp-cats">
      {items.map(i => (
        <li key={i.cat}>
          <span className="mp-cat-label">
            {i.label}
            {i.boosted && <span className="mp-boost" title="Your slider for this category is above neutral"> ↑ your slider</span>}
          </span>
          <span className="mp-cat-bar" aria-hidden><span style={{ width: `${Math.max(4, (i.pts / max) * 100)}%` }} /></span>
          <span className="mp-cat-pts">{pts(i.pts)} pts{i.note ? ` ${i.note}` : ''}</span>
          {i.home_rank !== undefined && i.away_rank !== undefined && (
            <span className="mp-cat-ranks">
              {STAT_LABEL[i.stat ?? ''] ?? i.stat}: {away} {ordinal(i.away_rank)}, {home} {ordinal(i.home_rank)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
};

const RESULT = { win: 'Win', loss: 'Loss', push: 'Push', void: 'No result' } as const;

export const ResultTag = ({ result }: { result: 'win' | 'loss' | 'push' | 'void' | null }) => (
  <span className={`cp-result ${result ?? 'pending'}`}>{result ? RESULT[result] : 'Pending'}</span>
);

const shortName = (team: string) => team.split(' ').slice(0, -1).join(' ') || team;

/** One pick: the line and what the market implies, our probability, EV and stake, and why. */
const PickCard = ({ p }: { p: Pick }) => {
  const scored = p.home_score !== null && p.away_score !== null;
  return (
    <article className="mp-pick">
      <header className="mp-pick-head">
        <div>
          <h4 className="mp-pick-name">{p.pick} <span className="mp-dim">({fmtPrice(p.price)})</span></h4>
          <p className="mp-dim">
            {p.away_team}{scored ? ` ${p.away_score}` : ''} @ {p.home_team}{scored ? ` ${p.home_score}` : ''}
            {' · '}{formatDateTime(p.commence_time)}
          </p>
        </div>
        <ResultTag result={p.result} />
      </header>
      <dl className="mp-nums">
        <div><dt>Line implies</dt><dd>{pct(impliedProb(p.price))}<small> ({pct(p.market_prob)} no-vig)</small></dd></div>
        <div><dt>Our chance</dt><dd>{pct(p.model_prob)}</dd></div>
        <div><dt>EV</dt><dd className={tone(p.ev)}>{signedPct(p.ev)}</dd></div>
        <div><dt>Stake</dt><dd>{p.stake.toFixed(2)}u</dd></div>
        <div><dt>Model</dt><dd>{p.bet_type === 'total' ? p.model_value.toFixed(1) : `${shortName(p.home_team)} ${pts(p.model_value)}`}</dd></div>
      </dl>
      <h5 className="mp-sub">What stood out</h5>
      <CategoryBars items={p.explain} home={shortName(p.home_team)} away={shortName(p.away_team)} />
      {(p.close_line !== null || p.result) && (
        <p className="mp-pick-foot">
          {p.close_line !== null && <>Closed {p.bet_type === 'total' ? p.close_line : pts(p.close_line)} · CLV <b className={tone(p.clv_pts)}>{pts(p.clv_pts)} pts</b></>}
          {p.result && <> · <b className={tone(p.units)}>{units(p.units, 2)}</b></>}
        </p>
      )}
    </article>
  );
};

export default PickCard;
