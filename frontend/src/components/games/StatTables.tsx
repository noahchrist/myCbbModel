import type { KenpomStat, StatCell, RecordBlock } from '../../lib/api';
import { fmtSigned, fmtNum, ordinal } from '../../lib/api';

/** Diverging shade: red below the league median, green above, neutral at the middle. */
const shade = (cell: StatCell | null, direction: number) => {
  if (!cell || direction === 0) return undefined;
  const d = (cell.pct - 50) / 50; // -1 worst .. +1 best
  const a = Math.min(Math.abs(d), 1) * 0.42;
  return d >= 0 ? `rgba(30, 122, 76, ${a.toFixed(3)})` : `rgba(192, 57, 43, ${a.toFixed(3)})`;
};

const fmtStat = (key: string, v: number) => {
  if (key === 'adjEM') return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
  if (key === 'aplOff' || key === 'aplDef') return `${v.toFixed(1)}s`;
  if (key === 'effHeight') return `${v > 0 ? '+' : ''}${v.toFixed(1)}"`;
  if (key === 'expRtg') return `${v.toFixed(2)} yr`;
  return v.toFixed(1);
};

const Cell = ({ cell, stat }: { cell: StatCell | null; stat: KenpomStat }) => (
  <td className="kp-cell" style={{ background: shade(cell, stat.direction) }}
    title={cell ? `${ordinal(Math.round(cell.pct))} percentile` : undefined}>
    {cell ? (
      <>
        <span className="kp-val">{fmtStat(stat.key, cell.value)}</span>
        <span className="kp-rank">#{cell.rank}</span>
      </>
    ) : '–'}
  </td>
);

export const KenpomTable = ({ stats, awayName, homeName }: {
  stats: KenpomStat[]; awayName: string; homeName: string;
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
    </div>
  );
};

const rec = (a: number, b: number, p: number) => `${a}–${b}${p ? `–${p}` : ''}`;

type RecCell = { text: React.ReactNode; bg?: string; title?: string };

/** A value with its league rank; shaded like the KenPom cells when the stat has a better direction. */
const ranked = (text: string, r: { rank: number; pct: number } | null, direction: number): RecCell => ({
  text: <>{text}{r && <span className="kp-rank">#{r.rank}</span>}</>,
  bg: r ? shade({ value: 0, rank: r.rank, pct: r.pct }, direction) : undefined,
  title: r ? `${ordinal(Math.round(r.pct))} percentile` : undefined,
});

export const RecordsTable = ({ away, home, awayName, homeName }: {
  away: { season: RecordBlock; last10: RecordBlock };
  home: { season: RecordBlock; last10: RecordBlock };
  awayName: string; homeName: string;
}) => {
  const rows: [string, (r: RecordBlock) => RecCell][] = [
    ['Record', r => ({ text: `${r.wins}–${r.losses}` })],
    ['Against the spread', r => ({ text: rec(r.ats.W, r.ats.L, r.ats.P) })],
    ['Avg. margin', r => ({ text: fmtSigned(r.avg_margin) })],
    ['Avg. margin vs spread', r => ranked(fmtSigned(r.avg_cover_margin), r.avg_cover_margin_rank, 1)],
    ['Over / under', r => ({ text: rec(r.ou.O, r.ou.U, r.ou.P) })],
    ['Avg. total', r => ({ text: fmtNum(r.avg_total) })],
    ['Avg. total vs line', r => ranked(fmtSigned(r.avg_total_vs_line), r.avg_total_vs_line_rank, 0)],
  ];
  const td = (c: RecCell) => <td style={{ background: c.bg }} title={c.title}>{c.text}</td>;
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
              {td(f(away.season))}{td(f(away.last10))}
              {td(f(home.season))}{td(f(home.last10))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
