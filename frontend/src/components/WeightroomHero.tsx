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
  active?: boolean;         // false pauses rendering (e.g. scrolled out of view)
  children?: ReactNode;     // overlay (e.g. a scroll cue), fades in once the build-in finishes
  overlayPlacement?: "top" | "bottom";
  overlayOffset?: number | string;  // distance of the overlay from that edge
  background?: string;      // CSS background behind the (transparent) canvas
  className?: string;
}

// Background: a radial vignette (lighter centre, deep edges) behind a transparent canvas.
const BG_CENTER = "#2A9461", BG_MID = COLORS.turf, BG_EDGE = "#0C3F27";
const BACKGROUND = `radial-gradient(120% 90% at 50% 42%, ${BG_CENTER} 0%, ${BG_MID} 45%, ${BG_EDGE} 100%)`;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export default function WeightroomHero({
  word = "WEIGHTROOM.IO",
  height = 460,
  buildMs = 2600,
  ready = true,
  active = true,
  children,
  overlayPlacement = "bottom",
  overlayOffset = "clamp(20px, 4vh, 40px)",
  background = BACKGROUND,
  className,
}: WeightroomHeroProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const readyRef = useRef(ready);
  const activeRef = useRef(active);
  // The overlay fades in once the build-in finishes (or after a fallback delay, so it never stays hidden).
  const [built, setBuilt] = useState(false);
  readyRef.current = ready;
  activeRef.current = active;

  useEffect(() => {
    const wrap = wrapRef.current!, canvas = canvasRef.current!;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isNarrow = wrap.clientWidth < 520;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    // Depth cue: the far side of the rings fades a little toward the background.
    scene.fog = new THREE.Fog(BG_MID, 58, 112);
    const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 300);
    const LOOK_Y = -1.6;   // vertical centre of lifter + tilted rings, so the scene sits mid-screen

    // three r155+ uses physical light units. Hemisphere fill + a key light from upper right
    // (casts the shadows) + a faint coral rim from behind-left to separate edges from the background.
    scene.add(new THREE.HemisphereLight(0xffffff, 0x0b3d26, 1.7));
    const key = new THREE.DirectionalLight(0xffffff, 2.3);
    key.position.set(14, 26, 22);
    key.castShadow = true;
    key.shadow.mapSize.set(isNarrow ? 1024 : 2048, isNarrow ? 1024 : 2048);
    Object.assign(key.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 90 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffb08a, 0.9);
    rim.position.set(-18, 6, -20);
    scene.add(rim);

    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const world = new THREE.Group(); scene.add(world);
    const tilt = new THREE.Group(); tilt.rotation.x = rand(0.17, 0.23); tilt.rotation.z = rand(-0.03, 0.03); world.add(tilt);

    const m4 = new THREE.Matrix4(), col = new THREE.Color(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const up = new THREE.Vector3(0, 1, 0), sv = new THREE.Vector3(), pv = new THREE.Vector3(), q0 = new THREE.Quaternion();

    // Invisible floor that only shows shadows: grounds the lifter and catches the letters' shadows.
    const FLOOR_Y = -8.05;   // just under the lifter's feet (bottom row centre -7.5, half-box 0.47)
    const floorGeo = new THREE.CircleGeometry(30, 48);
    const floorMat = new THREE.ShadowMaterial({ color: 0x03160d, opacity: 0.32 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR_Y; floor.receiveShadow = true;
    tilt.add(floor);

    const bigGeo = new THREE.BoxGeometry(0.94, 0.94, 0.94);
    const lifter = new THREE.InstancedMesh(bigGeo, mat, 256);
    lifter.castShadow = true; lifter.receiveShadow = true;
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

    // Rings: radius, height, gap between words, letter wobble, tilt and speed all vary a little per load.
    const WORD = wordCells(word);
    const S = isNarrow ? 0.35 : 0.25;        // bigger letter pixels on phones to avoid shimmer
    const rowsY = [-7.2, -4.6, -2.0].map((y) => y + rand(-0.3, 0.3));
    const radii = [rand(16.5, 18), rand(17.5, 19), rand(18.5, 20.5)].sort(() => Math.random() - 0.5);
    const smallGeo = new THREE.BoxGeometry(S * 0.9, S * 0.9, S * 0.9);
    type Pt = { p: THREE.Vector3; q: THREE.Quaternion };
    const rings: { g: THREE.Group; mesh: THREE.InstancedMesh; pts: Pt[]; speed: number }[] = [];
    rowsY.forEach((y, ri) => {
      const R = radii[ri], C = 2 * Math.PI * R, W = WORD.w * S;
      const starts: { at: number; dy: number }[] = [];
      let pos = Math.random() * C, used = 0;
      for (;;) {
        const gap = rand(1.5, 8.5);
        if (used + W + gap > C) break;
        starts.push({ at: pos, dy: rand(-0.12, 0.12) });
        pos += W + gap; used += W + gap;
      }
      const cells: [number, number, number][] = [];
      starts.forEach(({ at, dy }) => WORD.cells.forEach(([x, yy]) => cells.push([at + x * S, yy, dy])));
      const g = new THREE.Group();
      g.rotation.y = Math.random() * Math.PI * 2;
      g.rotation.x = rand(-0.02, 0.02); g.rotation.z = rand(-0.02, 0.02);   // rings not quite parallel
      tilt.add(g);
      const mesh = new THREE.InstancedMesh(smallGeo, mat, cells.length);
      mesh.castShadow = true; mesh.receiveShadow = true;
      g.add(mesh);
      const pts = cells.map(([s, yy, dy], i) => {
        const a = s / R;
        mesh.setColorAt(i, col.set(COLORS.text));
        return { p: new THREE.Vector3(R * Math.sin(a), y + dy + yy * S, R * Math.cos(a)), q: new THREE.Quaternion().setFromAxisAngle(up, a) };
      });
      rings.push({ g, mesh, pts, speed: (ri % 2 ? -1 : 1) * rand(0.00012, 0.00034) });
    });

    // Background: slow drifting voxels far behind the scene, with a little parallax.
    const N_DUST = isNarrow ? 40 : 90;
    const dustGeo = new THREE.BoxGeometry(1, 1, 1);
    const dustMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, fog: false, depthWrite: false });
    const dust = new THREE.InstancedMesh(dustGeo, dustMat, N_DUST);
    const dustGroup = new THREE.Group(); dustGroup.add(dust); scene.add(dustGroup);
    const DUST_H = 90;
    const motes = Array.from({ length: N_DUST }, () => ({
      x: rand(-80, 80), y: rand(-DUST_H / 2, DUST_H / 2), z: rand(-70, -30),
      s: rand(0.35, 1.1), v: rand(0.0006, 0.0018), r: rand(0, Math.PI), vr: rand(-0.0004, 0.0004),
    }));
    const dq = new THREE.Quaternion(), de = new THREE.Euler();
    const placeDust = (dt: number) => {
      motes.forEach((m, i) => {
        m.y += m.v * dt; m.r += m.vr * dt;
        if (m.y > DUST_H / 2) { m.y = -DUST_H / 2; m.x = rand(-80, 80); }
        dq.setFromEuler(de.set(m.r, m.r * 0.7, 0));
        m4.compose(pv.set(m.x, m.y, m.z), dq, sv.set(m.s, m.s, m.s));
        dust.setMatrixAt(i, m4);
      });
      dust.instanceMatrix.needsUpdate = true;
    };
    placeDust(0);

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
      cam.aspect = w / h;
      // Pull back on tall/narrow screens so most of the ring width stays in frame (capped so the lifter stays big).
      const halfW = 19, tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      const dist = Math.min(78, Math.max(54, halfW / (tanV * cam.aspect)));
      cam.position.set(0, LOOK_Y + 1.2, dist);
      cam.lookAt(0, LOOK_Y, 0);
      cam.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize); ro.observe(wrap); resize();

    let raf = 0, last = performance.now();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(t - last, 100); last = t;
      if (!activeRef.current) return;
      if (building) stepBuild(t);
      else if (!reduceMotion && t > next) { si = (si + 1) % 3; setFrame(seq[si][0]); next = t + seq[si][1]; }
      if (!reduceMotion) {
        rings.forEach((r) => (r.g.rotation.y += r.speed * dt));
        world.position.y = Math.sin(t * 0.0012) * 0.3;
        placeDust(dt);
      }
      cx += (tx - cx) * 0.06; cy += (ty - cy) * 0.06;
      world.rotation.y = cx; world.rotation.x = cy;
      dustGroup.rotation.y = cx * 0.25; dustGroup.rotation.x = cy * 0.25;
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
      floorGeo.dispose(); floorMat.dispose(); dustGeo.dispose(); dustMat.dispose();
      renderer.dispose();
    };
  }, [word, buildMs]);

  return (
    <div
      ref={wrapRef}
      className={className}
      style={{ position: "relative", width: "100%", height, overflow: "hidden", background }}
    >
      <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} aria-hidden="true" />
      {children && (
        <div style={{
          position: "absolute", left: 0, right: 0, [overlayPlacement]: overlayOffset,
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


<WeightroomHero height="100vh" ready={!gamesLoading}>
  <button onClick={scrollDown}>scroll</button>
</WeightroomHero>
*/
