import type { Stats } from '../../lib/models';
import { pct, pts, tone, units } from '../../lib/models';

const winPct = (s: Stats) => (s.wins + s.losses ? s.wins / (s.wins + s.losses) : null);

/** A model's season in six tiles, the same values on every model card and the model's page:
 *  Record (win %) · ROI · CLV · Units bet · Units won · Beat close. `row` = one row of six (wide
 *  layouts: a model's page; three a row on phones), otherwise two rows of three. `brief` = only the
 *  first three (My Models, next to the bankroll chart). */
const StatTiles = ({ s, row = false, brief = false }: { s: Stats; row?: boolean; brief?: boolean }) => (
  <dl className={`mp-tiles am-tiles ${row ? 'am-tiles-row' : ''}`}>
    <div><dt>Record</dt><dd>{s.wins}-{s.losses}{s.pushes ? `-${s.pushes}` : ''} <span className="am-sub">{pct(winPct(s))}</span></dd></div>
    <div><dt>ROI</dt><dd className={`am-roi ${tone(s.roi)}`}>{pct(s.roi)}</dd></div>
    <div><dt>CLV</dt><dd className={tone(s.clv_pts)}>{s.clv_pts === null ? '–' : pts(s.clv_pts, 2)}</dd></div>
    {!brief && <>
      <div><dt>Units bet</dt><dd>{s.staked.toFixed(1)}u</dd></div>
      <div><dt>Units won</dt><dd className={tone(s.units)}>{units(s.units, 2)}</dd></div>
      <div><dt>Beat close</dt><dd>{pct(s.beat_close, 0)}</dd></div>
    </>}
  </dl>
);

export default StatTiles;
