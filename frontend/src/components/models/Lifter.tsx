import type { CSSProperties } from 'react';
import type { LifterColors } from '../../lib/models';

/*
 * The weightroom lifter (public/logo-lift.gif) redrawn on its 16x16 grid, three frames with the
 * gif's timing (400 / 180 / 900 ms). Hair, weights and belt take the model's colours; eyes, shirt,
 * pants and shoes stay black / dark grey, skin and bar as in the logo.
 * H hair, P weight plates, B belt, S skin, K eyes + shirt, D pants + shoes, G bar.
 */
const FRAMES = [
  [
    '................', '................', '................', '......HHHH......',
    '.....HHHHHH.....', 'PPP..HKSKHH..PPP', 'PPP...SSSS...PPP', 'PPPGGGGGGGGGGPPP',
    'PPPSSKKKKKKSSPPP', 'PPPSSKKKKKKSSPPP', '.....KKKKKK.....', '.....BBBBBB.....',
    '.....DDDDDD.....', '.....DD..DD.....', '.....SS..SS.....', '....DDD..DDD....',
  ],
  [
    '................', '................', '................', '................',
    '......HHHH......', '.....HHHHHH.....', 'PPP..HKSKHH..PPP', 'PPP...SSSS...PPP',
    'PPPGGGGGGGGGGPPP', 'PPPSSKKKKKKSSPPP', 'PPPSSKKKKKKSSPPP', '.....KKKKKK.....',
    '.....BBBBBB.....', '....DDDDDDDD....', '....SS....SS....', '...DDD....DDD...',
  ],
  [
    'PPP..........PPP', 'PPP..........PPP', 'PPPGGGGGGGGGGPPP', 'PPPSS.HHHH.SSPPP',
    'PPPSSHHHHHHSSPPP', '...SSHKSKHHSS...', '...SS.SSSS.SS...', '....SSKKKKSS....',
    '.....KKKKKK.....', '.....KKKKKK.....', '.....BBBBBB.....', '.....DDDDDD.....',
    '.....DD..DD.....', '.....SS..SS.....', '.....SS..SS.....', '....DDD..DDD....',
  ],
];
const FIXED: Record<string, string> = { S: '#ebebeb', K: '#141414', D: '#3c3c3c', G: '#787878' };
export const CYCLE_MS = 1480;

/** Each frame as horizontal runs of one colour: [x, y, width, colour key]. */
const RUNS = FRAMES.map((rows) => {
  const out: [number, number, number, string][] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const c = row[x];
      let w = 1;
      while (row[x + w] === c) w++;
      if (c !== '.') out.push([x, y, w, c]);
      x += w;
    }
  });
  return out;
});

/** The model's colours as CSS variables (--mc-a = accent: border, name), for theming its card (see .mc-themed in models.css). */
export const colorVars = (c: LifterColors) =>
  ({ '--mc-1': c.hair, '--mc-2': c.weights, '--mc-3': c.belt, '--mc-a': c.accent }) as CSSProperties;

const Lifter = ({ colors, size = 40, offset = 0, className = '' }: {
  colors: LifterColors; size?: number; offset?: number; className?: string;
}) => {
  const fill: Record<string, string> = { ...FIXED, H: colors.hair, P: colors.weights, B: colors.belt };
  const style = { '--lf-delay': `${-(offset % CYCLE_MS)}ms` } as CSSProperties;
  return (
    <svg className={`lf ${className}`} width={size} height={size} viewBox="0 0 16 16"
      shapeRendering="crispEdges" style={style} aria-hidden="true">
      {RUNS.map((runs, f) => (
        <g key={f} className={`lf-f${f}`}>
          {runs.map(([x, y, w, c]) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={1} fill={fill[c]} />)}
        </g>
      ))}
    </svg>
  );
};

export default Lifter;
