// cohort-field.js
// StudyPath AI: a field of real student records (one particle per student) that morphs between
// five 3D formations under a choreographed camera. Dependency-free WebGL2 with a Canvas2D fallback.
//
//   import { createCohortField } from './gl/cohort-field.js';
//   const field = createCohortField(canvas, { data, stride: 7, count, colors, maxDpr: 2 });
//   field.setProgress(scrollFraction * (field.formations.length - 1));
import {
  FORMATIONS, NF, POSE, VIS, analyseCohort, buildEncodings, encodeStudent, createLayout, computeLayout,
  decodeJS, buildLines,
} from './cohort-layout.js';
import {
  clamp, lerp, damp, springStep, smootherstep01, easeInOutCubic, wrapAngle, perspective, poseBasis,
  viewFromBasis, mul4, projectClip, parseColor,
} from './cohort-math.js';
import { createWebGLRenderer } from './cohort-webgl.js';
import { createCanvas2DRenderer } from './cohort-canvas2d.js';
import { due, drawInterval, refreshInterval, drawEvery } from './frame-clock.js';

const NEAR = 0.05, FAR = 80;
// Adaptive quality steps. The field steps down when the GPU cannot keep up and back up when it can.
const QUALITY = [
  { scale: 1, bloom: true }, { scale: 0.82, bloom: true }, { scale: 0.68, bloom: true }, { scale: 0.55, bloom: false },
];
// Ordinary (1x) screens are supersampled: the field is drawn larger than the screen and scaled
// down, so every screen pixel is an average of several rendered ones. That is what makes small
// particles look crisp instead of pixelated. Up to 2x on a small canvas, never below 1.35x,
// within a pixel budget so a full-screen window stays fast.
const SUPERSAMPLE = 2, SUPERSAMPLE_MIN = 1.35, SUPERSAMPLE_PIXELS = 3.1e6, MAX_PIXELS = 6.5e6, MAX_PIXELS_TOUCH = 3e6;
// Dynamic resolution: full sharpness while the particles hold a formation. While they are in
// flight between formations (motion-streaked anyway) or dimmed to a backdrop behind the page's
// panels, the scene is drawn with fewer pixels, which is where the frames are won.
const DRS_FLIGHT = 0.7, DRS_DIM = 0.62;
// Per transition i -> i+1: camera flight bumps [distance mul, azimuth, elevation] and particle arcs [side, up, toCamera, swirl].
const TRANS_CAM = [[-0.3, 0.15, -0.02], [0.18, 0.3, 0.06], [0.15, -0.25, 0.08], [0.2, 0.35, 0.1]];
const JUMP_CAM = [0.25, 0.0, 0.08];
const TRANS_ARC = [[0.35, 0.15, 0.18, 0.5], [0.5, 0.2, 0.08, 0.6], [0.2, 0.6, 0.05, 0.45], [0.55, -0.1, 0.06, 0.75]];
const JUMP_ARC = [0.4, 0.3, 0.15, 0.65];
// Cursor wake: sample 0 is the live cursor, the rest are dropped along its path and fade out.
const TRAIL = 8, TRAIL_RADIUS = 0.15, TRAIL_FADE = 0.7, TRAIL_STEP = 0.07;
const DEFAULT_COLORS = { low: '#ff5a4f', average: '#ffb238', good: '#35e0d0', excellent: '#c8ff4d', neutral: '#cfd6e4', focus: '#ffffff' };

function makeCam() {
  return {
    vp: new Float32Array(16), view: new Float32Array(16), proj: new Float32Array(16), basis: new Float32Array(12),
    eye: new Float32Array(3), dof: new Float32Array(3), fog: new Float32Array(2), shift: new Float32Array(2), sizeScale: 1,
  };
}

// Slow autonomous camera motion per formation (bounded, so long sessions never drift away).
function applyDrift(fi, t, p) {
  if (fi === 0) {
    p[3] += 0.16 * Math.sin(t * 0.021); p[4] += 0.025 * Math.sin(t * 0.033 + 1);
    p[5] *= 1 + 0.035 * Math.sin(t * 0.027); p[7] += 0.02 * Math.sin(t * 0.018);
  } else if (fi === 1) { p[3] += 0.3 * Math.sin(t * 0.085); p[4] += 0.06 * Math.sin(t * 0.061 + 0.5); }
  else if (fi === 2) { p[3] += 0.12 * Math.sin(t * 0.06); p[4] += 0.04 * Math.sin(t * 0.047 + 2); }
  else if (fi === 3) { p[3] += 0.16 * Math.sin(t * 0.05 + 1); p[4] += 0.02 * Math.sin(t * 0.04); }
  else { p[3] += 0.12 * Math.sin(t * 0.04); p[4] += 0.03 * Math.sin(t * 0.035 + 1); }
}

function lerpPose(out, a, b, k) {
  out[0] = lerp(a[0], b[0], k); out[1] = lerp(a[1], b[1], k); out[2] = lerp(a[2], b[2], k);
  out[3] = a[3] + wrapAngle(b[3] - a[3]) * k;
  out[4] = lerp(a[4], b[4], k);
  out[5] = Math.exp(lerp(Math.log(a[5]), Math.log(b[5]), k));
  out[6] = lerp(a[6], b[6], k); out[7] = lerp(a[7], b[7], k);
  out[8] = lerp(a[8], b[8], k); out[9] = lerp(a[9], b[9], k);
}

function lerpVis(out, a, b, k) { for (let i = 0; i < VIS; i++) out[i] = lerp(a[i], b[i], k); }

