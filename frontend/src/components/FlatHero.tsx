// FlatHero.tsx
// The landing hero without WebGL: the same lifter, word ring, build-in, scroll scatter and drifting background
// squares as WeightroomHero, projected by hand onto a 2D canvas (flat colours, no lights or shadows).
// HeroBoundary shows it when the 3D hero can't start or can't be loaded.
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { COLORS, FRAMES, PAL, wordCells, type Grid } from "./heroArt";

interface Props {
  scatter: { current: number };     // 0 = assembled, 1 = every pixel has floated away
  overlayOffset: number | string;   // distance of the overlay (the scroll cue) from the bottom edge
  children?: ReactNode;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// Same scene measurements as WeightroomHero.
const LOOK_Y = -1.6, RADIUS = 18.2, RING_Y = -4.6, TILT = 0.2, FOV_TAN = Math.tan((38 / 2) * Math.PI / 180);
const FLOOR_Y = -8.05, BUILD_MS = 2600, FRAME_MS = 1000 / 30;   // 30 fps: no graphics card to lean on
const WORD_FRONT = "#3F78B5";   // the near side of the ring: sky blue as the 3D hero's lighting shades it
const SEQ: [Grid, number][] = [[FRAMES.rack, 400], [FRAMES.dip, 180], [FRAMES.over, 900]];

/** How one pixel floats off: direction and distance, and where in the scroll it starts. */
type Fly = { x: number; y: number; z: number; t: number };
const mkFly = (ox: number, oy: number, oz: number, still: boolean): Fly => {
  const x = rand(-1, 1) + ox * 0.9, y = rand(-1, 1) + oy * 0.9, z = (rand(-1, 1) + oz * 0.9) * 0.55;
  const d = still ? 0 : rand(22, 70) / (Math.hypot(x, y, z) || 1);
  return { x: x * d, y: y * d, z: z * d, t: rand(0, 0.45) };
};

export default function FlatHero({ scatter, overlayOffset, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);   // the part never covered by a phone browser's toolbar
  const [built, setBuilt] = useState(false);

  useEffect(() => {
    const wrap = wrapRef.current!, canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx) { setBuilt(true); return; }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const narrow = wrap.clientWidth < 520;

    // The ring: evenly spaced copies of the word, as angles around the circle.
    const word = wordCells("WEIGHTROOM.IO"), copies = narrow ? 5 : 6, C = 2 * Math.PI * RADIUS;
    const S = Math.min(narrow ? 0.35 : 0.25, (C * 0.9) / (copies * word.w));
    const ring = Array.from({ length: copies }, (_, c) => word.cells.map(([x, y]) => {
      const a = (c * (C / copies) + x * S) / RADIUS;
      return { a, y: RING_Y + y * S, at: rand(300, BUILD_MS), fly: mkFly(Math.sin(a), 0, Math.cos(a), still) };
    })).flat();
    const body = Array.from({ length: 256 }, (_, i) => {
      const x = (i % 16) - 7.5, y = 7.5 - Math.floor(i / 16), r = Math.hypot(x, y);
      return { x, y, at: rand(0, BUILD_MS * 0.75), fly: mkFly(x / r, y / r, 0, still) };
    });
    const dust = Array.from({ length: narrow ? 40 : 90 }, () => (
      { x: rand(-80, 80), y: rand(-45, 45), z: rand(-70, -30), s: rand(0.35, 1.1), v: rand(0.0006, 0.0018) }));

    let w = 0, h = 0, cy = 0, dist = 60, ringScale = 1;   // cy: the scene's centre, from the top
    const resize = () => {
      w = wrap.clientWidth; h = wrap.clientHeight; cy = Math.min(h, frameRef.current?.clientHeight || h) / 2;
      const dpr = Math.min(window.devicePixelRatio, 2), aspect = w / h;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dist = Math.min(aspect < 0.8 ? 84 : 78, Math.max(54, 19 / (FOV_TAN * aspect)));
      ringScale = clamp(0.55 + 0.45 * aspect, 0.75, 1);
      dirty = true;
      if (drawnAt >= 0) draw(performance.now(), drawnAt);   // resizing wiped the canvas: don't show it empty for a frame
    };

    /** A square (sw x sh in scene units) centred on a scene point. */
    const square = (x: number, y: number, z: number, sw: number, sh = sw) => {
      const k = h / (2 * FOV_TAN * (dist - z));
      ctx.fillRect(w / 2 + x * k - (sw * k) / 2, cy - (y - LOOK_Y) * k - (sh * k) / 2, sw * k, sh * k);
    };

    let spin = Math.random() * Math.PI * 2, si = 0, next = 0, building = !still, dirty = true, drawnAt = -1;
    const speed = (Math.random() < 0.5 ? -1 : 1) * rand(0.00006, 0.00017);
    const t0 = performance.now();
    const cosT = Math.cos(TILT), sinT = Math.sin(TILT);

    const draw = (now: number, s: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = COLORS.sky;
      ctx.globalAlpha = 0.16;
      for (const m of dust) square(m.x, m.y, m.z, m.s);
      ctx.globalAlpha = 1;
      if (s >= 0.999) return;

      const bob = still ? 0 : Math.sin(now * 0.0012) * 0.3;
      // size of a pixel right now: growing in during the build-in, shrinking as it floats off
      const size = (at: number, k: number) => (building ? clamp((now - t0 - at) / 160, 0, 1) : 1) * (1 - k ** 3);
      const flown = (f: Fly) => clamp((s - f.t) / 0.55, 0, 1);

      // soft shadow on the floor under the lifter
      const k0 = h / (2 * FOV_TAN * dist), grown = building ? clamp((now - t0) / BUILD_MS, 0, 1) : 1;
      ctx.fillStyle = COLORS.navy;
      ctx.globalAlpha = 0.12 * (1 - s) * grown;
      ctx.beginPath();
      ctx.ellipse(w / 2, cy - (FLOOR_Y + bob - LOOK_Y) * k0, 6.5 * k0, 1.1 * k0, 0, 0, 7);
      ctx.fill();

      const drawRing = (front: boolean) => {
        ctx.fillStyle = front ? WORD_FRONT : COLORS.sky;
        for (const p of ring) {
          const a = p.a + spin, sin = Math.sin(a), cos = Math.cos(a);
          if (cos >= 0 !== front) continue;
          const k = flown(p.fly), sc = size(p.at, k) * ringScale;
          if (sc <= 0.001) continue;
          const y0 = p.y * ringScale, z0 = RADIUS * cos * ringScale, k2 = k * k;
          const z = y0 * sinT + z0 * cosT;
          ctx.globalAlpha = 1 - clamp((-z - 4) / 54, 0, 1) - (front ? 0 : 0.12);   // the far side fades a little
          const side = S * 0.9 * sc;
          square(RADIUS * sin * ringScale + p.fly.x * k2, y0 * cosT - z0 * sinT + bob + p.fly.y * k2, z + p.fly.z * k2,
            side * (Math.abs(cos) + Math.abs(sin)), side);   // a cube turned by a is this wide seen from the front
        }
        ctx.globalAlpha = 1;
      };

      drawRing(false);
      const grid = SEQ[si][0];
      // each pixel sits on a slightly lower, darker copy: a flat hint of the cubes' depth
      for (const under of [true, false]) {
        body.forEach((b, i) => {
          const c = grid[Math.floor(i / 16)][i % 16];
          if (c === ".") return;
          const k = flown(b.fly), sc = size(b.at, k) * 0.94;
          if (sc <= 0.001) return;
          ctx.fillStyle = under ? COLORS.navy : PAL[c];
          ctx.globalAlpha = under ? 0.28 : 1;
          const off = under ? 0.16 * sc : 0, k2 = k * k;
          square(b.x + b.fly.x * k2 - off, b.y + bob + b.fly.y * k2 - off, 0.47 + b.fly.z * k2, sc);
        });
      }
      ctx.globalAlpha = 1;
      drawRing(true);
    };

    const ro = new ResizeObserver(resize); ro.observe(wrap); resize();
    if (still) setBuilt(true);
    let raf = 0, last = t0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < FRAME_MS - 2 && !dirty) return;
      const dt = Math.min(now - last, 100); last = now;
      const s = clamp(scatter.current, 0, 1);
      if (building && (s > 0.01 || now - t0 > BUILD_MS + 200)) { building = false; setBuilt(true); next = now + SEQ[0][1]; }
      if (!still) {
        spin += speed * dt;
        for (const m of dust) { m.y += m.v * dt; if (m.y > 45) { m.y = -45; m.x = rand(-80, 80); } }
        if (building || s > 0) next = now + SEQ[si][1];   // the lift holds still while building or scattered
        else if (now > next) { si = (si + 1) % SEQ.length; next = now + SEQ[si][1]; }
      } else if (!dirty && s === drawnAt) return;         // reduced motion: redraw only on scroll or resize
      dirty = false; drawnAt = s;
      draw(now, s);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [scatter]);

  return (
    <div ref={wrapRef} style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} aria-hidden="true" />
      <div ref={frameRef} style={{ position: "absolute", left: 0, right: 0, top: 0, height: "100svh", maxHeight: "100%", pointerEvents: "none" }}>
      <div style={{
        position: "absolute", left: 0, right: 0, bottom: overlayOffset, display: "flex", justifyContent: "center",
        opacity: built ? 1 : 0, transition: "opacity 700ms ease", pointerEvents: built ? "auto" : "none",
      }}>
        {children}
      </div>
      </div>
    </div>
  );
}

/** Shows `fallback` if the 3D hero throws (no WebGL) or its code fails to load, so the rest of the page keeps working. */
export class HeroBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
