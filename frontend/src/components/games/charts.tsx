import { useState } from 'react';
import {
  ResponsiveContainer, ComposedChart, LineChart, Bar, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ReferenceLine,
} from 'recharts';
import type { LogEntry, MovementPoint } from '../../lib/api';
import { fmtSpread, fmtSigned } from '../../lib/api';
import { formatMonthDay, formatDateTime, formatDayShort, centralDay, TZ } from '../../lib/time';

// Series colours (mirrors the CSS variables; checked with the dataviz palette validator:
// away/home and FanDuel/DraftKings pairs pass colour-blind separation on white).
export const C = {
  away: '#E0703F',
  home: '#006B40',
  fanduel: '#2F6DB5',
  draftkings: '#B8860B',
  ink: '#2B2A28',
  fill: '#DCD4C7',
  grid: '#ECE6DC',
  axis: '#8A847A',
};

const axisProps = {
  tick: { fill: C.axis, fontSize: 11, fontFamily: 'inherit' },
  axisLine: { stroke: C.grid },
  tickLine: false,
} as const;

const TipBox = ({ children }: { children: React.ReactNode }) => (
  <div className="chart-tip">{children}</div>
);

const shortName = (s: string) => (s.length > 11 ? `${s.slice(0, 10)}…` : s);

/** X tick: game date (opponent is in the tooltip); the upcoming game reads "Next". */
const GameTick = (props: any) => {
  const { x, y, payload, data } = props;
  const row = data[payload.index];
  if (!row) return null;
  return (
    <g transform={`translate(${x},${y + 12})`}>
      <text textAnchor="middle" fill={row.upcoming ? C.ink : C.axis} fontSize={11} fontWeight={row.upcoming ? 700 : 400}>
        {row.dateLabel}
      </text>
    </g>
  );
};

/** Plain HTML legend (fixed order, text in text colour, swatch carries identity). */
export const ChartLegend = ({ items }: { items: { label: string; color: string; kind: 'box' | 'dot' | 'line' | 'dash' }[] }) => (
  <div className="chart-legend">
    {items.map(i => (
      <span key={i.label} className="cl-item">
        <span className={`cl-mark cl-${i.kind}`} style={i.kind === 'line' || i.kind === 'dash' ? { borderColor: i.color } : { background: i.color }} />
        {i.label}
      </span>
    ))}
  </div>
);

interface UpcomingInfo { date: string; opponent: string; home: boolean }

const gameRows = (entries: LogEntry[]) =>
  entries.map(e => ({
    ...e,
    dateLabel: formatMonthDay(e.game_date),
    oppLabel: `${e.home ? 'vs' : '@'} ${shortName(e.opponent)}`,
    upcoming: false,
  }));

const upcomingRow = (u: UpcomingInfo) => ({
  dateLabel: 'Next',
  oppLabel: `${u.home ? 'vs' : '@'} ${shortName(u.opponent)}`,
  upcoming: true,
  game_date: u.date,
  opponent: u.opponent,
  home: u.home,
});

const Empty = ({ text }: { text: string }) => <div className="chart-empty">{text}</div>;

// ------------------------------------------------------------------ points vs the total

/** Columns = games. Box = total points (team's share filled in the team colour, opponent's in
 *  neutral); the dark dots, joined by a line, are the over/under. The last column is the
 *  upcoming game's total. */
