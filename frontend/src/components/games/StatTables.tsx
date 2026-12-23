import { useState } from 'react';
import Switch from './Switch';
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

const rec = (a: number, b: number, p: number) => `${a}–${b}${p ? `–${p}` : ''}`;

type RecCell = { text: React.ReactNode; bg?: string; title?: string };

/** A value with its league rank; shaded like the KenPom cells when the stat has a better direction. */
const ranked = (text: string, r: { rank: number; pct: number } | null, direction: number): RecCell => ({
  text: <><span className="kp-val">{text}</span>{r && <span className="kp-rank">#{r.rank}</span>}</>,
  bg: r ? shade({ value: 0, rank: r.rank, pct: r.pct }, direction) : undefined,
  title: r ? `${ordinal(Math.round(r.pct))} percentile` : undefined,
});

type Records = { season: RecordBlock; last10: RecordBlock };

const RecTd = ({ c }: { c: RecCell }) => (
  <td className="kp-cell" style={{ background: c.bg }} title={c.title}>{c.text}</td>
);

/** One table: results (season or last 10, switched in place) then the KenPom stats.
 *  Values sit left (away) and right (home), the descriptor in the middle. */
type Line = { text: string; hit: boolean } | null;
const LineTag = ({ line }: { line: Line }) =>
  line && <span className={`cmp-line ${line.hit ? 'hit' : ''}`}>{line.text}</span>;

export const CompareTable = ({ stats, away, home, awayName, homeName, awayLine = null, homeLine = null }: {
  stats: KenpomStat[]; away: Records; home: Records; awayName: string; homeName: string;
  /** "(-28.5)" / "(O/U 154.5)" on its own row under the name, shown on phones only */
  awayLine?: Line; homeLine?: Line;
}) => {
  const [win, setWin] = useState<'season' | 'last10'>('season');
  const v = (t: string) => <span className="kp-val">{t}</span>;
  const recRows: [string, (r: RecordBlock) => RecCell][] = [
    ['record', r => ({ text: v(`${r.wins}–${r.losses}`) })],
    ['vs. spread', r => ({ text: v(rec(r.ats.W, r.ats.L, r.ats.P)) })],
    ['avg. margin', r => ({ text: v(fmtSigned(r.avg_margin)) })],
    ['avg. margin vs. spread', r => ranked(fmtSigned(r.avg_cover_margin), r.avg_cover_margin_rank, 1)],
    ['vs. O/U', r => ({ text: v(rec(r.ou.O, r.ou.U, r.ou.P)) })],
    ['avg. total', r => ({ text: v(fmtNum(r.avg_total)) })],
    ['avg. total vs. O/U', r => ranked(fmtSigned(r.avg_total_vs_line), r.avg_total_vs_line_rank, 1)],
  ];
  const groups = [...new Set(stats.map(s => s.group))];
  return (
    <div className="cmp">
      <div className="cmp-top">
        <span className="cmp-name away">{awayName}<LineTag line={awayLine} /></span>
        <span className="cmp-name home">{homeName}<LineTag line={homeLine} /></span>
      </div>
      <div className="table-wrap">
        <table className="cmp-table">
          <tbody>
            <tr className="group-row window-row"><td colSpan={3}><span className="group-label">
              <Switch small label="Results window" value={win} onChange={setWin}
                options={[['season', 'Season'], ['last10', 'L10']]} /></span></td></tr>
            {recRows.map(([label, f]) => (
              <tr key={label}>
                <RecTd c={f(away[win])} />
                <th scope="row" className="stat-name">{label}</th>
                <RecTd c={f(home[win])} />
              </tr>
            ))}
          </tbody>
          {groups.map(g => (
            <tbody key={g}>
              <tr className="group-row"><td colSpan={3}>{g}</td></tr>
              {stats.filter(s => s.group === g).map(s => (
                <tr key={s.key}>
                  <Cell cell={s.away} stat={s} />
                  <th scope="row" className="stat-name">{s.label}</th>
                  <Cell cell={s.home} stat={s} />
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
};
