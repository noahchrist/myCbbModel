import { useState } from 'react';
import {
  ResponsiveContainer, LineChart, BarChart, Bar, Cell, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ReferenceLine,
} from 'recharts';
import type { LogEntry, MovementPoint } from '../../lib/api';
import { fmtSpread } from '../../lib/api';
import Switch from './Switch';
import { formatMonthDay, formatDateTime, TZ } from '../../lib/time';

// Series colours (mirrors the CSS variables; checked with the dataviz palette validator:
// the away/home pair passes colour-blind separation on white).
export const C = {
  ink: '#09253E',
  ref: '#09253E', // the betting line (navy), drawn over the team bars / margins
  fill: '#D3E2F0',
  grid: '#E3ECF5',
  axis: '#6F8499',
  good: '#1E7A4C', // = --success
  bad: '#C0392B', // = --danger
  fanduel: '#3F8BCF', // = --primary-dark
  draftkings: '#B8702F', // = --secondary-dark
};

const axisProps = {
  tick: { fill: C.axis, fontSize: 11, fontFamily: 'inherit' },
  axisLine: { stroke: C.grid },
  tickLine: false,
} as const;

const TipBox = ({ children }: { children: React.ReactNode }) => (
  <div className="chart-tip">{children}</div>
);


const gameRows = (entries: LogEntry[]) =>
  entries.map(e => ({
    ...e,
    dateLabel: formatMonthDay(e.game_date),
    oppLabel: `${e.home ? 'vs' : '@'} ${e.opponent}`,
  }));

const Empty = ({ text }: { text: string }) => <div className="chart-empty">{text}</div>;

// ------------------------------------------------------------------ margin vs the spread

/** One bar per game against the closing line. Spread: how far the team finished from the spread
 *  (actual margin − expected margin). Total: the game total minus the over/under. The line is the
 *  0 axis; green = covered (covered the spread / went over), red = missed. */
export const VsLineChart = ({ entries, market }: { entries: LogEntry[]; market: 'spread' | 'total' }) => {
  if (!entries.length) return <Empty text="No completed games yet" />;
  const data = gameRows(entries).map(r => ({ ...r, vs: market === 'spread' ? r.cover_margin : r.total_vs_line }));
  // round ticks that always include 0: 5, 10 or 20 apart, at most 6 steps
  const vals = data.map(d => d.vs ?? 0);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const step = [5, 10, 20, 40].find(k => Math.ceil(hi / k) - Math.floor(lo / k) <= 6) ?? 40;
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step; v += step) ticks.push(v);
  if (ticks.length < 2) ticks.push(ticks[0] + step);
  return (
    <>
    <ResponsiveContainer width="100%" height={210}>
      <BarChart data={data} margin={{ top: 10, right: 8, bottom: 6, left: -8 }} barCategoryGap="22%">
        <CartesianGrid vertical={false} stroke={C.grid} horizontalValues={ticks} />
        <XAxis dataKey="dateLabel" {...axisProps} tick={false} height={4} />
        <YAxis {...axisProps} width={44} domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} interval={0}
          tickFormatter={v => (v > 0 ? `+${v}` : `${v}`)} />
        <Tooltip cursor={{ fill: 'rgba(31,29,26,0.04)' }} content={({ active, payload }) => {
          if (!active || !payload?.length) return null;
          const r: any = payload[0].payload;
          const by = Math.abs(r.vs);
          const wl = r.pts > r.opp_pts ? 'W' : r.pts < r.opp_pts ? 'L' : 'T';
          return (
            <TipBox>
              <b>{formatMonthDay(r.game_date)}</b> {r.oppLabel}<br />
              {market === 'spread' ? <>
                Spread {fmtSpread(r.spread)} · {wl} {r.pts}–{r.opp_pts}<br />
                {r.ats ? <b>{r.ats === 'W' ? `Covered by ${by}` : r.ats === 'L' ? `Missed by ${by}` : 'Push'}</b> : 'No line'}
              </> : <>
                O/U {r.line_total ?? '–'} · {wl} {r.pts}–{r.opp_pts}<br />
                {r.ou ? <b>{r.ou === 'O' ? `Over by ${by}` : r.ou === 'U' ? `Under by ${by}` : 'Push'}</b> : 'No line'}
              </>}
            </TipBox>
          );
        }} />
        <ReferenceLine y={0} stroke={C.ink} strokeWidth={1.5} />
        <Bar dataKey="vs" name="Vs line" isAnimationActive={false}>
          {data.map((d, i) => <Cell key={i} fill={(d.vs ?? 0) >= 0 ? C.good : C.bad} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
    </>
  );
};

// ------------------------------------------------------------------ line movement

const HOUR = 3_600_000;
const centralHour = (ms: number) =>
  Number(new Date(ms).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }));

/**
 * Evenly spaced time ticks on clean Central-time hour marks (every 1, 2, 3, 4, 6, 8, 12 h, or whole days),
 * with the step chosen so the span splits into at most `maxSteps` intervals. The domain runs from the
 * last mark at or before `start` to the first mark at or after `end`.
 */