export const TotalsChart = ({ entries, color, upcoming, upcomingTotal }: {
  entries: LogEntry[]; color: string; upcoming: UpcomingInfo; upcomingTotal: number | null;
}) => {
  if (!entries.length) return <Empty text="No completed games yet" />;
  const data = [
    ...gameRows(entries).map(r => ({ ...r, teamPts: r.pts, oppPtsBar: r.opp_pts, line: r.line_total })),
    { ...upcomingRow(upcoming), line: upcomingTotal },
  ];
  const max = Math.max(...data.map(d => Math.max((d as any).total ?? 0, d.line ?? 0)));
  const top = Math.ceil((max + 5) / 40) * 40;
  return (
    <>
    <ChartLegend items={[
      { label: 'Points scored', color, kind: 'box' },
      { label: 'Opponent points', color: C.fill, kind: 'box' },
      { label: 'Over/under', color: C.ink, kind: 'dot' },
    ]} />
    <ResponsiveContainer width="100%" height={230}>
      <ComposedChart data={data} margin={{ top: 10, right: 8, bottom: 6, left: -8 }} barCategoryGap="22%">
        <CartesianGrid vertical={false} stroke={C.grid} />
        <XAxis dataKey="dateLabel" interval="preserveEnd" minTickGap={6} height={24} {...axisProps}
          tick={<GameTick data={data} />} />
        <YAxis {...axisProps} domain={[0, top]} ticks={Array.from({ length: top / 40 + 1 }, (_, i) => i * 40)} width={44} />
        <Tooltip cursor={{ fill: 'rgba(31,29,26,0.04)' }} content={({ active, payload }) => {
          if (!active || !payload?.length) return null;
          const r: any = payload[0].payload;
          if (r.upcoming) return (
            <TipBox><b>Next game</b> {r.oppLabel}<br />Total: {r.line ?? '–'}</TipBox>
          );
          return (
            <TipBox>
              <b>{formatDayShort(r.game_date)}</b> {r.oppLabel}<br />
              Score {r.pts}–{r.opp_pts} · total <b>{r.total}</b><br />
              Line {r.line_total ?? '–'}
              {r.ou && <> · <b>{r.ou === 'O' ? 'Over' : r.ou === 'U' ? 'Under' : 'Push'}</b> ({fmtSigned(r.total_vs_line)})</>}
            </TipBox>
          );
        }} />
        <Bar dataKey="teamPts" stackId="pts" fill={color} name="Points scored" isAnimationActive={false} />
        <Bar dataKey="oppPtsBar" stackId="pts" fill={C.fill} name="Opponent points" radius={[4, 4, 0, 0]}
          isAnimationActive={false} />
        <Line dataKey="line" name="Over/under" legendType="circle" stroke={C.ink} strokeWidth={2} connectNulls
          dot={(p: any) => p.value == null ? <g key={p.key} /> : (
            <circle key={p.key} cx={p.cx} cy={p.cy} r={p.payload.upcoming ? 5 : 4}
              fill={p.payload.upcoming ? '#fff' : C.ink} stroke={C.ink} strokeWidth={2} />
          )}
          activeDot={{ r: 6, stroke: '#fff', strokeWidth: 2, fill: C.ink }} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
    </>
  );
};

// ------------------------------------------------------------------ margin vs the spread

/** Two lines per team: the margin the spread expected (12 for a 12-point favourite) and the
 *  actual margin. The upcoming game's expected margin is the last point. */