export function createCohortField(canvas, options = {}) {
  const opts = options || {};
  const mq = (q) => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false);
  const reduced = opts.reducedMotion != null ? !!opts.reducedMotion : mq('(prefers-reduced-motion: reduce)');
  const coarse = mq('(hover: none) and (pointer: coarse)');
  const maxDpr = Number.isFinite(+opts.maxDpr) && +opts.maxDpr > 0 ? +opts.maxDpr : 2;

  // ---------------------------------------------------------------- data + static GPU model
  const data = opts.data instanceof Uint8Array ? opts.data : (opts.data ? new Uint8Array(opts.data.buffer || opts.data) : new Uint8Array(0));
  const co = analyseCohort(data, opts.stride, opts.count);
  const enc = buildEncodings(co);
  const model = { n: co.n, forms: enc.forms, meta: enc.meta, lines: buildLines(co) };
  const L = createLayout();

  // ---------------------------------------------------------------- frame state shared with renderers
  const colors = Object.assign({}, DEFAULT_COLORS, opts.colors || {});
  const F = {
    n: co.n, mode: reduced ? 1 : 0, bufW: 0, bufH: 0, aspect: 1, L,
    idxA: 0, idxB: 1, idxC: 1, mix: 0, jump: 0, mixPrev: 0, jumpPrev: 0,
    time: 0, timePrev: 0, motion: reduced ? 0 : 1, streamT: 0,
    arc: new Float32Array(4), arcC: new Float32Array(JUMP_ARC), streak: 0, maxStreak: 64,
    cam: makeCam(), prevVP: new Float32Array(16), statCams: [makeCam(), makeCam(), makeCam(), makeCam(), makeCam()],
    shift: new Float32Array(2), shiftPrev: new Float32Array(2), pageOff: new Float32Array(2),
    trail: new Float32Array(TRAIL * 4), trailV: new Float32Array(TRAIL * 2), minPx: 1, maxPx: 64, near: NEAR,
    colors: new Float32Array(12), neutral: new Float32Array(3), focusColor: new Float32Array(3), lineColor: new Float32Array(3),
    colorMix: 1, hi: new Float32Array([1, 1, 1, 1]), intensity: 1, bloom: 0,
    setW: new Float32Array(2), reflect: false,
    layerCount: 0, layerIdx: new Int32Array(3), layerAlpha: new Float32Array(3),
    focusOn: false, focusPos: new Float32Array(3), focusAlpha: 0, focusPx: 40, focusCam: 0, pulse: reduced ? 0 : 1,
    measureGpu: !!opts.measureGpu, drs: 1,
  };
  ['low', 'average', 'good', 'excellent'].forEach((k, i) => F.colors.set(parseColor(colors[k], parseColor(DEFAULT_COLORS[k], [1, 1, 1])), i * 3));
  F.neutral.set(parseColor(colors.neutral, [0.81, 0.84, 0.89]));
  F.focusColor.set(parseColor(colors.focus, [1, 1, 1]));
  for (let i = 0; i < 3; i++) F.lineColor[i] = lerp(F.neutral[i], [0.55, 0.7, 1.0][i], 0.3);

  // ---------------------------------------------------------------- animated state
  const init = opts.initial || {};
  const p0 = clamp(Number.isFinite(+init.progress) ? +init.progress : 0, 0, NF - 1);
  const st = {
    p: { x: p0, v: 0 }, pTarget: p0,
    tweenOn: false, tweenFrom: 0, tweenTo: 0, tweenStart: 0, tweenDur: 1, tweenResolve: null,
    jumpOn: false, jumpTarget: 0, j: 0, jFrom: 0, jTo: 1, jStart: 0, jDur: 1, jResolvers: [], queue: null,
    colorMix: Number.isFinite(+init.colorMix) ? clamp(+init.colorMix, 0, 1) : 1, colorMixT: 0,
    intensity: Number.isFinite(+init.intensity) ? clamp(+init.intensity, 0, 1) : 1, intensityT: 0,
    hi: new Float32Array([1, 1, 1, 1]), hiT: new Float32Array([1, 1, 1, 1]),
    offX: { x: 0, v: 0 }, offY: { x: 0, v: 0 }, offTX: 0, offTY: 0,
    ptrActive: false, ptrX: 0, ptrY: 0, ptrTX: 0, ptrTY: 0, ptrS: 0,
    pfX: 0, pfY: 0, pvX: 0, pvY: 0, pfOn: false, wakeX: 0, wakeY: 0, wakeNext: 1,
    focusOn: false, focusAlpha: 0, focusAlphaT: 0, fEnc: new Float32Array(20), fCls: 0, fTrans: 1, fFrom: new Float32Array(3),
    time: 0, streamT: 0, drs: 1,
  };
  st.colorMixT = st.colorMix; st.intensityT = st.intensity;
  if (Array.isArray(init.offset)) { st.offX.x = st.offTX = +init.offset[0] || 0; st.offY.x = st.offTY = +init.offset[1] || 0; }

  // ---------------------------------------------------------------- renderer / mode
  let mode = 'webgl2', renderer = null, activeCanvas = canvas, overlay = null, savedDisplay = '', savedId = '';
  let started = false, destroyed = false, ioVisible = true, lostPending = false, lostTimer = 0;
  let raf = 0, lastNow = 0, needResize = true, zero = true, firstFrame = true, lastDpr = 0;
  let level = 0, perfAcc = 0, perfCnt = 0, perfLate = 0, warmUntil = 6;
  let late = 0, calm = 0, trial = null, holdUntil = 0, downHold = 15, upHoldUntil = 0, upHold = 20;
  let fps = 60, frameMs = 16.7, lockedLevel = false;
  const cssSize = { w: 0, h: 0, dpr: 1 };
  const info = { fps: 60, progress: p0, time: 0 };
  const W = new Float32Array(NF);
  const PA = new Float32Array(POSE), PB = new Float32Array(POSE), PC = new Float32Array(POSE), PCur = new Float32Array(POSE);
  const VA = new Float32Array(VIS), VB = new Float32Array(VIS), VC = new Float32Array(VIS), VCur = new Float32Array(VIS);
  const T1 = new Float32Array(5), T2 = new Float32Array(5), T3 = new Float32Array(5), TF = new Float32Array(3), CLIP = new Float32Array(3);

  const hooks = {
    onLost() {
      lostPending = true; haltLoop();
      clearTimeout(lostTimer);
      lostTimer = setTimeout(() => { if (lostPending && !destroyed) fallback2D('context lost and not restored'); }, 3000);
    },
    onRestored() { lostPending = false; clearTimeout(lostTimer); needResize = true; firstFrame = true; updateRunning(); },
    onFail(err) { lostPending = false; clearTimeout(lostTimer); fallback2D(err); },
  };

  function fallback2D(reason) {
    if (destroyed || mode === 'canvas2d') return;
    if (reason && typeof console !== 'undefined') console.warn('[cohort-field] switching to canvas2d:', reason);
    lostPending = false;
    clearTimeout(lostTimer);
    if (renderer) { try { renderer.destroy(); } catch (e) { /* ignore */ } }
    renderer = createCanvas2DRenderer(canvas, model); // works only if the canvas never had a GL context
    if (!renderer && canvas.parentNode) {
      const c2 = document.createElement('canvas');
      c2.className = canvas.className;
      c2.style.cssText = canvas.style.cssText;
      for (const a of ['aria-hidden', 'role', 'aria-label']) if (canvas.hasAttribute(a)) c2.setAttribute(a, canvas.getAttribute(a));
      if (canvas.id) { savedId = canvas.id; canvas.removeAttribute('id'); c2.id = savedId; }
      canvas.parentNode.insertBefore(c2, canvas.nextSibling);
      savedDisplay = canvas.style.display;
      canvas.style.display = 'none';
      overlay = c2; activeCanvas = c2;
      if (ro) { ro.disconnect(); ro.observe(c2); }
      if (io) { io.disconnect(); io.observe(c2); }
      renderer = createCanvas2DRenderer(c2, model);
    }
    mode = 'canvas2d';
    F.bloom = 0;
    needResize = true;
    doResize();
    requestDraw();
  }

  let ro = null, io = null;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // ---------------------------------------------------------------- camera helpers
  function poseInto(fi, drift, P, V) {
    const o = fi * POSE, ov = fi * VIS;
    for (let k = 0; k < POSE; k++) P[k] = L.pose[o + k];
    for (let k = 0; k < VIS; k++) V[k] = L.vis[ov + k];
    if (drift) applyDrift(fi, st.time, P);
  }

  function camFromPose(cam, P, V) {
    const b = cam.basis;
    poseBasis(b, P[0], P[1], P[2], P[3], P[4], P[5], P[7]);
    viewFromBasis(cam.view, b);
    perspective(cam.proj, P[6], F.aspect, NEAR, FAR);
    mul4(cam.vp, cam.proj, cam.view);
    cam.eye[0] = b[0]; cam.eye[1] = b[1]; cam.eye[2] = b[2];
    cam.sizeScale = (Math.max(1, F.bufH) / 2) / Math.tan(P[6] / 2);
    const minWH = Math.max(1, Math.min(F.bufW, F.bufH));
    cam.dof[0] = P[5] * V[0]; cam.dof[1] = V[1] * minWH; cam.dof[2] = V[2] * minWH;
    cam.fog[0] = P[5] * V[3]; cam.fog[1] = P[5] * V[4];
    cam.shift[0] = P[8]; cam.shift[1] = P[9];
  }

  // ---------------------------------------------------------------- resize
  function doResize() {
    needResize = false;
    const c = activeCanvas;
    const cw = c.clientWidth || 0, ch = c.clientHeight || 0;
    cssSize.w = cw; cssSize.h = ch;
    lastDpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (cw < 1 || ch < 1) { zero = true; F.bufW = F.bufH = 0; return; }
    zero = false;
    let dpr = Math.min(lastDpr, maxDpr);
    if (mode === 'webgl2') {
      if (lastDpr < 1.5 && !coarse) {
        const fit = Math.sqrt(SUPERSAMPLE_PIXELS / (cw * ch));
        dpr = Math.max(dpr, lastDpr * clamp(fit / lastDpr, SUPERSAMPLE_MIN, SUPERSAMPLE));
      }
      const cap = coarse ? MAX_PIXELS_TOUCH : MAX_PIXELS;
      dpr = Math.min(dpr, Math.max(1, Math.sqrt(cap / (cw * ch))));
      dpr *= QUALITY[level].scale;
    }
    dpr = Math.max(0.5, dpr);
    let bw = Math.max(1, Math.round(cw * dpr)), bh = Math.max(1, Math.round(ch * dpr));
    const maxS = (renderer && renderer.maxSize) || 4096;
    if (bw > maxS || bh > maxS) { const s = maxS / Math.max(bw, bh); bw = Math.floor(bw * s); bh = Math.floor(bh * s); }
    if (c.width !== bw) c.width = bw;
    if (c.height !== bh) c.height = bh;
    F.bufW = bw; F.bufH = bh; cssSize.dpr = bw / cw;
    F.aspect = cw / ch;
    computeLayout(co, F.aspect, L);
    for (let f = 0; f < NF; f++) { poseInto(f, false, PA, VA); camFromPose(F.statCams[f], PA, VA); }
    const minWH = Math.min(bw, bh);
    F.minPx = 0.75 * cssSize.dpr;
    F.maxPx = 0.045 * minWH;
    F.maxStreak = 0.09 * minWH;
    F.focusPx = clamp(0.05 * minWH, 28 * cssSize.dpr, 80 * cssSize.dpr);
    firstFrame = true;
    update(0, now());
    firstFrame = true; // the camera may have jumped: no motion streaks on the next frame
  }

  // ---------------------------------------------------------------- focus
  function focusWorld(out) {
    const e = st.fEnc, c = st.fCls, m = F.motion;
    if (F.mode === 1) {
      decodeJS(F.focusCam, e, F.focusCam * 4, c, L, st.time, 0, T1);
      out[0] = T1[0]; out[1] = T1[1]; out[2] = T1[2];
    } else {
      decodeJS(F.idxA, e, F.idxA * 4, c, L, st.time, m, T1);
      decodeJS(F.idxB, e, F.idxB * 4, c, L, st.time, m, T2);
      const k = smootherstep01(F.mix);
      out[0] = lerp(T1[0], T2[0], k); out[1] = lerp(T1[1], T2[1], k); out[2] = lerp(T1[2], T2[2], k);
      if (F.jump > 0) {
        decodeJS(F.idxC, e, F.idxC * 4, c, L, st.time, m, T3);
        const kj = smootherstep01(F.jump);
        out[0] = lerp(out[0], T3[0], kj); out[1] = lerp(out[1], T3[1], kj); out[2] = lerp(out[2], T3[2], kj);
      }
    }
    if (st.fTrans < 1) {
      const k = easeInOutCubic(st.fTrans), fr = st.fFrom;
      const len = Math.hypot(fr[0], fr[1], fr[2]);
      out[0] += fr[0] * (1 - k); out[1] += fr[1] * (1 - k) + len * 0.3 * Math.sin(Math.PI * k); out[2] += fr[2] * (1 - k);
    }
    return out;
  }

  // ---------------------------------------------------------------- per-frame update (no allocations)
  function resolveTween(v) { const r = st.tweenResolve; st.tweenResolve = null; st.tweenOn = false; if (r) r(v); }
  function resolveJump(v) { const rs = st.jResolvers; st.jResolvers = []; for (let i = 0; i < rs.length; i++) rs[i](v); }

  function update(dt, tNow) {
    // progress: timed tween, else critically damped spring towards the scrub target
    if (st.tweenOn) {
      const u = clamp((tNow - st.tweenStart) / (st.tweenDur * 1000), 0, 1);
      const val = lerp(st.tweenFrom, st.tweenTo, 0.5 - 0.5 * Math.cos(Math.PI * u)); // gentle: camera/particles add their own easing
      st.p.v = dt > 0 ? (val - st.p.x) / dt : 0;
      st.p.x = st.pTarget = val;
      if (u >= 1) { st.p.x = st.pTarget = st.tweenTo; st.p.v = 0; resolveTween(true); }
    } else if (dt > 0) {
      springStep(st.p, st.pTarget, 14, dt);
      if (Math.abs(st.p.x - st.pTarget) < 1e-5 && Math.abs(st.p.v) < 1e-5) { st.p.x = st.pTarget; st.p.v = 0; }
    }
    st.p.x = clamp(st.p.x, 0, NF - 1);
    if (st.jumpOn) {
      const u = clamp((tNow - st.jStart) / (st.jDur * 1000), 0, 1);
      st.j = lerp(st.jFrom, st.jTo, u); // linear: camera (smootherstep) and particles (staggered ease) shape it
      if (u >= 1) {
        st.jumpOn = false;
        if (st.jTo >= 1) { st.p.x = st.pTarget = st.jumpTarget; st.p.v = 0; resolveJump(true); }
        st.j = 0;
        const q = st.queue; st.queue = null;
        if (q) startFormation(q.T, q.dur, q.resolve, tNow);
      }
    }
    st.colorMix = damp(st.colorMix, st.colorMixT, 4, dt);
    st.intensity = damp(st.intensity, st.intensityT, 4, dt);
    for (let c = 0; c < 4; c++) st.hi[c] = damp(st.hi[c], st.hiT[c], 5, dt);
    if (dt > 0) { springStep(st.offX, st.offTX, 6, dt); springStep(st.offY, st.offTY, 6, dt); }
    const pAct = st.ptrActive && !reduced && !coarse;
    st.ptrS = damp(st.ptrS, pAct ? 1 : 0, 3.5, dt);
    if (pAct) { st.ptrX = damp(st.ptrX, st.ptrTX, 6, dt); st.ptrY = damp(st.ptrY, st.ptrTY, 6, dt); }
    updateWake(pAct, dt);
    st.focusAlpha = damp(st.focusAlpha, st.focusAlphaT, 5, dt);
    if (st.focusAlphaT === 0 && st.focusAlpha < 0.003) { st.focusOn = false; st.focusAlpha = 0; }
    if (st.fTrans < 1) st.fTrans = Math.min(1, st.fTrans + dt / 1.2);
    st.time += dt;
    if (!reduced && !st.jumpOn && Math.abs(st.p.x - 3) < 0.02) st.streamT += dt;

    // formation pair
    const p = st.p.x;
    let a = Math.floor(p);
    if (a > NF - 2) a = NF - 2;
    if (a < 0) a = 0;
    const mix = clamp(p - a, 0, 1);
    const idxC = st.jumpOn ? st.jumpTarget : a + 1;
    const jump = st.jumpOn ? st.j : 0;
    const pairChanged = firstFrame || a !== F.idxA || idxC !== F.idxC || (jump > 0) !== (F.jump > 0);
    F.mixPrev = pairChanged ? mix : F.mix;
    F.jumpPrev = pairChanged ? jump : F.jump;
    F.idxA = a; F.idxB = a + 1; F.idxC = idxC; F.mix = mix; F.jump = jump;
    const kc = smootherstep01(mix), kj = smootherstep01(jump);
    W.fill(0); W[a] += 1 - kc; W[a + 1] += kc;
    if (jump > 0) { for (let f = 0; f < NF; f++) W[f] *= 1 - kj; W[idxC] += kj; }
    const ta = TRANS_ARC[a];
    F.arc[0] = ta[0]; F.arc[1] = ta[1]; F.arc[2] = ta[2]; F.arc[3] = ta[3];

    // camera
    poseInto(a, !reduced, PA, VA); poseInto(a + 1, !reduced, PB, VB);
    lerpPose(PCur, PA, PB, kc); lerpVis(VCur, VA, VB, kc);
    if (!reduced) {
      const tb = TRANS_CAM[a], s1 = Math.sin(Math.PI * kc);
      PCur[5] *= 1 + tb[0] * s1; PCur[3] += tb[1] * s1; PCur[4] += tb[2] * s1;
    }
    if (jump > 0) {
      poseInto(idxC, !reduced, PC, VC);
      lerpPose(PCur, PCur, PC, kj); lerpVis(VCur, VCur, VC, kj);
      if (!reduced) {
        const s2 = Math.sin(Math.PI * kj);
        PCur[5] *= 1 + JUMP_CAM[0] * s2; PCur[3] += JUMP_CAM[1] * s2; PCur[4] += JUMP_CAM[2] * s2;
      }
    }
    const sway = VCur[6] * st.ptrS;
    PCur[3] += st.ptrX * 0.1 * sway; PCur[4] += st.ptrY * 0.05 * sway;
    F.prevVP.set(F.cam.vp);
    camFromPose(F.cam, PCur, VCur);
    if (pairChanged) F.prevVP.set(F.cam.vp);
    F.pageOff[0] = st.offX.x; F.pageOff[1] = st.offY.x;
    F.shift[0] = st.offX.x + F.cam.shift[0]; F.shift[1] = st.offY.x + F.cam.shift[1];
    F.shiftPrev[0] = F.shift[0]; F.shiftPrev[1] = F.shift[1];
    F.streak = !reduced && !pairChanged && (Math.abs(st.p.v) > 0.003 || st.tweenOn || st.jumpOn) ? 1.15 : 0;

    // reduced motion: cross-fade static shots instead of flying
    if (reduced) {
      let n = 0;
      const wa = (1 - kc) * (1 - kj), wb = kc * (1 - kj);
      if (wa > 0.003) { F.layerIdx[n] = a; F.layerAlpha[n++] = wa; }
      if (wb > 0.003) { F.layerIdx[n] = a + 1; F.layerAlpha[n++] = wb; }
      if (kj > 0.003) { F.layerIdx[n] = idxC; F.layerAlpha[n++] = kj; }
      F.layerCount = n;
      let best = a, bw = -1;
      for (let f = 0; f < NF; f++) if (W[f] > bw) { bw = W[f]; best = f; }
      F.focusCam = best;
    }
    F.setW[0] = Math.pow(W[1], 1.5); F.setW[1] = Math.pow(W[3], 1.5);
    F.reflect = !reduced && W[3] > 0.001;
    F.bloom = mode === 'webgl2' && QUALITY[level].bloom && opts.bloom !== false ? VCur[5] : 0;
    F.time = st.time; F.timePrev = st.time - dt; F.streamT = st.streamT;
    F.colorMix = st.colorMix; F.intensity = st.intensity;
    // resolution follows the motion: down quickly when a flight starts, back up gently when it lands
    const dim = clamp((st.intensity - 0.35) / 0.45, 0, 1);
    const drsT = Math.min(F.streak > 0 ? DRS_FLIGHT : 1, lerp(DRS_DIM, 1, dim * dim * (3 - 2 * dim)));
    st.drs = dt > 0 ? damp(st.drs, drsT, drsT < st.drs ? 12 : 2.5, dt) : drsT;
    F.drs = st.drs > 0.985 ? 1 : st.drs;
    for (let c = 0; c < 4; c++) F.hi[c] = st.hi[c];
    F.focusOn = st.focusOn;
    F.focusAlpha = st.focusAlpha;
    if (st.focusOn) focusWorld(F.focusPos);
    info.progress = st.jumpOn ? p + (st.jumpTarget - p) * kj : p;
    firstFrame = false;
  }

  function settled() {
    return !st.tweenOn && !st.jumpOn && Math.abs(st.p.x - st.pTarget) < 1e-4 && Math.abs(st.p.v) < 1e-4 &&
      Math.abs(st.colorMix - st.colorMixT) < 1e-3 && Math.abs(st.intensity - st.intensityT) < 1e-3 &&
      Math.abs(st.offX.x - st.offTX) < 1e-4 && Math.abs(st.offY.x - st.offTY) < 1e-4 &&
      Math.abs(st.hi[0] - st.hiT[0]) + Math.abs(st.hi[1] - st.hiT[1]) + Math.abs(st.hi[2] - st.hiT[2]) + Math.abs(st.hi[3] - st.hiT[3]) < 4e-3 &&
      st.fTrans >= 1 && Math.abs(st.focusAlpha - st.focusAlphaT) < 2e-3;
  }

  // ---------------------------------------------------------------- loop
  const docHidden = () => typeof document !== 'undefined' && document.hidden;
  const loopAllowed = () => started && !destroyed && !docHidden() && ioVisible && !lostPending;

  function step(dt, tNow) {
    const dprNow = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (needResize || dprNow !== lastDpr) doResize();
    update(dt, tNow);
    if (!zero && renderer && !lostPending) {
      try { renderer.render(F); } catch (err) {
        if (mode === 'webgl2') fallback2D(err && err.message ? err.message : err);
        else { console.error('[cohort-field] render failed', err); renderer = null; }
      }
    }
  }

  // Quality control, once a second. It works on outcomes, not on guesses about the GPU:
  //   * many frames arriving late  -> draw fewer pixels, then check that it actually helped.
  //     If it did not (the page or the machine is busy, not the GPU), sharpness is restored
  //     and the controller waits before it tries again.
  //   * frames on time for a while -> try more pixels, and step back if that makes them late.
  function changeLevel(to, dir, before) {
    level = to; needResize = true;
    trial = { dir, before, at: st.time };
    warmUntil = st.time + 1.5; calm = 0;
  }

  function judge(lateNow) {
    if (mode !== 'webgl2' || lockedLevel) return;
    if (st.time < warmUntil) { late = lateNow; return; }
    late = late * 0.5 + lateNow * 0.5;                   // smoothed share of late frames, 0..1
    calm = late < 0.015 ? calm + 1 : 0;
    if (trial) {
      if (st.time - trial.at < 4.5) return;              // let the change settle before judging it
      const t = trial; trial = null;
      if (t.dir > 0 && late > Math.max(0.02, t.before * 0.65)) {
        // fewer pixels did not help: the lateness was never about resolution
        level = Math.max(0, level - 1); needResize = true; warmUntil = st.time + 1.5;
        holdUntil = st.time + downHold; downHold = Math.min(downHold * 2, 120);
      } else if (t.dir < 0 && late > Math.max(0.05, t.before + 0.03)) {
        // more pixels made frames late: go back and wait longer before the next try
        level = Math.min(QUALITY.length - 1, level + 1); needResize = true; warmUntil = st.time + 1.5;
        upHoldUntil = st.time + upHold; upHold = Math.min(upHold * 2, 300);
      } else if (t.dir > 0) downHold = 15;
      return;
    }
    if (st.time < holdUntil) return;
    if (late > 0.06 && level < QUALITY.length - 1) changeLevel(level + 1, 1, late);
    else if (calm >= 5 && level > 0 && st.time > upHoldUntil) changeLevel(level - 1, -1, late);
  }

  function frame(tNow) {
    raf = 0;
    if (!loopAllowed()) return;
    // Fast screens: draw on every n-th refresh only (see frame-clock.js).
    if (!due(tNow, 0)) { raf = requestAnimationFrame(frame); return; }

    const dtRaw = lastNow ? (tNow - lastNow) / 1000 : drawInterval();
    lastNow = tNow;
    step(clamp(dtRaw, 0, 0.1), tNow);
    if (dtRaw > 0 && dtRaw < 0.1) {                      // longer gaps are hitches or a hidden tab, not our speed
      fps = fps * 0.92 + (1 / dtRaw) * 0.08;
      frameMs = frameMs * 0.92 + dtRaw * 1000 * 0.08;
      perfAcc += dtRaw; perfCnt++;
      if (dtRaw > drawInterval() * 1.45) perfLate++;
      if (perfAcc >= 1) { const share = perfLate / perfCnt; perfAcc = 0; perfCnt = 0; perfLate = 0; judge(share); }
    }
    if (field.onFrame) {
      info.fps = Math.round(fps); info.time = st.time;
      try { field.onFrame(info); } catch (e) { console.error(e); }
    }
    if (!raf && loopAllowed() && (mode === 'webgl2' || !settled())) raf = requestAnimationFrame(frame);
  }

  function ensureLoop() { if (!raf && loopAllowed()) { lastNow = 0; raf = requestAnimationFrame(frame); } }
  function haltLoop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }
  function updateRunning() { if (loopAllowed()) ensureLoop(); else haltLoop(); }
  function requestDraw() { if (!destroyed) ensureLoop(); }

  // ---------------------------------------------------------------- observers
  const onVis = () => updateRunning();
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => { needResize = true; if (!raf) { doResize(); requestDraw(); } });
    ro.observe(activeCanvas);
  }
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      for (const e of entries) ioVisible = e.isIntersecting;
      updateRunning();
    }, { threshold: 0 });
    io.observe(activeCanvas);
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);

  // ---------------------------------------------------------------- API
  function startFormation(T, dur, resolve, tNow) {
    if (st.tweenOn) resolveTween(false);
    const p = st.p.x;
    if (!loopAllowed() || dur <= 0.001 || Math.abs(T - p) < 1e-4) {
      st.p.x = st.pTarget = T; st.p.v = 0;
      requestDraw(); resolve(true); return;
    }
    if (Math.abs(T - p) <= 1.0001) {
      st.tweenOn = true; st.tweenFrom = p; st.tweenTo = T; st.tweenStart = tNow; st.tweenDur = dur; st.tweenResolve = resolve;
    } else {
      st.pTarget = p; st.p.v = 0;
      st.jumpOn = true; st.jumpTarget = T; st.jFrom = 0; st.j = 0; st.jTo = 1; st.jStart = tNow; st.jDur = dur;
      st.jResolvers.push(resolve);
    }
    requestDraw();
  }

  function setFormation(name, o) {
    const T = typeof name === 'number' ? Math.round(name) : FORMATIONS.indexOf(name);
    if (destroyed || !(T >= 0 && T < NF)) return Promise.resolve(false);
    let dur = Number(o && o.duration != null ? o.duration : 1.6);
    if (!Number.isFinite(dur) || dur < 0) dur = 1.6;
    return new Promise((resolve) => {
      if (st.jumpOn && loopAllowed()) {
        if (st.jumpTarget === T) { // same target: keep going (or turn a reversal back around)
          if (st.jTo < 1) { st.jFrom = st.j; st.jTo = 1; st.jStart = now(); st.jDur = Math.max(0.3, dur * (1 - st.j)); }
          st.jResolvers.push(resolve);
          requestDraw();
          return;
        }
        if (st.queue) st.queue.resolve(false); // latest request wins; starts when the flight lands
        st.queue = { T, dur, resolve };
        return;
      }
      if (st.jumpOn) { st.jumpOn = false; st.j = 0; resolveJump(false); }
      startFormation(T, dur, resolve, now());
    });
  }

  function setProgress(v) {
    v = Number(v);
    if (!Number.isFinite(v) || destroyed) return;
    v = clamp(v, 0, NF - 1);
    st.pTarget = v;
    if (st.tweenOn) resolveTween(false);
    if (st.queue) { st.queue.resolve(false); st.queue = null; }
    if (st.jumpOn && st.jTo >= 1) {
      st.jFrom = st.j; st.jTo = 0; st.jStart = now(); st.jDur = Math.max(0.35, 0.9 * st.j);
      resolveJump(false);
    }
    if (!loopAllowed()) { st.p.x = v; st.p.v = 0; st.jumpOn = false; st.j = 0; update(0, now()); }
    requestDraw();
  }

  function setColorMix(v) { v = Number(v); if (Number.isFinite(v)) { st.colorMixT = clamp(v, 0, 1); requestDraw(); } }
  function setIntensity(v) { v = Number(v); if (Number.isFinite(v)) { st.intensityT = clamp(v, 0, 1); requestDraw(); } }

  function setHighlight(ci) {
    const c = ci == null ? -1 : Math.round(Number(ci));
    for (let i = 0; i < 4; i++) st.hiT[i] = c >= 0 && c < 4 ? (i === c ? 1 : 0) : 1;
    requestDraw();
  }

  function setOffset(x, y) {
    x = Number(x); y = Number(y);
    st.offTX = Number.isFinite(x) ? clamp(x, -2, 2) : 0;
    st.offTY = Number.isFinite(y) ? clamp(y, -2, 2) : 0;
    if (!loopAllowed()) { st.offX.x = st.offTX; st.offY.x = st.offTY; st.offX.v = st.offY.v = 0; update(0, now()); }
    requestDraw();
  }

  // The cursor pushes particles aside. The live cursor is wake sample 0; while it
  // moves it drops further samples behind it, each remembering how fast the
  // cursor was going, and they fade so the particles settle back.
  function updateWake(active, dt) {
    const T = F.trail, V = F.trailV, asp = F.aspect || 1;
    const fade = dt > 0 ? Math.exp(-dt / TRAIL_FADE) : 1;
    for (let i = 1; i < TRAIL; i++) T[i * 4 + 2] *= fade;
    if (!active) {
      st.pfOn = false;
      T[2] = st.ptrS * 0.4; T[3] = TRAIL_RADIUS; V[0] = V[1] = 0;
      return;
    }
    if (!st.pfOn) { st.pfX = st.wakeX = st.ptrTX; st.pfY = st.wakeY = st.ptrTY; st.pvX = st.pvY = 0; st.pfOn = true; }
    // The gap sits exactly under the cursor (no smoothing on position, so it never trails behind).
    // Only the speed is smoothed, because pointer events arrive in uneven bursts.
    const px = st.pfX, py = st.pfY;
    st.pfX = st.ptrTX; st.pfY = st.ptrTY;
    if (dt > 0) {
      st.pvX = damp(st.pvX, (st.pfX - px) * asp / dt, 14, dt);
      st.pvY = damp(st.pvY, (st.pfY - py) / dt, 14, dt);
    }
    const vx = st.pvX, vy = st.pvY;
    const speed = Math.hypot(vx, vy);                       // screen heights per second
    const k = speed > 1e-5 ? Math.min(speed, 4) * 0.016 / speed : 0;
    T[0] = st.pfX; T[1] = st.pfY; T[3] = TRAIL_RADIUS;
    T[2] = st.ptrS * (0.4 + Math.min(0.35, speed * 0.2));
    V[0] = vx * k; V[1] = vy * k;
    const mx = (st.pfX - st.wakeX) * asp, my = st.pfY - st.wakeY;
    if (mx * mx + my * my > TRAIL_STEP * TRAIL_STEP) {
      const i = st.wakeNext; st.wakeNext = i + 1 >= TRAIL ? 1 : i + 1;
      T[i * 4] = st.pfX; T[i * 4 + 1] = st.pfY; T[i * 4 + 3] = TRAIL_RADIUS;
      T[i * 4 + 2] = st.ptrS * Math.min(0.8, 0.3 + speed * 0.25);
      V[i * 2] = vx * k * 1.6; V[i * 2 + 1] = vy * k * 1.6;
      st.wakeX = st.pfX; st.wakeY = st.pfY;
    }
  }

  function setPointer(x, y) {
    if (x == null || y == null || !Number.isFinite(+x) || !Number.isFinite(+y)) { st.ptrActive = false; return; }
    st.ptrTX = clamp(+x, -1.5, 1.5); st.ptrTY = clamp(+y, -1.5, 1.5);
    if (st.ptrS < 0.02) { st.ptrX = st.ptrTX; st.ptrY = st.ptrTY; }
    st.ptrActive = true;
  }

  function setFocus(s) {
    if (destroyed) return;
    if (!s || typeof s !== 'object') { st.focusAlphaT = 0; requestDraw(); return; }
    if (st.focusOn && st.focusAlpha > 0.02) {
      focusWorld(TF);                         // where the particle is right now
      st.fCls = encodeStudent(co, s, st.fEnc);
      st.fTrans = 1;
      focusWorld(st.fFrom);                   // where it belongs now
      st.fFrom[0] = TF[0] - st.fFrom[0]; st.fFrom[1] = TF[1] - st.fFrom[1]; st.fFrom[2] = TF[2] - st.fFrom[2];
      st.fTrans = 0;
    } else {
      st.fCls = encodeStudent(co, s, st.fEnc);
      st.fTrans = 1; st.focusAlpha = 0;
    }
    st.focusOn = true; st.focusAlphaT = 1;
    if (!loopAllowed()) { st.focusAlpha = 1; st.fTrans = 1; update(0, now()); }
    requestDraw();
  }

  function toCss(cam, sx, sy, x, y, z) {
    const w = projectClip(cam.vp, x, y, z, CLIP);
    const ww = w > NEAR ? w : NEAR;
    return { x: ((CLIP[0] / ww + sx) * 0.5 + 0.5) * cssSize.w, y: (0.5 - (CLIP[1] / ww + sy) * 0.5) * cssSize.h, behind: w <= NEAR };
  }

  function getAnchors() {
    const camOf = (f) => (reduced ? F.statCams[f] : F.cam);
    const sxOf = (f) => (reduced ? F.pageOff[0] + F.statCams[f].shift[0] : F.shift[0]);
    const syOf = (f) => (reduced ? F.pageOff[1] + F.statCams[f].shift[1] : F.shift[1]);
    const pt = (f, x, y, z) => { const r = toCss(camOf(f), sxOf(f), syOf(f), x, y, z); return { x: r.x, y: r.y }; };
    const h = L.scatHalf, sc = camOf(1);
    const zf = sc.eye[2] >= 0 ? h : -h, xs = sc.eye[0] >= 0 ? h : -h;
    const scatter = {
      origin: pt(1, -h, -h, zf), xAxisEnd: pt(1, h, -h, zf), yAxisEnd: pt(1, -h, h, zf),
      zAxisStart: pt(1, xs, -h, h), zAxisEnd: pt(1, xs, -h, -h), // low -> high study hours
      xRange: co.attRange.slice(), yRange: co.prevRange.slice(), zRange: [co.shRange[0] / 10, co.shRange[1] / 10],
      fields: ['attendance', 'previous_marks', 'study_hours'],
    };
    const clusters = [];
    const cc = camOf(2), rx = cc.basis[3], ry = cc.basis[4], rz = cc.basis[5];
    for (let c = 0; c < 4; c++) {
      const b = c * 4, R = L.clu[b + 3];
      const ctr = pt(2, L.clu[b], L.clu[b + 1], L.clu[b + 2]);
      const edge = pt(2, L.clu[b] + rx * R, L.clu[b + 1] + ry * R, L.clu[b + 2] + rz * R);
      clusters.push({ x: ctr.x, y: ctr.y, r: Math.hypot(edge.x - ctr.x, edge.y - ctr.y), classIndex: c, count: co.counts[c] });
    }
    const columns = [];
    for (let c = 0; c < 4; c++) {
      const b = c * 4, cx = L.col[b], cz = L.col[b + 1], H = L.col[b + 2], a = L.col[b + 3];
      const bot = pt(3, cx, L.floorY, cz), top = pt(3, cx, L.floorY + H, cz);
      let x0 = Infinity, x1 = -Infinity;
      for (let k = 0; k < 4; k++) {
        const q = pt(3, cx + ((k & 1) ? a : -a), L.floorY, cz + ((k & 2) ? a : -a));
        x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x);
      }
      columns.push({ x: bot.x, yTop: top.y, yBottom: bot.y, w: x1 - x0, xTop: top.x, classIndex: c, count: co.counts[c] });
    }
    let focus = null;
    if (st.focusOn && st.focusAlpha > 0.05) {
      const f = reduced ? F.focusCam : 1;
      const r = toCss(reduced ? F.statCams[f] : F.cam, sxOf(f), syOf(f), F.focusPos[0], F.focusPos[1], F.focusPos[2]);
      if (!r.behind) focus = { x: r.x, y: r.y };
    }
    return { scatter, clusters, columns, focus };
  }

  // Advance by `ms` and render one frame synchronously (tests, offline capture, paused pages).
  function tick(ms) {
    if (destroyed) return;
    const d = Number.isFinite(+ms) && +ms >= 0 ? +ms : 1000 / 60;
    step(Math.min(d, 100) / 1000, now());
    if (field.onFrame) { info.fps = Math.round(fps); info.time = st.time; try { field.onFrame(info); } catch (e) { console.error(e); } }
  }

  // Pin the quality level (0 = best) for tests; null hands control back to the automatic choice.
  function setQuality(n) {
    lockedLevel = n != null;
    if (lockedLevel) level = clamp(Math.round(+n) || 0, 0, QUALITY.length - 1);
    needResize = true; requestDraw();
  }

  function start() { if (destroyed) return; started = true; updateRunning(); }
  function stop() { started = false; haltLoop(); }
  function resize() { if (destroyed) return; doResize(); requestDraw(); }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    haltLoop();
    clearTimeout(lostTimer);
    if (ro) ro.disconnect();
    if (io) io.disconnect();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    resolveTween(false); resolveJump(false);
    if (st.queue) { st.queue.resolve(false); st.queue = null; }
    if (renderer) { try { renderer.destroy(); } catch (e) { /* ignore */ } }
    renderer = null;
    if (overlay) {
      overlay.remove();
      canvas.style.display = savedDisplay;
      if (savedId) canvas.id = savedId;
      overlay = null;
    }
    field.onFrame = null;
  }

  const field = {
    get mode() { return mode; },
    onFrame: null,
    setProgress, setFormation, setColorMix, setHighlight, setFocus, setPointer, setIntensity, setOffset,
    getAnchors, resize, start, stop, destroy, tick, setQuality,
    get debug() {
      return {
        mode, level, scale: QUALITY[level].scale, progress: info.progress, time: st.time, bloom: F.bloom > 0, hdr: !!(renderer && renderer.hdr), format: renderer && renderer.format ? renderer.format : '2d',
        late: Math.round(late * 1000) / 10, drs: Math.round(F.drs * 100) / 100, bufW: F.bufW, bufH: F.bufH, cssW: cssSize.w, cssH: cssSize.h, dpr: cssSize.dpr,
        every: drawEvery(), refreshHz: Math.round(1 / refreshInterval()), fps: Math.round(fps), frameMs: Math.round(frameMs * 10) / 10, gpuMs: renderer && renderer.gpuMs ? Math.round(renderer.gpuMs * 100) / 100 : null,
        error: renderer && renderer.error ? renderer.error : '', count: co.n, classCounts: co.counts.slice(), reduced,
      };
    },
  };
  Object.defineProperty(field, 'formations', { value: FORMATIONS, enumerable: true, writable: false });

  renderer = createWebGLRenderer(canvas, model, hooks);
  if (!renderer) { mode = 'none'; fallback2D(); }
  doResize();
  if (opts.autoStart !== false) start();
  return field;
}

export { FORMATIONS };
