// WeightroomHero.tsx
// Voxel lifter + an orbiting "weightroom.io" ring, with pixel-by-pixel build-in,
// and a scroll-driven scatter: every voxel floats off into space and comes back as you scroll up.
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
  sky: "#68ACE8",   // brand primary
  navy: "#09253E",  // brand dark
  light: "#E9F3FC", // page background (= --lighter)
  ink: "#141414",
  bone: "#D2A578",  // skin (tan; was #EBEBEB, too faint on the light page)
  text: "#FFFFFF",
};

const PAL: Record<string, string> = {
  K: COLORS.coral, H: COLORS.coral, R: COLORS.coral,
  G: "#8a8a8a", Y: COLORS.bone, E: COLORS.ink, B: COLORS.text, D: "#3C3C3C",  // B = body, white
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
  scatter?: { current: number };  // 0 = assembled, 1 = every voxel has floated away (read each frame, no re-render)
  children?: ReactNode;     // overlay (e.g. a scroll cue), fades in once the build-in finishes
  overlayPlacement?: "top" | "bottom";
  overlayOffset?: number | string;  // distance of the overlay from that edge
  background?: string;      // CSS background behind the (transparent) canvas
  className?: string;
}

// Background: a radial vignette (lighter centre, deep edges) behind a transparent canvas.
const BG_CENTER = "#F7FBFF", BG_MID = COLORS.light, BG_EDGE = "#B5D4F1";
const BACKGROUND = `radial-gradient(120% 90% at 50% 42%, ${BG_CENTER} 0%, ${BG_MID} 45%, ${BG_EDGE} 100%)`;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export default function WeightroomHero({
  word = "WEIGHTROOM.IO",
  height = 460,
  buildMs = 2600,
  ready = true,
  active = true,
  scatter,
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
  const scatterRef = useRef(scatter);
  // The overlay fades in once the build-in finishes (or after a fallback delay, so it never stays hidden).
  const [built, setBuilt] = useState(false);
  readyRef.current = ready;
  activeRef.current = active;
  scatterRef.current = scatter;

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
    // Depth cue: the far side of the ring fades a little toward the background.
    const fog = new THREE.Fog(BG_MID, 58, 112);   // range follows the camera distance (set in resize)
    scene.fog = fog;
    const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 300);
    const LOOK_Y = -1.6;   // vertical centre of lifter + tilted ring, so the scene sits mid-screen

    // One light source: a spotlight above and in front, to the right, is the only directional light, so every
    // shadow falls away from the same point. A soft sky/ground fill (no direction of its own) keeps the shaded
    // faces from going black. three r155+ uses physical units; decay 0 keeps the spot's brightness distance-free.
    scene.add(new THREE.HemisphereLight(0xffffff, 0x5d86b0, 1.15));
    const key = new THREE.SpotLight(0xffffff, 3.1, 0, 0.62, 0.35, 0);
    key.position.set(16, 30, 26);
    key.target.position.set(0, LOOK_Y - 1.5, 0);
    scene.add(key.target);
    key.castShadow = true;
    key.shadow.mapSize.set(isNarrow ? 1024 : 2048, isNarrow ? 1024 : 2048);
    key.shadow.camera.near = 15;
    key.shadow.camera.far = 110;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    scene.add(key);

    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const world = new THREE.Group(); scene.add(world);
    const tilt = new THREE.Group(); tilt.rotation.x = rand(0.17, 0.23); tilt.rotation.z = rand(-0.03, 0.03); world.add(tilt);

    const m4 = new THREE.Matrix4(), col = new THREE.Color(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const up = new THREE.Vector3(0, 1, 0), sv = new THREE.Vector3(), pv = new THREE.Vector3(), q0 = new THREE.Quaternion();

    // Invisible floor that only shows shadows: grounds the lifter and catches the letters' shadows.
    const FLOOR_Y = -8.05;   // just under the lifter's feet (bottom row centre -7.5, half-box 0.47)
    const floorGeo = new THREE.CircleGeometry(30, 48);
    const floorMat = new THREE.ShadowMaterial({ color: 0x09253e, opacity: 0.24 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR_Y; floor.receiveShadow = true;
    tilt.add(floor);

    const bigGeo = new THREE.BoxGeometry(0.94, 0.94, 0.94);
    const lifter = new THREE.InstancedMesh(bigGeo, mat, 256);
    lifter.castShadow = true; lifter.receiveShadow = true;
    world.add(lifter);
    let curFrame: Grid = FRAMES.rack;
    const setFrame = (rows: Grid) => {
      curFrame = rows;
      let i = 0;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++, i++) {
        const c = rows[y][x];
        if (c === ".") lifter.setMatrixAt(i, zero);
        else { m4.makeTranslation(x - 7.5, 7.5 - y, 0); lifter.setMatrixAt(i, m4); lifter.setColorAt(i, col.set(PAL[c])); }
      }
      lifter.instanceMatrix.needsUpdate = true;
      if (lifter.instanceColor) lifter.instanceColor.needsUpdate = true;
    };

    // One ring at mid height, with 5-6 evenly spaced copies of the word filling its circumference.
    // Radius, height, the gaps (a little uneven), letter wobble, tilt, start angle and direction vary per load.
    const WORD = wordCells(word);
    const R = rand(17.5, 19), C = 2 * Math.PI * R;
    const ringY = -4.6 + rand(-0.3, 0.3);
    const copies = isNarrow ? 5 : 6;
    // Letter-pixel size: bigger on phones to avoid shimmer, but never so big the copies overlap.
    const S = Math.min(isNarrow ? 0.35 : 0.25, (C * 0.9) / (copies * WORD.w));
    const smallGeo = new THREE.BoxGeometry(S * 0.9, S * 0.9, S * 0.9);
    type Pt = { p: THREE.Vector3; q: THREE.Quaternion };
    const slot = C / copies, slack = slot - WORD.w * S;
    const cells: [number, number, number][] = [];
    for (let c = 0; c < copies; c++) {
      const at = c * slot + rand(-0.25, 0.25) * slack, dy = rand(-0.12, 0.12);
      WORD.cells.forEach(([x, yy]) => cells.push([at + x * S, yy, dy]));
    }
    const ringGroup = new THREE.Group();
    ringGroup.rotation.y = Math.random() * Math.PI * 2;
    ringGroup.rotation.x = rand(-0.02, 0.02); ringGroup.rotation.z = rand(-0.02, 0.02);
    tilt.add(ringGroup);
    const ringMesh = new THREE.InstancedMesh(smallGeo, mat, cells.length);
    ringMesh.castShadow = true; ringMesh.receiveShadow = true;
    ringGroup.add(ringMesh);
    const ringPts: Pt[] = cells.map(([sx, yy, dy], i) => {
      const a = sx / R;
      ringMesh.setColorAt(i, col.set(COLORS.sky));   // the word: brand sky blue
      return { p: new THREE.Vector3(R * Math.sin(a), ringY + dy + yy * S, R * Math.cos(a)), q: new THREE.Quaternion().setFromAxisAngle(up, a) };
    });
    const ringSpeed = (Math.random() < 0.5 ? -1 : 1) * rand(0.00006, 0.00017);
    const rings = [{ g: ringGroup, mesh: ringMesh, pts: ringPts, speed: ringSpeed }];

    // Scatter: each voxel gets its own drift direction (mostly outward from the centre), distance, start point
    // within the scroll and tumble. Positions are a pure function of the scroll amount, so scrolling back
    // up reassembles everything exactly.
    type Fly = { d: THREE.Vector3; t: number; ax: THREE.Vector3; spin: number };
    const randUnit = () => new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();
    const mkFly = (out: THREE.Vector3): Fly => {
      const d = randUnit().addScaledVector(out, 0.9).normalize();
      d.z *= 0.55;   // keep most of the drift sideways and away, not straight into the camera
      return { d: d.multiplyScalar(reduceMotion ? 0 : rand(22, 70)), t: rand(0, 0.45), ax: randUnit(), spin: reduceMotion ? 0 : rand(1.5, 6) };
    };
    const lifterFly = Array.from({ length: 256 }, (_, i) => mkFly(new THREE.Vector3((i % 16) - 7.5, 7.5 - Math.floor(i / 16), 0).normalize()));
    const ringFly = ringPts.map((pt) => mkFly(new THREE.Vector3(pt.p.x, 0, pt.p.z).normalize()));
    const qs = new THREE.Quaternion();
    const flyAt = (f: Fly, s: number) => Math.min(1, Math.max(0, (s - f.t) / 0.55));   // this voxel's own 0..1
    const placeScattered = (s: number) => {
      let i = 0;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++, i++) {
        const f = lifterFly[i], k = flyAt(f, s), sc = 1 - k * k * k;
        if (curFrame[y][x] === "." || sc <= 0.001) { lifter.setMatrixAt(i, zero); continue; }
        pv.set(x - 7.5, 7.5 - y, 0).addScaledVector(f.d, k * k);
        qs.setFromAxisAngle(f.ax, f.spin * k);
        m4.compose(pv, qs, sv.set(sc, sc, sc));
        lifter.setMatrixAt(i, m4);
      }
      lifter.instanceMatrix.needsUpdate = true;
      ringPts.forEach((pt, j) => {
        const f = ringFly[j], k = flyAt(f, s), sc = 1 - k * k * k;
        if (sc <= 0.001) { ringMesh.setMatrixAt(j, zero); return; }
        pv.copy(pt.p).addScaledVector(f.d, k * k);
        qs.setFromAxisAngle(f.ax, f.spin * k).multiply(pt.q);
        m4.compose(pv, qs, sv.set(sc, sc, sc));
        ringMesh.setMatrixAt(j, m4);
      });
      ringMesh.instanceMatrix.needsUpdate = true;
    };
    const placeRing = () => {
      ringPts.forEach((pt, i) => { m4.compose(pt.p, pt.q, sv.set(1, 1, 1)); ringMesh.setMatrixAt(i, m4); });
      ringMesh.instanceMatrix.needsUpdate = true;
    };

    // Background: slow drifting voxels far behind the scene, with a little parallax.
    const N_DUST = isNarrow ? 40 : 90;
    const dustGeo = new THREE.BoxGeometry(1, 1, 1);
    const dustMat = new THREE.MeshBasicMaterial({ color: 0x68ace8, transparent: true, opacity: 0.16, fog: false, depthWrite: false });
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
      placeRing();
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
      const dist = Math.min(cam.aspect < 0.8 ? 84 : 78, Math.max(54, halfW / (tanV * cam.aspect)));
      // On tall / narrow screens (phones) the ring also shrinks a little, so more of it fits across the screen.
      ringGroup.scale.setScalar(Math.min(1, Math.max(0.75, 0.55 + 0.45 * cam.aspect)));
      cam.position.set(0, LOOK_Y + 1.2, dist);
      fog.near = dist + 4; fog.far = dist + 58;   // starts just behind the lifter, so only the far side of the ring fades
      cam.lookAt(0, LOOK_Y, 0);
      cam.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize); ro.observe(wrap); resize();

    let raf = 0, last = performance.now(), wasScattered = false;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(t - last, 100); last = t;
      if (!activeRef.current) return;
      const s = Math.min(1, Math.max(0, scatterRef.current?.current ?? 0));
      if (building && s > 0.01) finishBuild(t);   // scrolled away mid build-in: snap to the built state first
      if (building) stepBuild(t);
      // The lifting loop holds still while scattered (frame and colours frozen) and resumes once reassembled.
      else if (s > 0) next = t + seq[si][1];
      else if (!reduceMotion && t > next) { si = (si + 1) % 3; setFrame(seq[si][0]); next = t + seq[si][1]; }
      if (!building) {
        if (s > 0) { placeScattered(s); wasScattered = true; }
        else if (wasScattered) { setFrame(curFrame); placeRing(); wasScattered = false; }
      }
      // Fully scattered: nothing casts a shadow any more, so stop drawing the voxels and the shadow pass
      // (the background voxels keep drifting behind the page).
      const gone = s >= 0.999;
      lifter.visible = ringMesh.visible = floor.visible = !gone;
      renderer.shadowMap.autoUpdate = !gone;
      floorMat.opacity = 0.32 * (1 - s);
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