export const AtsChart = ({ entries, color, upcoming, upcomingSpread }: {
  entries: LogEntry[]; color: string; upcoming: UpcomingInfo; upcomingSpread: number | null;
}) => {
  if (!entries.length) return <Empty text="No completed games yet" />;
  const data = [
    ...gameRows(entries).map(r => ({ ...r, expected: r.spread === null ? null : -r.spread, actual: r.margin })),
    { ...upcomingRow(upcoming), expected: upcomingSpread === null ? null : -upcomingSpread, actual: null },
  ];
  return (
    <>
    <ChartLegend items={[
      { label: 'Actual margin', color, kind: 'line' },
      { label: 'Spread (expected margin)', color: C.ink, kind: 'dash' },
    ]} />
    <ResponsiveContainer width="100%" height={230}>
      <LineChart data={data} margin={{ top: 10, right: 8, bottom: 6, left: -8 }}>
        <CartesianGrid vertical={false} stroke={C.grid} />
        <XAxis dataKey="dateLabel" interval="preserveEnd" minTickGap={6} height={24} padding={{ left: 14, right: 14 }} {...axisProps}
          tick={<GameTick data={data} />} />
        <YAxis {...axisProps} width={44} allowDecimals={false}
          domain={[(lo: number) => Math.floor(Math.min(lo, 0) / 10) * 10, (hi: number) => Math.ceil(Math.max(hi, 0) / 10) * 10]}
          tickFormatter={v => (v > 0 ? `+${v}` : `${v}`)} />
        <ReferenceLine y={0} stroke={C.axis} strokeDasharray="2 3" />
        <Tooltip content={({ active, payload }) => {
          if (!active || !payload?.length) return null;
          const r: any = payload[0].payload;
          if (r.upcoming) return (
            <TipBox><b>Next game</b> {r.oppLabel}<br />Spread {fmtSpread(upcomingSpread)} (expected margin {fmtSigned(r.expected)})</TipBox>
          );
          return (
            <TipBox>
              <b>{formatDayShort(r.game_date)}</b> {r.oppLabel}<br />
              Spread {fmtSpread(r.spread)} → expected {fmtSigned(r.expected)}<br />
              Result {r.pts}–{r.opp_pts} ({fmtSigned(r.margin, 0)})
              {r.ats && <> · <b>{r.ats === 'W' ? 'Covered' : r.ats === 'L' ? 'Did not cover' : 'Push'}</b> by {Math.abs(r.cover_margin)}</>}
            </TipBox>
          );
        }} />
        <Line dataKey="expected" name="Spread (expected margin)" stroke={C.ink} strokeWidth={2}
          strokeDasharray="5 4" connectNulls isAnimationActive={false}
          dot={(p: any) => p.value == null ? <g key={p.key} /> : (
            <circle key={p.key} cx={p.cx} cy={p.cy} r={4} fill={p.payload.upcoming ? '#fff' : C.ink}
              stroke={C.ink} strokeWidth={2} />
          )} />
        <Line dataKey="actual" name="Actual margin" stroke={color} strokeWidth={2} isAnimationActive={false}
          dot={{ r: 4, fill: color, stroke: '#fff', strokeWidth: 1.5 }} />
      </LineChart>
    </ResponsiveContainer>
    </>
  );
};

// ------------------------------------------------------------------ line movement

const timeTick = (ms: number) =>
  new Date(ms).toLocaleString('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric', hour: 'numeric' });

export const MovementChart = ({ points, homeName }: { points: MovementPoint[]; homeName: string }) => {
  const [market, setMarket] = useState<'spread' | 'total'>('spread');
  if (points.length < 2) return <Empty text="Not enough line history yet" />;
  const data = points.map(p => ({
    ...p,
    ms: Date.parse(p.t),
    fanduel: market === 'spread' ? p.fanduel_spread : p.fanduel_total,
    draftkings: market === 'spread' ? p.draftkings_spread : p.draftkings_total,
    mean: market === 'spread' ? p.mean_spread : p.mean_total,
  }));
  const vals = data.flatMap(d => [d.fanduel, d.draftkings, d.mean]).filter((v): v is number => v != null);
  const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
  const days = new Set(data.map(d => centralDay(d.t))).size;
  return (
    <div>
      <div className="seg" role="group" aria-label="Market">
        <button className={market === 'spread' ? 'on' : ''} onClick={() => setMarket('spread')}>Spread</button>
        <button className={market === 'total' ? 'on' : ''} onClick={() => setMarket('total')}>Total</button>
        <span className="seg-note">
          {market === 'spread' ? `${homeName} spread (negative = ${homeName} favored)` : 'Game total'}
        </span>
      </div>
      <ChartLegend items={[
        { label: 'FanDuel', color: C.fanduel, kind: 'line' },
        { label: 'DraftKings', color: C.draftkings, kind: 'line' },
        { label: 'Mean of all books', color: C.ink, kind: 'dash' },
      ]} />
      <ResponsiveContainer width="100%" height={250}>
        <LineChart data={data} margin={{ top: 10, right: 12, bottom: 4, left: -8 }}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="ms" type="number" scale="time" domain={['dataMin', 'dataMax']} {...axisProps}
            tickFormatter={days > 1 ? timeTick : (ms: number) =>
              new Date(ms).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric' })}
            minTickGap={40} />
          <YAxis {...axisProps} domain={[lo, hi]} allowDecimals width={44}
            tickFormatter={v => (market === 'spread' && v > 0 ? `+${v}` : `${v}`)} />
          <Tooltip content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const r: any = payload[0].payload;
            const f = market === 'spread' ? fmtSpread : (v: number | null) => (v == null ? '–' : `${v}`);
            return (
              <TipBox>
                <b>{formatDateTime(r.t)}</b><br />
                FanDuel {f(r.fanduel)} · DraftKings {f(r.draftkings)}<br />
                Mean of {r.n_books} book{r.n_books === 1 ? '' : 's'}: <b>{f(r.mean)}</b>
              </TipBox>
            );
          }} />
          <Line type="stepAfter" dataKey="fanduel" name="FanDuel" stroke={C.fanduel} strokeWidth={2}
            dot={false} connectNulls={false} isAnimationActive={false} />
          <Line type="stepAfter" dataKey="draftkings" name="DraftKings" stroke={C.draftkings} strokeWidth={2}
            dot={false} connectNulls={false} isAnimationActive={false} />
          <Line type="stepAfter" dataKey="mean" name="Mean of all books" stroke={C.ink} strokeWidth={2.5}
            strokeDasharray="6 3" dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};

