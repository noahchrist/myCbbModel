import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { C } from '../games/charts';

type Point = { day: string; v: number };

/** "12/19" from "2026-12-19". */
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** Whole-number ticks on a round step, always including `base` (where the line starts). */
const yTicks = (lo: number, hi: number, base: number, maxSteps = 4) => {
  lo = Math.min(lo, base);
  hi = Math.max(hi, base);
  for (const step of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) {
    const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
    if ((b - a) / step <= maxSteps) {
      const out: number[] = [];
      for (let v = a; v <= b; v += step) out.push(v);
      return out;
    }
  }
  return [Math.floor(lo), base, Math.ceil(hi)];
};

/** About `n` evenly spaced days, always the first and the last. */
const xTicks = (days: string[], n: number) => {
  if (days.length <= n) return days;
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(days[Math.round((i * (days.length - 1)) / (n - 1))]);
  return out;
};

const Tip = ({ active, payload, fmt }: { active?: boolean; payload?: { payload: Point }[]; fmt: (v: number) => string }) => {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return <div className="chart-tip">{md(p.day)} · <b>{fmt(p.v)}</b></div>;
};

/**
 * A running total by day from `base`: green when it ends at or above `base`, red below; dashed line at `base`.
 * `ink` draws it all in one colour instead (the archive cards). Before there is anything to draw: the `empty`
 * text, or without one an empty chart (grid and zero line only).
 */
const SeriesChart = ({ points, base, fmt, empty, height, xCount, ink }: {
  points: Point[]; base: number; fmt: (v: number) => string; empty?: string; height: number; xCount: number; ink?: string;
}) => {
  const blank = points.length < 2;
  if (blank && empty) return <p className="mp-dim mp-chart-empty">{empty}</p>;
  const vals = blank ? [base] : points.map(p => p.v);
  const ticks = blank ? [-4, -2, 0, 2, 4].map(d => base + d) : yTicks(Math.min(...vals), Math.max(...vals), base);
  const up = vals[vals.length - 1] >= base;
  const color = ink ?? (up ? 'var(--success)' : 'var(--danger)');
  const axis = ink ?? C.axis;
  const grid = ink ? `color-mix(in srgb, ${ink} 25%, transparent)` : C.grid;
  return (
    <div className="mp-chart" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={blank ? ['', ' '].map(day => ({ day, v: base })) : points} margin={{ top: 8, right: 22, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={grid} horizontalValues={ticks} />
          <XAxis dataKey="day" ticks={blank ? [] : xTicks(points.map(p => p.day), xCount)} tickFormatter={md} interval={0}
            tick={{ fill: axis, fontSize: 11, fontFamily: 'inherit' }} axisLine={{ stroke: grid }} tickLine={false} />
          <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} interval={0} allowDecimals={false} width={40}
            tickFormatter={v => (v === ticks[0] ? '' : String(v))}
            tick={{ fill: axis, fontSize: 11, fontFamily: 'inherit' }} axisLine={false} tickLine={false} />
          <ReferenceLine y={base} stroke={axis} strokeDasharray="4 3" />
          {!blank && <Tooltip content={<Tip fmt={fmt} />} cursor={{ stroke: grid }} />}
          <Line type="monotone" dataKey="v" stroke={blank ? 'none' : color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};

type Size = { height?: number; xCount?: number };

/** A model's bankroll over the season: 100 units at the start, then each day's close. */
const BankrollChart = ({ series, height = 180, xCount = 5 }: { series: { day: string; bankroll: number }[] } & Size) => (
  <SeriesChart points={series.map(p => ({ day: p.day, v: p.bankroll }))} base={100} height={height} xCount={xCount}
    fmt={v => `${v.toFixed(1)}u`} empty="The bankroll chart starts after the first graded pick." />
);

/** Units won over the season, from 0. */
export const UnitsChart = ({ series, height = 180, xCount = 5, ink }: { series: { day: string; units: number }[]; ink?: string } & Size) => (
  <SeriesChart ink={ink} points={series.map(p => ({ day: p.day, v: p.units }))} base={0} height={height} xCount={xCount}
    fmt={v => `${v > 0 ? '+' : ''}${v.toFixed(1)}u`} empty="The chart starts after the first graded pick." />
);

/** Wins minus losses over the season, from 0; an empty chart until the first graded pick. */
export const NetWinsChart = ({ series, height = 180, xCount = 5 }: { series: { day: string; net: number }[] } & Size) => (
  <SeriesChart points={series.map(p => ({ day: p.day, v: p.net }))} base={0} height={height} xCount={xCount}
    fmt={v => `${v > 0 ? '+' : ''}${v} ${Math.abs(v) === 1 ? 'win' : 'wins'}`} />
);

export default BankrollChart;
