import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { C } from '../games/charts';

type Point = { day: string; bankroll: number };

/** "12/19" from "2026-12-19". */
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** Whole-number ticks on a round step, always including 100 (the starting bankroll). */
const yTicks = (lo: number, hi: number, maxSteps = 4) => {
  lo = Math.min(lo, 100);
  hi = Math.max(hi, 100);
  for (const step of [1, 2, 5, 10, 20, 25, 50, 100]) {
    const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
    if ((b - a) / step <= maxSteps) {
      const out: number[] = [];
      for (let v = a; v <= b; v += step) out.push(v);
      return out;
    }
  }
  return [Math.floor(lo), 100, Math.ceil(hi)];
};

/** About `n` evenly spaced days, always the first and the last. */
const xTicks = (days: string[], n: number) => {
  if (days.length <= n) return days;
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(days[Math.round((i * (days.length - 1)) / (n - 1))]);
  return out;
};

const Tip = ({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) => {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return <div className="chart-tip">{md(p.day)} · <b>{p.bankroll.toFixed(1)}u</b></div>;
};

/**
 * A model's bankroll over the season: 100 units at the start, then each day's close. Green when the
 * model is up overall, red when it's down; dashed line at 100.
 */
const BankrollChart = ({ series, height = 180, xCount = 5 }: { series: Point[]; height?: number; xCount?: number }) => {
  if (series.length < 2) return <p className="mp-dim mp-chart-empty">The bankroll chart starts after the first graded pick.</p>;
  const vals = series.map(p => p.bankroll);
  const ticks = yTicks(Math.min(...vals), Math.max(...vals));
  const up = vals[vals.length - 1] >= 100;
  const color = up ? 'var(--success)' : 'var(--danger)';
  return (
    <div className="mp-chart" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={series} margin={{ top: 8, right: 22, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="day" ticks={xTicks(series.map(p => p.day), xCount)} tickFormatter={md} interval={0}
            tick={{ fill: C.axis, fontSize: 11, fontFamily: 'inherit' }} axisLine={{ stroke: C.grid }} tickLine={false} />
          <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} allowDecimals={false} width={36}
            tick={{ fill: C.axis, fontSize: 11, fontFamily: 'inherit' }} axisLine={false} tickLine={false} />
          <ReferenceLine y={100} stroke={C.axis} strokeDasharray="4 3" />
          <Tooltip content={<Tip />} cursor={{ stroke: C.grid }} />
          <Line type="monotone" dataKey="bankroll" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};

export default BankrollChart;