// ------------------------------------------------------------------ KenPom percentile trend

/** One stat, both teams: league percentile after each of the last (up to) 10 games.
 *  x = game number counting back from the most recent (each team's own games). */
export const KenpomTrendChart = ({ stat, away, home, awayName, homeName }: {
  stat: 'adjO' | 'adjD'; away: LogEntry[]; home: LogEntry[]; awayName: string; homeName: string;
}) => {
  const n = Math.max(away.length, home.length);
  if (!n) return <Empty text="No completed games yet" />;
  const at = (list: LogEntry[], i: number) => list[list.length - n + i];
  const data = Array.from({ length: n }, (_, i) => {
    const a = at(away, i), h = at(home, i);
    return {
      x: i - n + 1 === 0 ? 'Last' : `${i - n + 1}`,
      away: a?.[`${stat}_pct`] ?? null,
      home: h?.[`${stat}_pct`] ?? null,
      a, h,
    };
  });
  const label = stat === 'adjO' ? 'Adj. offense' : 'Adj. defense';
  const line = (e: LogEntry | undefined, name: string) => e && e[`${stat}_pct`] != null ? (
    <div>{name}: <b>{Math.round(e[`${stat}_pct`]!)}th pct</b> (#{e[`${stat}_rank`]}, {e[stat]})
      <span className="muted"> after {formatMonthDay(e.game_date)} {e.home ? 'vs' : '@'} {e.opponent}</span></div>
  ) : null;
  return (
    <>
    <ChartLegend items={[
      { label: awayName, color: C.away, kind: 'line' },
      { label: homeName, color: C.home, kind: 'line' },
    ]} />
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 10, right: 12, bottom: 4, left: -8 }}>
        <CartesianGrid vertical={false} stroke={C.grid} />
        <XAxis dataKey="x" {...axisProps} padding={{ left: 10, right: 10 }} />
        <YAxis {...axisProps} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} width={44} />
        <ReferenceLine y={50} stroke={C.axis} strokeDasharray="2 3" />
        <Tooltip content={({ active, payload }) => {
          if (!active || !payload?.length) return null;
          const r: any = payload[0].payload;
          return <TipBox><b>{label} percentile</b>{line(r.a, awayName)}{line(r.h, homeName)}</TipBox>;
        }} />
        <Line dataKey="away" name={awayName} stroke={C.away} strokeWidth={2} connectNulls isAnimationActive={false}
          dot={{ r: 4, fill: C.away, stroke: '#fff', strokeWidth: 1.5 }} />
        <Line dataKey="home" name={homeName} stroke={C.home} strokeWidth={2} connectNulls isAnimationActive={false}
          dot={{ r: 4, fill: C.home, stroke: '#fff', strokeWidth: 1.5 }} />
      </LineChart>
    </ResponsiveContainer>
    </>
  );
};
