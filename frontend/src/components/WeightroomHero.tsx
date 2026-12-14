// WeightroomHero.tsx
// Voxel lifter + orbiting "weightroom.io" rings, with pixel-by-pixel build-in.
// deps: npm i three && npm i -D @types/three
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";

type Grid = string[];
const G = (s: string): Grid => s.trim().split("\n");

export const FRAMES = {
  rack: G(`
................
................
................
......HHHH......
.....HHHHHH.....
KKK..HEYEHH..KKK
KKK...YYYY...KKK
KKKGGGGGGGGGGKKK
KKKYYBBBBBBYYKKK
KKKYYBBBBBBYYKKK
.....BBBBBB.....
.....RRRRRR.....
.....DDDDDD.....
.....DD..DD.....
.....YY..YY.....
....DDD..DDD....`),
  dip: G(`
................
................
................
................
......HHHH......
.....HHHHHH.....
KKK..HEYEHH..KKK
KKK...YYYY...KKK
KKKGGGGGGGGGGKKK
KKKYYBBBBBBYYKKK
KKKYYBBBBBBYYKKK
.....BBBBBB.....
.....RRRRRR.....
....DDDDDDDD....
....YY....YY....
...DDD....DDD...`),
  over: G(`
KKK..........KKK
KKK..........KKK
KKKGGGGGGGGGGKKK
KKKYY.HHHH.YYKKK
KKKYYHHHHHHYYKKK
...YYHEYEHHYY...
...YY.YYYY.YY...
....YYBBBBYY....
.....BBBBBB.....
.....BBBBBB.....
.....RRRRRR.....
.....DDDDDD.....
.....DD..DD.....
.....YY..YY.....
.....YY..YY.....
....DDD..DDD....`),
};

export const COLORS = {
  coral: "#D85A30",
  turf: "#1F7A4D",
  ink: "#141414",
  bone: "#EBEBEB",
  text: "#FFFFFF",
};

const PAL: Record<string, string> = {
  K: COLORS.coral, H: COLORS.coral, R: COLORS.coral,
  G: "#8a8a8a", Y: COLORS.bone, E: COLORS.ink, B: COLORS.text, D: "#3C3C3C",  // B = body, white like the text
};

const FONT: Record<string, string[]> = {
  W: ["10001","10001","10001","10101","10101","11011","10001"],
  E: ["11111","10000","10000","11110","10000","10000","11111"],
  I: ["111","010","010","010","010","010","111"],
  G: ["01111","10000","10000","10011","10001","10001","01111"],
  H: ["10001","10001","10001","11111","10001","10001","10001"],
  T: ["11111","00100","00100","00100","00100","00100","00100"],
  R: ["11110","10001","10001","11110","10100","10010","10001"],
  O: ["01110","10001","10001","10001","10001","10001","01110"],
  M: ["10001","11011","10101","10101","10001","10001","10001"],
  ".": ["0","0","0","0","0","0","1"],
};

function wordCells(str: string) {
  const cells: [number, number][] = [];
  let cur = 0;
  for (const ch of str) {
    const g = FONT[ch];
    if (!g) { cur += 4; continue; }
    g.forEach((row, ry) => [...row].forEach((b, rx) => { if (b === "1") cells.push([cur + rx, 6 - ry]); }));
    cur += g[0].length + 1;
  }
  return { cells, w: cur - 1 };
}

export interface WeightroomHeroProps {
  word?: string;            // uppercase letters in FONT, plus "."
  height?: number | string;
  buildMs?: number;         // build-in duration
  ready?: boolean;          // optional: hold the last pixels until data has loaded
  children?: ReactNode;     // your nav links, rendered over the canvas
  navPlacement?: "top" | "bottom";
  navOffset?: number | string;  // distance of the links from that edge
  className?: string;
}

