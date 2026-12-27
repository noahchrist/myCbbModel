import type { CSSProperties } from 'react';
import type { LifterColors } from '../../lib/models';
import { CHARACTERS, type Character } from '../../lib/characters';

/*
 * A model's character on the 16x16 pixel grid, animated like its gif: the original shoulder-press lifter
 * (public/logo-lift.gif, "press", reserved for the site owner's models) or one of lib/characters.ts
 * (shoot, dribble, squat, deadlift). Hair, plates and belt take the model's colours; the basketball stays
 * orange; eyes, shirt, pants and shoes stay black / dark grey, skin and bar as in the logo.
 * H hair, P weight plates, B belt, S skin, K eyes + shirt (+ ball seams), D pants + shoes, G bar, A basketball.
 */
const PRESS: Character = {
  frames: [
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
  ],
  seq: [[0, 400], [1, 180], [2, 900]],
};
const ALL: Record<string, Character> = { press: PRESS, ...CHARACTERS };
const FIXED: Record<string, string> = { S: '#d2a578', K: '#141414', D: '#3c3c3c', G: '#787878', A: '#f08c3c' };

type Run = [number, number, number, string];   // x, y, width, colour key
type Built = { steps: Run[][]; total: number };

/** Each character once: its frames as horizontal runs of one colour, one entry per step of its sequence,
 *  plus a CSS keyframe per step (shown only in that step's slice of the loop), added to <head> once. */
const BUILT: Record<string, Built> = {};
const build = (name: string): Built => {
  if (BUILT[name]) return BUILT[name];
  const ch = ALL[name] ?? PRESS;
  const runs = ch.frames.map((rows) => {
    const out: Run[] = [];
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
  const total = ch.seq.reduce((a, [, ms]) => a + ms, 0);
  let at = 0;
  const css = ch.seq.map(([, ms], i) => {
    const a = (at / total) * 100, b = ((at + ms) / total) * 100;
    at += ms;
    const off = (p: number) => `${p.toFixed(3)}%`;
    return `@keyframes lf-${name}-${i} { 0%, ${off(Math.max(a - 0.001, 0))} { opacity: ${i === 0 ? 1 : 0}; } `
      + `${off(a)}, ${off(b - 0.001)} { opacity: 1; } ${off(b)}, 100% { opacity: 0; } }`;
  }).join('\n');
  if (typeof document !== 'undefined') {
    const el = document.createElement('style');
    el.dataset.lifter = name;
    el.textContent = css;
    document.head.appendChild(el);
  }
  BUILT[name] = { steps: ch.seq.map(([f]) => runs[f]), total };
  return BUILT[name];
};

/** The model's colours as CSS variables (--mc-a = accent: border, name), for theming its card (see .mc-themed in models.css). */
export const colorVars = (c: LifterColors) =>
  ({ '--mc-1': c.hair, '--mc-2': c.weights, '--mc-3': c.belt, '--mc-a': c.accent }) as CSSProperties;

/** Which character, and its colour per key. */
const look = (colors: LifterColors) => ({
  name: colors.character && ALL[colors.character] ? colors.character : 'press',
  fill: { ...FIXED, H: colors.hair, P: colors.weights, B: colors.belt } as Record<string, string>,
});

/** The character's first frame drawn one pixel at a time over `ms`, from the shoes up; a Lifter in its place
 *  afterwards starts from the same frame. */
export const LifterBuild = ({ colors, size, ms }: { colors: LifterColors; size: number; ms: number }) => {
  const { name, fill } = look(colors);
  const pixels = build(name).steps[0]
    .flatMap(([x, y, w, c]) => Array.from({ length: w }, (_, i) => ({ x: x + i, y, c })))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  return (
    <svg className="lf" width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      {pixels.map(({ x, y, c }, i) => (
        <rect key={`${x}-${y}`} className="lf-px" x={x} y={y} width={1} height={1} fill={fill[c]}
          style={{ animationDelay: `${Math.round(((i + 1) / pixels.length) * ms)}ms` }} />
      ))}
    </svg>
  );
};

const Lifter = ({ colors, size = 40, offset = 0, className = '' }: {
  colors: LifterColors; size?: number; offset?: number; className?: string;
}) => {
  const { name, fill } = look(colors);
  const { steps, total } = build(name);
  const style = { '--lf-delay': `${-(offset % total)}ms`, '--lf-dur': `${total}ms` } as CSSProperties;
  return (
    <svg className={`lf ${className}`} width={size} height={size} viewBox="0 0 16 16"
      shapeRendering="crispEdges" style={style} aria-hidden="true">
      {steps.map((runs, i) => (
        <g key={i} style={{ animationName: `lf-${name}-${i}` }}>
          {runs.map(([x, y, w, c]) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={1} fill={fill[c]} />)}
        </g>
      ))}
    </svg>
  );
};

export default Lifter;