export const hourTicks = (start: number, end: number, maxSteps: number) => {
  const span = Math.max(end - start, HOUR) / HOUR;
  const step = [1, 2, 3, 4, 6, 8, 12, 24, 48, 72, 168].find(h => span / h <= maxSteps) ?? 168;
  const onMark = (ms: number) => {
    const h = centralHour(ms);
    // whole-day steps sit on Central midnight; multi-day steps count days from the epoch
    return step <= 24 ? h % step === 0 : h === 0 && Math.round(ms / (24 * HOUR)) % (step / 24) === 0;
  };
  // Central offsets are whole hours, so UTC hour boundaries are Central hour boundaries
  let t0 = Math.floor(start / HOUR) * HOUR;
  while (!onMark(t0)) t0 -= HOUR;
  const ticks = [t0];
  while (ticks[ticks.length - 1] < end) {
    let t = ticks[ticks.length - 1] + step * HOUR;
    // a DST change shifts Central marks by an hour: nudge back onto the mark
    if (!onMark(t)) t = onMark(t - HOUR) ? t - HOUR : onMark(t + HOUR) ? t + HOUR : t;
    ticks.push(t);
  }
  return { ticks, step };
};

/** Evenly spaced value ticks (0.5, 1, 2, 2.5, 5 or 10 apart) with a little room above and below the data. */
export const valueTicks = (min: number, max: number, maxSteps = 6) => {
  for (const step of [0.5, 1, 2, 2.5, 5, 10, 20]) {
    let lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    if (lo === min) lo -= step;
    if (hi === max) hi += step;
    if ((hi - lo) / step <= maxSteps) {
      const ticks: number[] = [];
      for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 10) / 10);
      return ticks;
    }
  }
  return [Math.floor(min), Math.ceil(max)];
};

const BOOKS = [
  { key: 'fanduel', name: 'FanDuel', width: 5 },       // drawn first and wider, so it still shows
  { key: 'draftkings', name: 'DraftKings', width: 2 }, // when both books are on the same number
] as const;
const MIN_SPAN = 4; // points the value axis always covers, so a half-point move looks like one

/**
 * FanDuel's and DraftKings' lines over time, as step lines from the first one we saw to `endAt` (tip-off for a
 * game that has started, else now), with a Spread | Total switch. Both axes use evenly spaced ticks: clean hour
 * marks and round spread / total values, independent of when the line moved. The legend gives each book's latest.
 */
export const MovementChart = ({ points, endAt, homeName }: { points: MovementPoint[]; endAt: number; homeName: string }) => {
  const [market, setMarket] = useState<'spread' | 'total'>('spread');
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  const series = points
    .map(p => ({ ms: Date.parse(p.t), t: p.t, fanduel: p[`fanduel_${market}`], draftkings: p[`draftkings_${market}`] }))
    .filter(d => d.fanduel != null || d.draftkings != null);
  const head = (
    <h3 className="mv-head"><span>Line movement</span>
      <Switch small label="Market" value={market} onChange={setMarket} options={[['spread', 'Spread'], ['total', 'Total']]} />
    </h3>
  );
  if (series.length < 2) return <div>{head}<Empty text="Not enough line history yet" /></div>;
  // carry the last line through to tip / now, so the line spans the whole window
  const last = series[series.length - 1];
  const data = endAt > last.ms ? [...series, { ...last, ms: endAt, t: new Date(endAt).toISOString() }] : series;

  const { ticks: xTicks } = hourTicks(data[0].ms, data[data.length - 1].ms, narrow ? 4 : 8);
  const books = BOOKS.filter(b => data.some(d => d[b.key] != null));
  const vals = data.flatMap(d => books.map(b => d[b.key])).filter((v): v is number => v != null);
  const min = Math.min(...vals), max = Math.max(...vals);
  const pad = Math.max(0, (MIN_SPAN - (max - min)) / 2);
  const yTicks = valueTicks(min - pad, max + pad, narrow ? 5 : 6);
  const f = market === 'spread' ? fmtSpread : (v: number | null) => (v == null ? '–' : `${v}`);
  return (
    <div>
      {head}
      <div className="mv-legend">
        {books.map(b => (
          <span key={b.key}><i style={{ background: C[b.key], height: b.width }} aria-hidden />{b.name} <b>{f(last[b.key])}</b></span>
        ))}
      </div>
      <ResponsiveContainer width="100%" height={250}>
        <LineChart data={data} margin={{ top: 14, right: 22, bottom: 4, left: -8 }}>
          <CartesianGrid stroke={C.grid} horizontalValues={yTicks} />
          <XAxis dataKey="ms" type="number" scale="time" domain={[xTicks[0], xTicks[xTicks.length - 1]]}
            ticks={xTicks} interval={0} {...axisProps} tick={false} height={4} />
          <YAxis {...axisProps} domain={[yTicks[0], yTicks[yTicks.length - 1]]} ticks={yTicks} interval={0}
            allowDecimals width={44} tickFormatter={v => (market === 'spread' && v > 0 ? `+${v}` : `${v}`)} />
          <Tooltip content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const r: any = payload[0].payload;
            return (
              <TipBox>
                <b>{formatDateTime(r.t)}</b>
                {books.map(b => <div key={b.key}>{b.name}: <b>{f(r[b.key])}</b></div>)}
              </TipBox>
            );
          }} />
          {books.map(b => (
            <Line key={b.key} type="stepAfter" dataKey={b.key} name={b.name} stroke={C[b.key]} strokeWidth={b.width}
              dot={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
      {market === 'spread' && <div className="mv-note">({homeName} spread)</div>}
    </div>
  );
};