export default function WeightroomHero({
  word = "WEIGHTROOM.IO",
  height = 460,
  buildMs = 2600,
  ready = true,
  children,
  navPlacement = "top",
  navOffset = "clamp(56px, 11vh, 120px)",
  className,
}: WeightroomHeroProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const readyRef = useRef(ready);
  // The links fade in once the build-in finishes (or after a fallback delay, so they never stay hidden).
  const [built, setBuilt] = useState(false);
  readyRef.current = ready;

  useEffect(() => {
    const wrap = wrapRef.current!, canvas = canvasRef.current!;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(COLORS.turf);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
    cam.position.set(0, 1.5, 54);
    // three r155+ uses physical light units: these intensities render the palette at its true colours
    scene.add(new THREE.HemisphereLight(0xffffff, 0x0b3d26, 2.2));
    const dl = new THREE.DirectionalLight(0xffffff, 1.6);
    dl.position.set(10, 20, 25);
    scene.add(dl);

    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const world = new THREE.Group(); scene.add(world);
    const tilt = new THREE.Group(); tilt.rotation.x = 0.2; world.add(tilt);

    const m4 = new THREE.Matrix4(), col = new THREE.Color(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const up = new THREE.Vector3(0, 1, 0), sv = new THREE.Vector3(), pv = new THREE.Vector3(), q0 = new THREE.Quaternion();

    const bigGeo = new THREE.BoxGeometry(0.94, 0.94, 0.94);
    const lifter = new THREE.InstancedMesh(bigGeo, mat, 256);
    world.add(lifter);
    const setFrame = (rows: Grid) => {
      let i = 0;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++, i++) {
        const c = rows[y][x];
        if (c === ".") lifter.setMatrixAt(i, zero);
        else { m4.makeTranslation(x - 7.5, 7.5 - y, 0); lifter.setMatrixAt(i, m4); lifter.setColorAt(i, col.set(PAL[c])); }
      }
      lifter.instanceMatrix.needsUpdate = true;
      if (lifter.instanceColor) lifter.instanceColor.needsUpdate = true;
    };

    // Rings
    const WORD = wordCells(word);
    const isNarrow = wrap.clientWidth < 520;
    const S = isNarrow ? 0.35 : 0.25;        // bigger letter pixels on phones to avoid shimmer
    const rowsY = [-7.2, -4.6, -2.0];
    const smallGeo = new THREE.BoxGeometry(S * 0.9, S * 0.9, S * 0.9);
    type Pt = { p: THREE.Vector3; q: THREE.Quaternion };
    const rings: { g: THREE.Group; mesh: THREE.InstancedMesh; pts: Pt[]; speed: number }[] = [];
    rowsY.forEach((y, ri) => {
      const R = 17 + Math.random() * 2.5, C = 2 * Math.PI * R, W = WORD.w * S;
      const starts: number[] = [];
      let pos = Math.random() * C, used = 0;
      for (;;) { const gap = 1.5 + Math.random() * 7; if (used + W + gap > C) break; starts.push(pos); pos += W + gap; used += W + gap; }
      const cells: [number, number][] = [];
      starts.forEach((st) => WORD.cells.forEach(([x, yy]) => cells.push([st + x * S, yy])));
      const g = new THREE.Group(); g.rotation.y = Math.random() * Math.PI * 2; tilt.add(g);
      const mesh = new THREE.InstancedMesh(smallGeo, mat, cells.length); g.add(mesh);
      const pts = cells.map(([s, yy], i) => {
        const a = s / R;
        mesh.setColorAt(i, col.set(COLORS.text));
        return { p: new THREE.Vector3(R * Math.sin(a), y + yy * S, R * Math.cos(a)), q: new THREE.Quaternion().setFromAxisAngle(up, a) };
      });
      rings.push({ g, mesh, pts, speed: (ri % 2 ? -1 : 1) * (0.00014 + Math.random() * 0.00018) });
    });

    // Build-in queue
    type B = { m: THREE.InstancedMesh; i: number; p: THREE.Vector3; q: THREE.Quaternion; at: number };
    const build: B[] = [];
    let idx = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++, idx++) {
      const c = FRAMES.rack[y][x];
      lifter.setMatrixAt(idx, zero);
      if (c !== ".") { lifter.setColorAt(idx, col.set(PAL[c])); build.push({ m: lifter, i: idx, p: new THREE.Vector3(x - 7.5, 7.5 - y, 0), q: q0, at: Math.random() * buildMs * 0.75 }); }
    }
    rings.forEach((r) => r.pts.forEach((pt, i) => { r.mesh.setMatrixAt(i, zero); build.push({ m: r.mesh, i, p: pt.p, q: pt.q, at: 300 + Math.random() * (buildMs - 300) }); }));
    if (lifter.instanceColor) lifter.instanceColor.needsUpdate = true;
    rings.forEach((r) => { if (r.mesh.instanceColor) r.mesh.instanceColor.needsUpdate = true; });

    const t0 = performance.now();
    let building = !reduceMotion;
    const seq: [Grid, number][] = [[FRAMES.rack, 400], [FRAMES.dip, 180], [FRAMES.over, 900]];
    let si = 0, next = 0;

    const finishBuild = (now: number) => {
      building = false;
      setBuilt(true);
      rings.forEach((r) => { r.pts.forEach((pt, i) => { m4.compose(pt.p, pt.q, sv.set(1, 1, 1)); r.mesh.setMatrixAt(i, m4); }); r.mesh.instanceMatrix.needsUpdate = true; });
      setFrame(FRAMES.rack); si = 0; next = now + 400;
    };
    if (reduceMotion) finishBuild(t0);

    const stepBuild = (now: number) => {
      // If not ready, stall just short of the end so the last pixels land when data arrives
      const e = Math.min(now - t0, readyRef.current ? Infinity : buildMs * 0.9);
      const touched = new Set<THREE.InstancedMesh>();
      for (const b of build) {
        const k = Math.min(1, Math.max(0, (e - b.at) / 160));
        if (k <= 0) continue;
        const sc = k < 1 ? k * (1.25 - 0.25 * k) : 1;
        pv.copy(b.p); pv.y += (1 - k) * 0.8;
        m4.compose(pv, b.q, sv.set(sc, sc, sc));
        b.m.setMatrixAt(b.i, m4); touched.add(b.m);
      }
      touched.forEach((m) => (m.instanceMatrix.needsUpdate = true));
      if (e > buildMs + 200) finishBuild(now);
    };

    // Pointer tilt
    let tx = 0, ty = 0, cx = 0, cy = 0;
    const onMove = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 0.6;
      ty = ((e.clientY - r.top) / r.height - 0.5) * 0.35;
    };
    const onLeave = () => { tx = 0; ty = 0; };
    wrap.addEventListener("pointermove", onMove);
    wrap.addEventListener("pointerleave", onLeave);

    const resize = () => {
      const w = wrap.clientWidth, h = wrap.clientHeight;
      renderer.setSize(w, h, false);
      cam.aspect = w / h; cam.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize); ro.observe(wrap); resize();

    let raf = 0, last = performance.now();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = t - last; last = t;
      if (building) stepBuild(t);
      else if (!reduceMotion && t > next) { si = (si + 1) % 3; setFrame(seq[si][0]); next = t + seq[si][1]; }
      if (!reduceMotion) {
        rings.forEach((r) => (r.g.rotation.y += r.speed * dt));
        world.position.y = Math.sin(t * 0.0012) * 0.3;
      }
      cx += (tx - cx) * 0.06; cy += (ty - cy) * 0.06;
      world.rotation.y = cx; world.rotation.x = cy;
      renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);
    const fallback = window.setTimeout(() => setBuilt(true), buildMs + 2500);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(fallback);
      ro.disconnect();
      wrap.removeEventListener("pointermove", onMove);
      wrap.removeEventListener("pointerleave", onLeave);
      bigGeo.dispose(); smallGeo.dispose(); mat.dispose();
      renderer.dispose();
    };
  }, [word, buildMs]);

  return (
    <div
      ref={wrapRef}
      className={className}
      style={{ position: "relative", width: "100%", height, overflow: "hidden", background: COLORS.turf }}
    >
      <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} aria-hidden="true" />
      {children && (
        <div style={{
          position: "absolute", left: 0, right: 0, [navPlacement]: navOffset,
          display: "flex", justifyContent: "center", gap: 10,
          opacity: built ? 1 : 0, transform: built ? "none" : "translateY(8px)",
          transition: "opacity 700ms ease, transform 700ms ease",
          pointerEvents: built ? "auto" : "none",
        }}>
          {children}
        </div>
      )}
    </div>
  );
}

/* Usage:
import WeightroomHero from "./WeightroomHero";
import { Link } from "react-router-dom";

<WeightroomHero height="100vh" ready={!gamesLoading}>
  <Link to="/games">upcoming games</Link>
  <Link to="/models">models</Link>
</WeightroomHero>
*/
