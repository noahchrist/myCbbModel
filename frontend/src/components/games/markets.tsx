import type { GameSummary } from '../../lib/api';
import { fmtSpread, fmtNum } from '../../lib/api';

/** Total text: the long form, with the short one swapped in on phones (CSS). */
export const TotalText = ({ long, short }: { long: string; short: string }) =>
  long === short ? <>{long}</> : <><span className="t-long">{long}</span><span className="t-short">{short}</span></>;

/** The line and total as shown for a game. Before the result: the spread on the favourite ("-3.5") and
    "O/U 141.5". Once final: the spread on the team that covered, with its own sign, and "Over" / "Under", both
    flagged as hits (green). A push keeps the pre-game look. `side` is null for a pick'em / no spread. */
export const markets = (g: GameSummary) => {
  const final = g.status === 'final' && g.result;
  const cover = final && (g.result!.cover === 'home' || g.result!.cover === 'away') ? g.result!.cover as 'home' | 'away' : null;
  const ou = final && (g.result!.ou === 'over' || g.result!.ou === 'under') ? g.result!.ou : null;
  let side: 'away' | 'home' | null = null, spread = '';
  if (g.spread !== null) {
    if (cover) { side = cover; spread = fmtSpread(cover === 'home' ? g.spread : -g.spread); }
    else if (g.spread === 0) spread = 'PK';
    else { side = g.spread < 0 ? 'home' : 'away'; spread = fmtSpread(-Math.abs(g.spread)); }
  }
  const total = g.total === null ? '' : `${ou === 'over' ? 'Over' : ou === 'under' ? 'Under' : 'O/U'} ${fmtNum(g.total)}`;
  // phones: "o151.5" / "u151.5" once final
  const totalShort = g.total === null ? '' : ou ? `${ou[0]}${fmtNum(g.total)}` : total;
  return { side, spread, spreadHit: !!cover, total, totalShort, totalHit: !!ou };
};
