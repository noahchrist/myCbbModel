import type { KenpomStat, StatCell, RecordBlock } from '../../lib/api';
import { fmtSigned, fmtNum } from '../../lib/api';

/** Diverging shade: red below the league median, green above, neutral at the middle. */
const shade = (cell: StatCell | null, direction: number) => {
  if (!cell || direction === 0) return undefined;
  const d = (cell.pct - 50) / 50; // -1 worst .. +1 best
  const a = Math.min(Math.abs(d), 1) * 0.42;
  return d >= 0 ? `rgba(30, 122, 76, ${a.toFixed(3)})` : `rgba(192, 57, 43, ${a.toFixed(3)})`;
};

const fmtStat = (key: string, v: number) => {
  if (key === 'adjEM') return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
  return v.toFixed(1);
};

const Cell = ({ cell, stat }: { cell: StatCell | null; stat: KenpomStat }) => (
  <td className="kp-cell" style={{ background: shade(cell, stat.direction) }}
    title={cell ? `${Math.round(cell.pct)}th percentile` : undefined}>
    {cell ? (
      <>
        <span className="kp-val">{fmtStat(stat.key, cell.value)}</span>
        <span className="kp-rank">#{cell.rank}</span>
      </>
    ) : '–'}
  </td>
);

export const KenpomTable = ({ stats, awayName, homeName, nTeams, snapshot }: {
  stats: KenpomStat[]; awayName: string; homeName: string; nTeams: number; snapshot: string | null;
}) => {
  const groups = [...new Set(stats.map(s => s.group))];
  return (
    <div className="table-wrap">
      <table className="cmp-table">
        <thead>
          <tr><th className="team-col away">{awayName}</th><th /><th className="team-col home">{homeName}</th></tr>
        </thead>
        {groups.map(g => (
          <tbody key={g}>
            <tr className="group-row"><td colSpan={3}>{g}</td></tr>
            {stats.filter(s => s.group === g).map(s => (
              <tr key={s.key}>
                <Cell cell={s.away} stat={s} />
                <th scope="row" className="stat-name">
                  {s.label}{s.direction === -1 && <span className="lower" aria-label="lower is better"> ↓</span>}
                </th>
                <Cell cell={s.home} stat={s} />
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="table-note">
        KenPom as of the morning of the game{snapshot ? ` (${snapshot})` : ''}. # = rank of {nTeams};
        green = better than the league median, red = worse; ↓ = lower is better. Tempo is not shaded.
      </p>
    </div>
  );
};

const rec = (a: number, b: number, p: number) => `${a}–${b}${p ? `–${p}` : ''}`;
const pctOf = (a: number, b: number) => (a + b ? `${Math.round((100 * a) / (a + b))}%` : '');

export const RecordsTable = ({ away, home, awayName, homeName }: {
  away: { season: RecordBlock; last10: RecordBlock };
  home: { season: RecordBlock; last10: RecordBlock };
  awayName: string; homeName: string;
}) => {
  const rows: [string, (r: RecordBlock) => React.ReactNode][] = [
    ['Record', r => `${r.wins}–${r.losses}`],
    ['Against the spread', r => <>{rec(r.ats.W, r.ats.L, r.ats.P)} <span className="muted">{pctOf(r.ats.W, r.ats.L)}</span></>],
    ['Avg. margin', r => fmtSigned(r.avg_margin)],
    ['Avg. margin vs spread', r => fmtSigned(r.avg_cover_margin)],
    ['Over / under', r => <>{rec(r.ou.O, r.ou.U, r.ou.P)} <span className="muted">{pctOf(r.ou.O, r.ou.U)} over</span></>],
    ['Points for / against', r => `${fmtNum(r.avg_pts)} / ${fmtNum(r.avg_opp_pts)}`],
    ['Avg. total', r => fmtNum(r.avg_total)],
    ['Avg. total vs line', r => fmtSigned(r.avg_total_vs_line)],
  ];
  return (
    <div className="table-wrap">
      <table className="cmp-table records">
        <thead>
          <tr>
            <th rowSpan={2} />
            <th colSpan={2} className="team-col away">{awayName}</th>
            <th colSpan={2} className="team-col home">{homeName}</th>
          </tr>
          <tr className="sub">
            <th>Season</th><th>Last 10</th><th>Season</th><th>Last 10</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, f]) => (
            <tr key={label}>
              <th scope="row" className="stat-name left">{label}</th>
              <td>{f(away.season)}</td><td>{f(away.last10)}</td>
              <td>{f(home.season)}</td><td>{f(home.last10)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="table-note">
        Games with a betting line only (games against non-D1 teams are not included).
        Lines are the consensus closing line (the number most of our books closed on).
      </p>
    </div>
  );
};
