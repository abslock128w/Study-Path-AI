// StudyPath AI: the "signal orb", a living WebGL2 object that visualises one
// prediction. Dependency-free ES module, everything procedural.
//
//   const orb = createSignalOrb(canvas, { colors, maxDpr: 2, reducedMotion: false });
//   orb.setState('thinking');
//   orb.setPrediction({ classIndex: 3, confidence: 0.93, probabilities: [0, 0.01, 0.06, 0.93] });
//
// Rendering: a displaced geodesic sphere (3 octaves of simplex noise with
// analytic gradients -> exact normals), physically flavoured shading (GGX key,
// procedural studio reflections, iridescent rim, inner glow, translucency),
// four screen-space probability rings whose arc length equals each class
// probability, orbiting particles, and a selective HDR bloom pyramid that is
// composited additively with premultiplied alpha onto the transparent canvas.
// Rings and particles are split at the orb's centre plane, so they pass behind
// and in front of the orb with correct occlusion without a depth buffer.

import {
  TAU, clamp, smoothstep, mix, perspective, viewProjFromCamera, mat3Identity, mat3RotX, mat3RotY,
  mat3RotZ, mat3Mul, mat3Copy, mat3FromQuat, mat3TransposeMulVec, quatPreRotate, hexToLinear, SpringBank,
} from './orb-math.js';
import { buildGeodesicSphere, buildRingStrip, buildParticleSeeds } from './orb-geometry.js';
import {
  ORB_VS, ORB_FS, ORB_DEPTH_FS, RING_VS, RING_FS, PART_VS, PART_FS, FULLSCREEN_VS, BLUR_FS, COMPOSITE_FS, BLIT_FS,
} from './orb-shaders.js';
import { createFallbackOrb, paintOrb2D } from './orb-fallback.js';
import { due } from './frame-clock.js';

const DEFAULT_COLORS = { low: '#ff5a4f', average: '#ffb238', good: '#35e0d0', excellent: '#c8ff4d', idle: '#8792a8' };
const PALETTE_KEYS = ['low', 'average', 'good', 'excellent', 'idle'];
const STATES = { idle: 1, thinking: 1, result: 1 };

// Camera: the orb (radius 1) fills ~36% of the smaller canvas side, rings
// ~65%, leaving a margin in which the glow fades out completely.
const FOV = (26 * Math.PI) / 180;
const CAM_DIST = 12;
const ELEVATION = 0.32;

// Adaptive quality ladder. It only ever steps down, so it cannot oscillate.
// bloom: bloom-source resolution as a fraction of the canvas CSS size.
const QUALITY = [
  { bloom: 0.5, mesh: 64, scale: 1 },
  { bloom: 0.34, mesh: 64, scale: 1 },
  { bloom: 0.34, mesh: 32, scale: 1 },
  { bloom: 0.34, mesh: 20, scale: 0.75 },
];
const SLOW_FRAME_MS = 24;
const ANGLE_WRAP = 2000 * Math.PI;
const NOISE_WRAP = 17340;

// ---------------------------------------------------------------- springs
let n = 0;
const AMP = n++, FREQ = n++, SPIKE = n++, WARP = n++, WAVES = n++, WOBBLE = n++, SPEED = n++;
const GLOSS = n++, IRI = n++, RIM = n++, HOT = n++, DETAIL = n++, DETAIL_F = n++, DETAIL_S = n++;
const CORE = n++, ALPHA_MIN = n++, SAT = n++, BRIGHT = n++, SCAN = n++, THINK = n++, RESOLVED = n++;
const OVERRIDE = n++, SPIN = n++, BREATH = n++, RING_VIS = n++, RING_SPEED = n++;
const PART_INT = n++, PART_EJECT = n++, PART_SPEED = n++, HALO = n++, RIPPLE = n++;
const OCT = n++, RIDGE = n++, PEAK = n++, RING_SAT = n++, WAVE_F = n++;
const COL_R = n++, COL_G = n++, COL_B = n++;
const PTR_X = n++, PTR_Y = n++, PTR_AMT = n++, LOOK_X = n++, LOOK_Y = n++, SWING_X = n++, SWING_Y = n++;
const SCALE = n++;
const PROB = n; n += 4;
const DOM = n; n += 4;
const NSPRINGS = n;

// Per-look targets. Confidence and override modulate these in applyTargets().
const LOOK_FIELDS = [
  ['amp', AMP], ['freq', FREQ], ['spike', SPIKE], ['warp', WARP], ['waves', WAVES], ['speed', SPEED],
  ['gloss', GLOSS], ['iri', IRI], ['rim', RIM], ['hot', HOT], ['detail', DETAIL], ['detailF', DETAIL_F],
  ['detailS', DETAIL_S], ['core', CORE], ['sat', SAT], ['bright', BRIGHT], ['spin', SPIN], ['breath', BREATH],
  ['ringVis', RING_VIS], ['ringSpeed', RING_SPEED], ['partInt', PART_INT], ['partEject', PART_EJECT],
  ['partSpeed', PART_SPEED], ['halo', HALO], ['oct', OCT], ['ridge', RIDGE], ['peak', PEAK], ['ringSat', RING_SAT],
  ['waveF', WAVE_F],
];
const LOOKS = {
  idle: {
    amp: 0.028, freq: 1.2, spike: 0, warp: 0.5, waves: 0.25, waveF: 1, speed: 0.1, gloss: 0.55, iri: 0.2, rim: 0.75,
    hot: 0, detail: 0.0006, detailF: 8, detailS: 0.15, core: 0.6, sat: 1.2, bright: 0.72, spin: 0.1, breath: 1,
    ringVis: 0.32, ringSpeed: 0.12, partInt: 0.3, partEject: 0, partSpeed: 0.2, halo: 0.35,
    oct: 0.1, ridge: 0.3, peak: 0, ringSat: 0.25,
  },
  thinking: {
    amp: 0.035, freq: 1.4, spike: 0, warp: 0.8, waves: 0.45, waveF: 2.2, speed: 0.9, gloss: 0.75, iri: 0.4, rim: 1.15,
    hot: 0, detail: 0.0008, detailF: 12, detailS: 1.2, core: 0.85, sat: 0.22, bright: 0.95, spin: 1.25, breath: 0.3,
    ringVis: 0.8, ringSpeed: 1.6, partInt: 0.9, partEject: 0, partSpeed: 1.6, halo: 0.55,
    oct: 0.14, ridge: 0.3, peak: 0, ringSat: 0.35,
  },
  low: {
    amp: 0.11, freq: 1.5, spike: 1, warp: 0.5, waves: 0, waveF: 1, speed: 0.8, gloss: 0.32, iri: 0.1, rim: 1.0, hot: 1,
    detail: 0.002, detailF: 9, detailS: 1.4, core: 0.9, sat: 1, bright: 1, spin: 0.3, breath: 0,
    ringVis: 1, ringSpeed: 0.55, partInt: 1, partEject: 1, partSpeed: 0.9, halo: 1,
    oct: 0.4, ridge: 0.55, peak: 0.9, ringSat: 1,
  },
  average: {
    amp: 0.05, freq: 1.4, spike: 0, warp: 0.7, waves: 0.8, waveF: 2.3, speed: 0.45, gloss: 0.68, iri: 0.25, rim: 1.0,
    hot: 0.08, detail: 0.0008, detailF: 12, detailS: 0.7, core: 1.0, sat: 1, bright: 1, spin: 0.22, breath: 0,
    ringVis: 1, ringSpeed: 0.38, partInt: 0.8, partEject: 0.2, partSpeed: 0.6, halo: 0.9,
    oct: 0.22, ridge: 0.35, peak: 0.1, ringSat: 1,
  },
  good: {
    amp: 0.06, freq: 0.95, spike: 0, warp: 1, waves: 0.85, waveF: 1, speed: 0.22, gloss: 0.94, iri: 0.45, rim: 1.05,
    hot: 0, detail: 0.0006, detailF: 7, detailS: 0.3, core: 1.05, sat: 1, bright: 1, spin: 0.15, breath: 0,
    ringVis: 1, ringSpeed: 0.26, partInt: 0.7, partEject: 0, partSpeed: 0.35, halo: 0.9,
    oct: 0.08, ridge: 0.3, peak: 0, ringSat: 1,
  },
  excellent: {
    amp: 0.012, freq: 2.4, spike: 0, warp: 0.2, waves: 0.05, waveF: 1, speed: 0.12, gloss: 0.92, iri: 0.7, rim: 2.1,
    hot: 0, detail: 0.0009, detailF: 42, detailS: 0.8, core: 1.1, sat: 1, bright: 1.05, spin: 0.11, breath: 0,
    ringVis: 1, ringSpeed: 0.2, partInt: 0.75, partEject: 0, partSpeed: 0.25, halo: 1.1,
    oct: 0.25, ridge: 0.3, peak: 0, ringSat: 1,
  },
};
const CLASS_LOOKS = [LOOKS.low, LOOKS.average, LOOKS.good, LOOKS.excellent];

// Probability rings: radius (orb radii), tilt about X, screen azimuth,
// precession speed, tilt wobble.
const RINGS = [
  { r: 1.46, tilt: 1.2, az: 0.21, prec: 0.05, wob: 0.07, wobF: 0.21 },
  { r: 1.58, tilt: 1.08, az: -0.66, prec: -0.04, wob: 0.06, wobF: 0.17 },
  { r: 1.7, tilt: 1.26, az: 1.01, prec: 0.032, wob: 0.08, wobF: 0.13 },
  { r: 1.82, tilt: 1.14, az: -1.36, prec: -0.036, wob: 0.05, wobF: 0.19 },
];
const MAX_RINGS = 8;
const CAGE_FIRST = 4;
const CAGE_COUNT = 3;
const PARTICLES = 150;
const RING_SEGMENTS = 288;

// ================================================================= public

export function createSignalOrb(canvas, options = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new TypeError('createSignalOrb(canvas, options): a <canvas> element is required');
  }
  const opts = resolveOptions(options);
  pinUnsizedCanvas(canvas);
  let gl = null;
  if (!opts.forceFallback) {
    // At high pixel ratios skip the browser's 4x MSAA buffers (memory and
    // resolve bandwidth); the shaders anti-alias the silhouette and the rings.
    const dpr = opts.pixelRatio || Math.min(window.devicePixelRatio || 1, opts.maxDpr);
    opts.msaa = typeof opts.antialias === 'boolean' ? opts.antialias : dpr < 1.75;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: opts.msaa,
        depth: true,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      gl = null;
    }
  }
  if (!gl) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('createSignalOrb: the canvas already holds an incompatible context');
    return createFallbackOrb(canvas, opts, ctx);
  }
  return createGLOrb(canvas, gl, opts);
}

// The canvas should be sized with CSS. If it is not (its layout size follows
// its pixel size), DPR scaling would feed back through the ResizeObserver and
// grow it forever, so pin its current CSS size inline once. Detected by nudging
// the pixel size and checking whether the layout box follows.
function pinUnsizedCanvas(canvas) {
  if (!canvas.isConnected || canvas.style.width || canvas.style.height) return;
  const w0 = canvas.width;
  const h0 = canvas.height;
  const before = canvas.getBoundingClientRect();
  canvas.width = w0 + 16;
  canvas.height = h0 + 16;
  const after = canvas.getBoundingClientRect();
  canvas.width = w0;
  canvas.height = h0;
  if (after.width !== before.width && after.height !== before.height) {
    canvas.style.width = `${before.width}px`;
    canvas.style.height = `${before.height}px`;
  }
}

function resolveOptions(o) {
  const colors = Object.assign({}, DEFAULT_COLORS, (o && o.colors) || {});
  const maxDpr = Number.isFinite(o.maxDpr) && o.maxDpr > 0 ? o.maxDpr : 2;
  let reducedMotion = o.reducedMotion;
  if (typeof reducedMotion !== 'boolean') {
    reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  return {
    colors,
    maxDpr,
    reducedMotion,
    autoStart: o.autoStart !== false,
    interactive: o.interactive !== false,
    cursor: Boolean(o.cursor),
    pixelRatio: Number.isFinite(o.pixelRatio) && o.pixelRatio > 0 ? o.pixelRatio : 0,
    antialias: typeof o.antialias === 'boolean' ? o.antialias : undefined,
    forceFallback: Boolean(o.forceFallback),
  };
}

// ================================================================= WebGL2

function createGLOrb(canvas, gl, opts) {
  const reduced = opts.reducedMotion;
  const info = { fps: 0, time: 0, frameMs: 0, quality: 0, mode: 'webgl2' };
  // a reused canvas keeps its original context attributes: ask the context
  const attrs = gl.getContextAttributes();
  const msaa = Boolean(attrs && attrs.antialias);

  // ---------------------------------------------------------- palette
  const pal = new Float32Array(15);
  for (let i = 0; i < 5; i++) {
    const c = hexToLinear(opts.colors[PALETTE_KEYS[i]]) || hexToLinear(DEFAULT_COLORS[PALETTE_KEYS[i]]);
    pal[i * 3] = c[0];
    pal[i * 3 + 1] = c[1];
    pal[i * 3 + 2] = c[2];
  }

  // ---------------------------------------------------------- logical state
  let state = 'idle';
  let classIndex = -1;
  let confidence = 0;
  let hasPrediction = false;
  let override = false;
  const probs = new Float64Array([0.25, 0.25, 0.25, 0.25]);
  const nextProbs = new Float64Array(4);
  let lastImpactAt = -10;

  // ---------------------------------------------------------- springs
  const S = new SpringBank(NSPRINGS);
  const baseOmega = reduced ? 9 : 4.2;
  for (let i = 0; i < NSPRINGS; i++) S.config(i, baseOmega, 1);
  S.config(COL_R, reduced ? 9 : 3.4); S.config(COL_G, reduced ? 9 : 3.4); S.config(COL_B, reduced ? 9 : 3.4);
  S.config(FREQ, reduced ? 9 : 2.6);
  S.config(SPIN, reduced ? 9 : 2.2);
  S.config(PTR_X, 10); S.config(PTR_Y, 10); S.config(PTR_AMT, 6);
  S.config(LOOK_X, 4.5); S.config(LOOK_Y, 4.5);
  S.config(SWING_X, 4, reduced ? 1 : 0.32); S.config(SWING_Y, 4, reduced ? 1 : 0.32);
  S.config(SCALE, 11, reduced ? 1 : 0.3);
  S.config(OVERRIDE, reduced ? 12 : 7, reduced ? 1 : 0.42);
  S.config(SCAN, 12);
  for (let i = 0; i < 4; i++) {
    S.config(PROB + i, reduced ? 9 : 3.2);
    S.config(DOM + i, reduced ? 9 : 3.6);
  }
  S.set(SCALE, 1);
  applyTargets();
  for (let i = 0; i < NSPRINGS; i++) S.set(i, S.target[i]);

  // ---------------------------------------------------------- animation clocks
  let time = 0;
  let noiseT = 0, waveT = 0, wobbleT = 0, rippleT = 0, detailT = 0, flickerT = 0, filmT = 0;
  let partT = 0, partOrbit = 0, scanT = 0, precT = 0, breathT = 0;
  const ringPhase = new Float64Array([0.1, 0.45, 0.7, 0.95]);
  let shockAge = 99;
  let shockStrength = 0;
  let flash = 0;
  const shockDir = new Float32Array(3);

  // ---------------------------------------------------------- orientation
  const qOrb = new Float64Array([0, 0, 0, 1]);
  quatPreRotate(qOrb, 0, 1, 0, 0.6);
  let dragVX = 0; // pitch rate (rad/s, about X)
  let dragVY = 0; // yaw rate (rad/s, about Y)
  let dragging = false;
  let dragId = -1;
  let lastPX = 0, lastPY = 0, lastPT = 0;
  let pointerActive = false;
  let pointerTX = 0, pointerTY = 0;

  // ---------------------------------------------------------- matrices / scratch
  const proj = new Float32Array(16);
  const viewProj = new Float32Array(16);
  const mLook = new Float32Array(9);
  const mElev = new Float32Array(9);
  const mQ = new Float32Array(9);
  const mOrb = new Float32Array(9);
  const mSys = new Float32Array(9);
  const mA = new Float32Array(9);
  const mB = new Float32Array(9);
  const mC = new Float32Array(9);
  const mCage = new Float32Array(27);
  mat3RotX(mCage, Math.PI / 2, 0);
  mat3RotY(mCage, 0.42, 9);
  mat3RotY(mCage, 0.42 + Math.PI / 2, 18);
  const ringRot = new Float32Array(MAX_RINGS * 9);
  for (let i = 0; i < MAX_RINGS; i++) mat3Identity(ringRot, i * 9);
  const ringA = new Float32Array(MAX_RINGS * 4);
  const ringB = new Float32Array(MAX_RINGS * 4);
  const ringC = new Float32Array(MAX_RINGS * 4);
  const pointerObj = new Float32Array(4);
  const tmp3 = new Float32Array(3);
  const center = new Float32Array(4);
  const camPos = new Float32Array([0, 0, CAM_DIST]);
  const viewport = new Float32Array(4);
  let tanY = Math.tan(FOV / 2);
  let tanX = tanY;
  let orbScreenX = 0, orbScreenY = 0, orbScreenR = 0.36;
  let ringSatValue = 1;

  // ---------------------------------------------------------- GL resources
  let R = null; // all GL objects; rebuilt on context restore
  let floatTargets = false;
  let quality = 0;
  let meshN = QUALITY[0].mesh;
  let pxRatio = 1; // device px per CSS px actually used
  let needsResize = true;

  // ---------------------------------------------------------- run state
  let started = false;
  let destroyed = false;
  let lost = false;
  let pageVisible = typeof document === 'undefined' ? true : !document.hidden;
  let onScreen = true;
  let raf = 0;
  let lastNow = 0;
  let frameCount = 0;
  let fpsWindowStart = 0;
  let emaFrame = 16.7;
  let slowFor = 0;
  let qualityCooldown = 2;
  let probeSync = null; // GPU fence used only while frames are slow
  let probes = 0;
  let gpuBusy = 0;
  let fallbackPainter = null; // set only if shaders fail on a live context

  const api = {
    onFrame: null,
    get mode() {
      return fallbackPainter ? 'canvas2d' : 'webgl2';
    },
    get state() {
      return state;
    },
    get quality() {
      return quality;
    },
    setState,
    setPrediction,
    setOverride,
    setPointer,
    resize,
    start,
    stop,
    destroy,
  };

  try {
    initGL();
  } catch (err) {
    console.error(err);
    initBlitFallback();
  }

  // ---------------------------------------------------------- observers / events
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResizeObserved) : null;
  if (ro) ro.observe(canvas);
  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(onIntersect, { rootMargin: '80px' })
    : null;
  if (io) io.observe(canvas);
  document.addEventListener('visibilitychange', onVisibility);
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);
  const prevTouchAction = canvas.style.touchAction;
  const prevCursor = canvas.style.cursor;
  if (opts.interactive) {
    canvas.style.touchAction = 'pan-y';
    if (opts.cursor) canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
  }

  resize();
  if (opts.autoStart) start();

  // Dev hooks for the harness (benchmarking, context-loss testing).
  Object.defineProperty(api, '__dev', {
    enumerable: false,
    value: {
      gl,
      renderFrames,
      measureGpu,
      setQuality(level) {
        quality = clamp(level | 0, 0, QUALITY.length - 1);
        applyQuality();
      },
      loseContext() {
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
        return ext;
      },
      restoreContext(ext) {
        if (ext) ext.restoreContext();
      },
      get floatTargets() {
        return floatTargets;
      },
      springs: S,
      get size() {
        return [canvas.width, canvas.height];
      },
    },
  });

  return api;

  // ================================================================ API

  function setState(next) {
    if (destroyed || !STATES[next]) return;
    if (next === state) return;
    const prev = state;
    state = next;
    applyTargets();
    if (next === 'result' && prev !== 'result' && hasPrediction) impact(0.85);
  }

  function setPrediction(pred, o) {
    if (destroyed || !pred || typeof pred !== 'object') return;
    const src = pred.probabilities;
    let sum = 0;
    for (let i = 0; i < 4; i++) {
      const v = src ? Number(src[i]) : NaN;
      nextProbs[i] = Number.isFinite(v) && v > 0 ? v : 0;
      sum += nextProbs[i];
    }
    let ci = Math.round(Number(pred.classIndex));
    if (!(ci >= 0 && ci <= 3)) {
      ci = 0;
      for (let i = 1; i < 4; i++) if (nextProbs[i] > nextProbs[ci]) ci = i;
    }
    let conf = Number(pred.confidence);
    if (!Number.isFinite(conf)) conf = sum > 0 ? nextProbs[ci] / sum : 0.5;
    conf = clamp(conf, 0, 1);
    if (sum > 0) {
      for (let i = 0; i < 4; i++) nextProbs[i] /= sum;
    } else {
      for (let i = 0; i < 4; i++) nextProbs[i] = i === ci ? conf : (1 - conf) / 3;
    }
    const fresh = state !== 'result' || !hasPrediction || ci !== classIndex;
    for (let i = 0; i < 4; i++) probs[i] = nextProbs[i];
    classIndex = ci;
    confidence = conf;
    hasPrediction = true;
    state = 'result';
    applyTargets();
    let strength = o && Number.isFinite(o.impact) ? clamp(o.impact, 0, 1) : fresh ? 1 : 0.3;
    if (time - lastImpactAt < 0.45) strength *= 0.35;
    if (strength > 0) impact(strength);
  }

  function setOverride(on) {
    if (destroyed) return;
    const next = Boolean(on);
    if (next === override) return;
    override = next;
    applyTargets();
    if (next && !reduced) flash = Math.max(flash, 0.35);
  }

  function setPointer(x, y) {
    if (destroyed) return;
    if (x === null || x === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
      pointerActive = false;
      return;
    }
    pointerActive = true;
    pointerTX = clamp(x, -1.5, 1.5);
    pointerTY = clamp(y, -1.5, 1.5);
  }

  function start() {
    if (destroyed) return;
    started = true;
    updateRunning();
  }

  function stop() {
    started = false;
    updateRunning();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    started = false;
    updateRunning();
    if (ro) ro.disconnect();
    if (io) io.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onContextLost, false);
    canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
    if (opts.interactive) {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.style.touchAction = prevTouchAction;
      if (opts.cursor) canvas.style.cursor = prevCursor;
    }
    if (!gl.isContextLost()) {
      if (probeSync) gl.deleteSync(probeSync);
      probeSync = null;
      freeGL();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    R = null;
    api.onFrame = null;
  }

  // ================================================================ looks

  function amorphFor(conf) {
    return clamp((0.92 - conf) / 0.5, 0, 1);
  }

  function applyTargets() {
    const T = S.target;
    const result = state === 'result' && hasPrediction;
    const look = state === 'thinking' ? LOOKS.thinking : result ? CLASS_LOOKS[classIndex] : LOOKS.idle;
    for (let i = 0; i < LOOK_FIELDS.length; i++) T[LOOK_FIELDS[i][1]] = look[LOOK_FIELDS[i][0]];

    // confidence: low = amorphous, translucent, wobbly; high = crisp, solid, bright core
    const a = result ? amorphFor(confidence) : state === 'thinking' ? 0.45 : 0.25;
    T[AMP] *= 1 + 0.45 * a;
    T[WOBBLE] = (result ? 0.13 : 0.05) * a;
    T[DETAIL] *= 1 + 1.1 * a;
    T[ALPHA_MIN] = 1 - 0.52 * a;
    T[CORE] *= 1 - 0.45 * a;
    T[RESOLVED] = 1 - a;
    T[RIPPLE] = 1;

    // hard academic rule: constrained shape, dimmed probabilities, cage closes in
    T[OVERRIDE] = override ? 1 : 0;
    if (override) {
      T[AMP] *= 0.45;
      T[SPIKE] *= 0.4;
      T[WOBBLE] *= 0.3;
      T[SPIN] *= 0.6;
      T[RING_VIS] *= 0.42;
      T[PART_INT] *= 0.6;
    }

    const ci = result ? classIndex : 4;
    let r = pal[ci * 3], g = pal[ci * 3 + 1], b = pal[ci * 3 + 2];
    if (state === 'thinking') {
      r = mix(pal[12], 0.8, 0.3);
      g = mix(pal[13], 0.84, 0.3);
      b = mix(pal[14], 0.9, 0.3);
    }
    T[COL_R] = r;
    T[COL_G] = g;
    T[COL_B] = b;

    for (let i = 0; i < 4; i++) {
      T[PROB + i] = result ? probs[i] : 0.25;
      T[DOM + i] = result && i === classIndex ? 1 : 0;
    }
    T[THINK] = state === 'thinking' ? 1 : 0;
    T[SCAN] = state === 'thinking' && !reduced ? 1 : 0;

    if (reduced) {
      T[SPEED] = 0;
      T[BREATH] = 0;
      T[SPIN] = Math.min(T[SPIN], 0.045);
      T[RING_SPEED] = 0.04;
      T[PART_SPEED] *= 0.08;
      T[PART_EJECT] = 0;
      T[DETAIL_S] = 0;
      T[RIPPLE] = 0;
    }
  }

  function impact(strength) {
    lastImpactAt = time;
    if (reduced) {
      flash = Math.max(flash, 0.15 * strength);
      return;
    }
    shockAge = 0;
    shockStrength = strength;
    flash = Math.max(flash, strength);
    S.v[SCALE] += 1.05 * strength;
    mat3TransposeMulVec(shockDir, mOrb, 0, 0, 1);
  }

  // ================================================================ loop

  function shouldRun() {
    return started && !destroyed && !lost && pageVisible && onScreen;
  }

  function updateRunning() {
    if (shouldRun()) {
      if (!raf) {
        lastNow = 0;
        raf = requestAnimationFrame(frame);
      }
    } else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function frame(now) {
    raf = 0;
    if (!shouldRun()) return;
    raf = requestAnimationFrame(frame);
    // Fast screens: draw on every n-th refresh, on the frames the cohort field skips.
    if (!due(now, 1)) return;
    let dt = lastNow ? (now - lastNow) / 1000 : 1 / 60;
    const resumed = !lastNow || dt > 0.25;
    lastNow = now;
    if (resumed) dt = 1 / 60;
    if (needsResize) resize();
    if (probeSync) readProbe();
    update(Math.min(dt, 1 / 20));
    if (R) render();
    else if (fallbackPainter) fallbackPainter();
    trackPerformance(now, dt, resumed);
    if (api.onFrame) {
      info.time = time;
      info.quality = quality;
      api.onFrame(info);
    }
  }

  function readProbe() {
    const st = gl.clientWaitSync(probeSync, 0, 0);
    gl.deleteSync(probeSync);
    probeSync = null;
    if (st === gl.WAIT_FAILED) return;
    probes++;
    if (st === gl.TIMEOUT_EXPIRED) gpuBusy++;
  }

  function trackPerformance(now, dt, resumed) {
    frameCount++;
    if (!fpsWindowStart || resumed) {
      fpsWindowStart = now;
      frameCount = 0;
    } else if (now - fpsWindowStart >= 500) {
      info.fps = (frameCount * 1000) / (now - fpsWindowStart);
      fpsWindowStart = now;
      frameCount = 0;
    }
    if (resumed) {
      qualityCooldown = Math.max(qualityCooldown, 1);
      slowFor = 0;
      return;
    }
    const ms = dt * 1000;
    emaFrame += (ms - emaFrame) * 0.08;
    info.frameMs = emaFrame;
    if (qualityCooldown > 0) {
      qualityCooldown -= dt;
      return;
    }
    if (emaFrame > SLOW_FRAME_MS) {
      slowFor += dt;
      // Slow frames: is it our GPU work, or a throttled / busy page? Drop a
      // fence after this frame and look at it next frame (non-blocking). Only
      // created while frames are slow, so the normal path allocates nothing.
      if (!probeSync && R && quality < QUALITY.length - 1) probeSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    } else {
      slowFor = Math.max(0, slowFor - dt * 2);
    }
    if (slowFor > 2 && quality < QUALITY.length - 1 && R) {
      // GPU-bound when most probes were still pending one frame later. A 30 Hz
      // battery-saver cap or a busy main thread leaves the GPU idle: keep quality.
      const gpuBound = probes < 6 || gpuBusy / probes > 0.4;
      if (gpuBound) {
        quality++;
        applyQuality();
        qualityCooldown = 3;
      }
      slowFor = 0;
      probes = 0;
      gpuBusy = 0;
    }
  }

  // ================================================================ simulation

  function update(dt) {
    time += dt;
    const T = S.target;

    // pointer + look targets
    T[PTR_X] = pointerTX;
    T[PTR_Y] = pointerTY;
    T[PTR_AMT] = pointerActive && !dragging ? 1 : 0;
    T[LOOK_X] = pointerActive ? clamp(pointerTX, -1, 1) : 0;
    T[LOOK_Y] = pointerActive ? clamp(pointerTY, -1, 1) : 0;
    T[SWING_X] = 0;
    T[SWING_Y] = 0;
    T[SCALE] = 1;
    S.step(dt);
    const X = S.x;
    const think = clamp(X[THINK], 0, 1);

    // clocks (integrated, so speed changes never jump the pattern)
    const motion = reduced ? 0 : 1;
    noiseT += dt * X[SPEED];
    if (noiseT > NOISE_WRAP) noiseT -= NOISE_WRAP; // keeps simplex inputs small
    // Every wrap below is an exact period of how the clock is used (2000 pi
    // for angles, 17340 = 20 x the 867 simplex period for noise offsets), so
    // wrapping never makes the animation jump, even after hours.
    waveT = (waveT + dt * (0.35 + X[SPEED] * 1.6) * motion) % ANGLE_WRAP;
    wobbleT = (wobbleT + dt * 0.55 * motion) % NOISE_WRAP;
    rippleT = (rippleT + dt * 7 * motion) % ANGLE_WRAP;
    detailT = (detailT + dt * X[DETAIL_S]) % NOISE_WRAP;
    flickerT = (flickerT + dt * 11 * motion) % ANGLE_WRAP;
    filmT = (filmT + dt * 0.12 * motion) % ANGLE_WRAP;
    partT = (partT + dt * motion) % 10000;
    partOrbit = (partOrbit + dt * X[PART_SPEED]) % (2 * ANGLE_WRAP);
    scanT = (scanT + dt * 1.05) % 4000;
    precT = (precT + dt * (reduced ? 0.15 : 1)) % ANGLE_WRAP;
    breathT = (breathT + dt * 1.25 * motion) % ANGLE_WRAP;
    for (let i = 0; i < 4; i++) {
      ringPhase[i] = (ringPhase[i] + dt * X[RING_SPEED] * (0.085 + 0.022 * i)) % 1;
    }
    flash *= Math.exp(-dt * 5.5);
    if (flash < 0.001) flash = 0;
    shockAge += dt;

    // orientation: auto spin + drag inertia
    if (!dragging) {
      quatPreRotate(qOrb, 0, 1, 0, (X[SPIN] + dragVY) * dt);
      if (dragVX !== 0) quatPreRotate(qOrb, 1, 0, 0, dragVX * dt);
      const decay = Math.exp(-dt * 2.4);
      dragVX *= decay;
      dragVY *= decay;
      if (Math.abs(dragVX) < 1e-4) dragVX = 0;
      if (Math.abs(dragVY) < 1e-4) dragVY = 0;
    }

    // world transforms
    const bob = reduced ? 0 : Math.sin(time * 0.7) * 0.035;
    const breath = 1 + Math.sin(breathT) * 0.02 * X[BREATH];
    center[0] = 0;
    center[1] = bob;
    center[2] = 0;
    center[3] = X[SCALE] * breath;
    mat3RotY(mA, X[LOOK_X] * 0.3);
    mat3RotX(mB, -X[LOOK_Y] * 0.24);
    mat3Mul(mLook, mA, mB);
    mat3RotX(mElev, ELEVATION);
    mat3FromQuat(mQ, qOrb);
    mat3Mul(mA, mLook, mElev);
    mat3Mul(mOrb, mA, mQ);
    mat3Copy(mSys, mA);

    // probability rings
    const ringSat = clamp(X[RING_SAT], 0, 1);
    mat3RotY(mA, X[SWING_X]);
    mat3RotX(mB, X[SWING_Y]);
    mat3Mul(mC, mA, mB);
    mat3Mul(mA, mLook, mC); // look * swing
    for (let i = 0; i < 4; i++) {
      const g = RINGS[i];
      mat3RotZ(mB, g.az + precT * g.prec);
      mat3Mul(mC, mA, mB);
      mat3RotX(mB, g.tilt + Math.sin(precT * g.wobF + i * 1.7) * g.wob * motion);
      mat3Mul(ringRot, mC, mB, i * 9, 0, 0);

      const dom = clamp(X[DOM + i], 0, 1);
      let p = clamp(X[PROB + i], 0, 1);
      if (think > 0.001) {
        const osc = 0.14 + 0.22 * (0.5 + 0.5 * Math.sin(time * (1.7 + 0.43 * i) + i * 1.9));
        p = mix(p, reduced ? 0.25 : osc, think);
      }
      const vis = X[RING_VIS];
      ringA[i * 4] = g.r;
      ringA[i * 4 + 1] = (1.3 + 2.1 * dom) * pxRatio;
      ringA[i * 4 + 2] = p;
      ringA[i * 4 + 3] = ringPhase[i];
      const inten = (0.85 + 1.65 * dom) * vis;
      ringB[i * 4] = pal[i * 3] * inten;
      ringB[i * 4 + 1] = pal[i * 3 + 1] * inten;
      ringB[i * 4 + 2] = pal[i * 3 + 2] * inten;
      ringB[i * 4 + 3] = 1;
      ringC[i * 4] = 0;
      ringC[i * 4 + 1] = (2.0 + 1.7 * dom) * pxRatio;
      ringC[i * 4 + 2] = 0.11 + 0.1 * vis;
      ringC[i * 4 + 3] = 0;
    }

    // override cage (rigidly attached to the orb, closes in with overshoot;
    // the overshoot is capped so the bands never dip inside the orb)
    const ov = clamp(X[OVERRIDE], 0, 1.12);
    for (let j = 0; j < CAGE_COUNT; j++) {
      const k = CAGE_FIRST + j;
      mat3Mul(ringRot, mOrb, mCage, k * 9, 0, j * 9);
      ringA[k * 4] = mix(1.85, j === 0 ? 1.24 : 1.2, ov);
      ringA[k * 4 + 1] = (j === 0 ? 6 : 3) * pxRatio;
      ringA[k * 4 + 2] = 1;
      ringA[k * 4 + 3] = 0;
      ringB[k * 4] = X[COL_R];
      ringB[k * 4 + 1] = X[COL_G];
      ringB[k * 4 + 2] = X[COL_B];
      ringB[k * 4 + 3] = clamp(ov, 0, 1);
      ringC[k * 4] = 1;
      ringC[k * 4 + 1] = 0;
      ringC[k * 4 + 2] = 0;
      ringC[k * 4 + 3] = j === 0 ? 4 : 2;
    }
    ringSatValue = ringSat;

    // pointer -> point on the sphere (object space)
    projectPointer();
  }

  function projectPointer() {
    const amt = S.x[PTR_AMT];
    if (amt < 0.002) {
      pointerObj[3] = 0;
      return;
    }
    let dx = S.x[PTR_X] * tanX;
    let dy = S.x[PTR_Y] * tanY;
    let dz = -1;
    const inv = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
    dx *= inv;
    dy *= inv;
    dz *= inv;
    const ox = -center[0];
    const oy = -center[1];
    const oz = CAM_DIST - center[2];
    const rr = center[3];
    const b = ox * dx + oy * dy + oz * dz;
    const c = ox * ox + oy * oy + oz * oz - rr * rr;
    const disc = b * b - c;
    let t = -b;
    let fall = 1;
    if (disc >= 0) t = -b - Math.sqrt(disc);
    let hx = ox + dx * t;
    let hy = oy + dy * t;
    let hz = oz + dz * t;
    const hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    if (disc < 0) fall = Math.exp(-(hl - rr) * 5);
    hx /= hl;
    hy /= hl;
    hz /= hl;
    mat3TransposeMulVec(tmp3, mOrb, hx, hy, hz);
    pointerObj[0] = tmp3[0];
    pointerObj[1] = tmp3[1];
    pointerObj[2] = tmp3[2];
    pointerObj[3] = amt * fall;
  }

  // ================================================================ GL setup

  function initGL() {
    floatTargets = Boolean(gl.getExtension('EXT_color_buffer_float'));
    const orbProg = program(ORB_VS, ORB_FS, 'orb');
    const depthProg = program(ORB_VS, ORB_DEPTH_FS, 'orb-depth');
    const ringProg = program(RING_VS, RING_FS, 'ring');
    const partProg = program(PART_VS, PART_FS, 'particles');
    const blurProg = program(FULLSCREEN_VS, BLUR_FS, 'blur');
    const compProg = program(FULLSCREEN_VS, COMPOSITE_FS, 'composite');
    const all = [orbProg, depthProg, ringProg, partProg, blurProg, compProg];
    for (let i = 0; i < all.length; i++) checkProgram(all[i]);

    R = {
      orb: { prog: orbProg.prog, u: uniforms(orbProg.prog, [
        'uViewProj', 'uRot', 'uCenter', 'uShape', 'uShape2', 'uShape3', 'uPhase', 'uPointer', 'uShock', 'uCamPos', 'uViewport',
        'uBase', 'uScanCol', 'uMat', 'uMat2', 'uMat3', 'uMat4', 'uTimes', 'uPass',
      ]) },
      depth: { prog: depthProg.prog, u: uniforms(depthProg.prog, [
        'uViewProj', 'uRot', 'uCenter', 'uShape', 'uShape2', 'uShape3', 'uPhase', 'uPointer', 'uShock',
      ]) },
      ring: { prog: ringProg.prog, u: uniforms(ringProg.prog, [
        'uViewProj', 'uViewport', 'uCenter', 'uPxScale', 'uFirst', 'uRingRot', 'uRingA', 'uRingB', 'uRingC', 'uPass',
        'uExposure', 'uSat',
      ]) },
      part: { prog: partProg.prog, u: uniforms(partProg.prog, [
        'uViewProj', 'uCenter', 'uSysRot', 'uPart', 'uPart2', 'uPxScale', 'uPass', 'uColor', 'uViewport', 'uExposure',
      ]) },
      blur: { prog: blurProg.prog, u: uniforms(blurProg.prog, ['uTex', 'uStep']) },
      comp: { prog: compProg.prog, u: uniforms(compProg.prog, [
        'uBloom0', 'uBloom1', 'uBloom2', 'uBloomW', 'uViewport', 'uOrb', 'uShockC', 'uShockCol', 'uHalo', 'uDecode',
      ]) },
      shaders: [],
      meshes: {},
      mesh: null,
      ringVao: null,
      ringBuf: null,
      ringCount: 0,
      partVao: null,
      partBuf: null,
      emptyVao: gl.createVertexArray(),
      targets: null,
    };
    for (let i = 0; i < all.length; i++) R.shaders.push(all[i].vs, all[i].fs);

    // rings
    const strip = buildRingStrip(RING_SEGMENTS);
    R.ringVao = gl.createVertexArray();
    gl.bindVertexArray(R.ringVao);
    R.ringBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, R.ringBuf);
    gl.bufferData(gl.ARRAY_BUFFER, strip.data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    R.ringCount = strip.count;

    // particles
    R.partVao = gl.createVertexArray();
    gl.bindVertexArray(R.partVao);
    R.partBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, R.partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, buildParticleSeeds(PARTICLES), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // static sampler bindings
    gl.useProgram(R.blur.prog);
    gl.uniform1i(R.blur.u.uTex, 0);
    gl.useProgram(R.comp.prog);
    gl.uniform1i(R.comp.u.uBloom0, 0);
    gl.uniform1i(R.comp.u.uBloom1, 1);
    gl.uniform1i(R.comp.u.uBloom2, 2);
    gl.useProgram(null);

    useMesh(QUALITY[quality].mesh);
    needsResize = true;
  }

  function program(vsSrc, fsSrc, label) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc);
    gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc);
    gl.compileShader(fs);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    return { prog, vs, fs, label, vsSrc, fsSrc };
  }

  function checkProgram(p) {
    if (gl.getProgramParameter(p.prog, gl.LINK_STATUS) || gl.isContextLost()) return;
    const parts = [`[signal-orb] ${p.label} program failed to link: ${gl.getProgramInfoLog(p.prog)}`];
    if (!gl.getShaderParameter(p.vs, gl.COMPILE_STATUS)) parts.push(`vertex: ${gl.getShaderInfoLog(p.vs)}`);
    if (!gl.getShaderParameter(p.fs, gl.COMPILE_STATUS)) parts.push(`fragment: ${gl.getShaderInfoLog(p.fs)}`);
    throw new Error(parts.join('\n'));
  }

  function uniforms(prog, names) {
    const out = {};
    for (let i = 0; i < names.length; i++) out[names[i]] = gl.getUniformLocation(prog, names[i]);
    return out;
  }

  function useMesh(nSub) {
    meshN = nSub;
    if (!R.meshes[nSub]) {
      const geo = buildGeodesicSphere(nSub);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, geo.positions, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      R.meshes[nSub] = { vao, vbo, ibo, count: geo.count, type: geo.indexType === 'u32' ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
    }
    R.mesh = R.meshes[nSub];
  }

  function createTarget(w, h, withDepth) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, floatTargets ? gl.RGBA16F : gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let rb = null;
    if (withDepth) {
      rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, rb, w, h, ok };
  }

  function deleteTarget(t) {
    if (!t) return;
    gl.deleteTexture(t.tex);
    gl.deleteFramebuffer(t.fbo);
    if (t.rb) gl.deleteRenderbuffer(t.rb);
  }

  function freeTargets() {
    if (!R || !R.targets) return;
    const t = R.targets;
    deleteTarget(t.s0); deleteTarget(t.t0); deleteTarget(t.s1); deleteTarget(t.t1); deleteTarget(t.s2); deleteTarget(t.t2);
    R.targets = null;
  }

  function buildTargets(W, H) {
    freeTargets();
    // sized from CSS pixels: a soft glow needs no more, whatever the DPR
    const scale = QUALITY[quality].bloom / Math.max(1, pxRatio);
    const w0 = Math.max(8, Math.round(W * Math.min(0.5, scale)));
    const h0 = Math.max(8, Math.round(H * Math.min(0.5, scale)));
    const w1 = Math.max(4, w0 >> 1), h1 = Math.max(4, h0 >> 1);
    const w2 = Math.max(2, w1 >> 1), h2 = Math.max(2, h1 >> 1);
    const t = {
      s0: createTarget(w0, h0, true), t0: createTarget(w0, h0, false),
      s1: createTarget(w1, h1, false), t1: createTarget(w1, h1, false),
      s2: createTarget(w2, h2, false), t2: createTarget(w2, h2, false),
    };
    const ok = t.s0.ok && t.t0.ok && t.s1.ok && t.t1.ok && t.s2.ok && t.t2.ok;
    R.targets = t;
    if (!ok && floatTargets) {
      floatTargets = false; // half-float not renderable here: retry with RGBA8
      buildTargets(W, H);
    } else if (!ok) {
      freeTargets(); // render without bloom rather than fail
    }
  }

  function freeGL() {
    if (!R) return;
    freeTargets();
    const progs = [R.orb, R.depth, R.ring, R.part, R.blur, R.comp];
    for (let i = 0; i < progs.length; i++) gl.deleteProgram(progs[i].prog);
    for (let i = 0; i < R.shaders.length; i++) gl.deleteShader(R.shaders[i]);
    const keys = Object.keys(R.meshes);
    for (let i = 0; i < keys.length; i++) {
      const m = R.meshes[keys[i]];
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vbo);
      gl.deleteBuffer(m.ibo);
    }
    gl.deleteVertexArray(R.ringVao);
    gl.deleteBuffer(R.ringBuf);
    gl.deleteVertexArray(R.partVao);
    gl.deleteBuffer(R.partBuf);
    gl.deleteVertexArray(R.emptyVao);
  }

  function applyQuality() {
    if (!R) return;
    if (QUALITY[quality].mesh !== meshN) useMesh(QUALITY[quality].mesh);
    needsResize = true;
    resize();
  }

  // ================================================================ sizing

  function onResizeObserved() {
    needsResize = true;
    if (!raf) resize();
  }

  function resize() {
    needsResize = false;
    if (destroyed) return;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (!cssW || !cssH) {
      needsResize = true; // not laid out yet (display:none); try again later
      return;
    }
    const dpr = (opts.pixelRatio || Math.min(window.devicePixelRatio || 1, opts.maxDpr)) * QUALITY[quality].scale;
    const W = Math.max(1, Math.round(cssW * dpr));
    const H = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    pxRatio = W / cssW;
    const aspect = W / H;
    let fovY = FOV;
    if (aspect < 1) fovY = 2 * Math.atan(Math.tan(FOV / 2) / aspect);
    perspective(proj, fovY, aspect, 0.5, 40);
    viewProjFromCamera(viewProj, proj, CAM_DIST);
    tanY = Math.tan(fovY / 2);
    tanX = tanY * aspect;
    viewport[0] = W;
    viewport[1] = H;
    viewport[2] = W / Math.min(W, H);
    viewport[3] = H / Math.min(W, H);
    if (R && !lost) buildTargets(W, H);
  }

  // ================================================================ render

  function render() {
    const X = S.x;
    const W = canvas.width;
    const H = canvas.height;
    const t = R.targets;
    const flashBoost = 1 + 1.6 * flash;

    // where the orb sits on screen (for the composite shockwave / halo)
    const cw = viewProj[7] * center[1] + viewProj[15];
    orbScreenX = (viewProj[4] * center[1] + viewProj[12]) / cw;
    orbScreenY = (viewProj[5] * center[1] + viewProj[13]) / cw;
    orbScreenR = (center[3] / Math.sqrt(CAM_DIST * CAM_DIST - center[3] * center[3])) / Math.tan(FOV / 2);

    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);

    // ---- 1. selective bloom source (HDR, low resolution)
    if (t) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.s0.fbo);
      gl.viewport(0, 0, t.s0.w, t.s0.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const encode = floatTargets ? 1 : 0.25;
      drawScene(true, t.s0.w, t.s0.h, t.s0.w / W, 0.72, encode * flashBoost * 0.75);

      // ---- 2. blur pyramid (separable 9-tap gaussian, three levels)
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(R.blur.prog);
      gl.bindVertexArray(R.emptyVao);
      gl.activeTexture(gl.TEXTURE0);
      blur(t.s0, t.t0, 1 / t.s0.w, 0);
      blur(t.t0, t.s0, 0, 1 / t.t0.h);
      blur(t.s0, t.t1, 2 / t.s0.w, 0);
      blur(t.t1, t.s1, 0, 1 / t.t1.h);
      blur(t.s1, t.t2, 2 / t.s1.w, 0);
      blur(t.t2, t.s2, 0, 1 / t.t2.h);
    }

    // ---- 3. main pass straight into the (multisampled) canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    drawScene(false, W, H, 1, 0, 1);

    // ---- 4. composite: bloom + shockwave + halo, additive, premultiplied
    const c = R.comp;
    gl.useProgram(c.prog);
    gl.bindVertexArray(R.emptyVao);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (t) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.s0.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, t.s1.tex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, t.s2.tex);
      gl.uniform4f(c.u.uBloomW, 0.5, 0.62, 0.75, 1);
    } else {
      gl.uniform4f(c.u.uBloomW, 0, 0, 0, 0);
    }
    gl.uniform1f(c.u.uDecode, floatTargets ? 1 : 4);
    gl.uniform4fv(c.u.uViewport, viewport);
    gl.uniform4f(c.u.uOrb, orbScreenX, orbScreenY, orbScreenR, time);
    let shockR = 0, shockI = 0, shockW = 0.05;
    if (shockAge < 1.2 && !reduced) {
      const p = shockAge / 1.15;
      const e = 1 - Math.pow(1 - Math.min(p, 1), 3);
      shockR = orbScreenR * (1.02 + 1.2 * e);
      shockI = shockStrength * Math.pow(Math.max(0, 1 - p), 1.6) * 0.55;
      shockW = orbScreenR * (0.025 + 0.11 * p);
    }
    gl.uniform4f(c.u.uShockC, shockR, shockI, shockW, shockI);
    gl.uniform3f(c.u.uShockCol, X[COL_R] * 1.6 + 0.08, X[COL_G] * 1.6 + 0.08, X[COL_B] * 1.6 + 0.08);
    const halo = X[HALO] * 0.05 * X[BRIGHT];
    gl.uniform4f(c.u.uHalo, X[COL_R], X[COL_G], X[COL_B], halo);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  function blur(src, dst, sx, sy) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, dst.w, dst.h);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform2f(R.blur.u.uStep, sx, sy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Draw order: back rings / particles -> orb -> front rings / particles.
  function drawScene(bloom, w, h, pxScale, threshold, gain) {
    viewport[0] = w;
    viewport[1] = h;
    const ov = clamp(S.x[OVERRIDE], 0, 1);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);

    drawRings(0, 4, -1, bloom, pxScale, threshold, gain, true);
    if (ov > 0.002) drawRings(CAGE_FIRST, CAGE_COUNT, -1, bloom, pxScale, threshold, gain, false);
    drawParticles(-1, bloom, pxScale, threshold, gain);

    drawOrb(bloom, threshold, gain);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    if (ov > 0.002) drawRings(CAGE_FIRST, CAGE_COUNT, 1, bloom, pxScale, threshold, gain, false);
    drawRings(0, 4, 1, bloom, pxScale, threshold, gain, true);
    drawParticles(1, bloom, pxScale, threshold, gain);

    viewport[0] = canvas.width;
    viewport[1] = canvas.height;
  }

  function setOrbVertexUniforms(u) {
    const X = S.x;
    gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
    gl.uniformMatrix3fv(u.uRot, false, mOrb);
    gl.uniform4fv(u.uCenter, center);
    gl.uniform4f(u.uShape, X[AMP], X[FREQ], clamp(X[SPIKE], 0, 1), X[WARP]);
    let shockAmp = 0;
    if (shockAge < 1.6 && !reduced) shockAmp = 0.055 * shockStrength * Math.exp(-shockAge * 1.9);
    gl.uniform4f(u.uShape2, Math.max(0, X[WAVES]), Math.max(0, X[WOBBLE]), X[RIPPLE], shockAmp);
    gl.uniform4f(u.uShape3, Math.max(0, X[OCT]), Math.max(0, X[RIDGE]), Math.max(0, X[PEAK]), Math.max(0.3, X[WAVE_F]));
    gl.uniform4f(u.uPhase, noiseT, waveT, wobbleT, rippleT);
    gl.uniform4fv(u.uPointer, pointerObj);
    gl.uniform4f(u.uShock, shockDir[0], shockDir[1], shockDir[2], shockAge * 2.9);
  }

  function drawOrb(bloom, threshold, gain) {
    const X = S.x;
    const mesh = R.mesh;
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.bindVertexArray(mesh.vao);

    if (!bloom) {
      // depth pre-pass: the translucent orb then blends exactly one layer
      gl.useProgram(R.depth.prog);
      setOrbVertexUniforms(R.depth.u);
      gl.disable(gl.BLEND);
      gl.colorMask(false, false, false, false);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
      gl.colorMask(true, true, true, true);
      gl.depthMask(false);
      gl.depthFunc(gl.LEQUAL);
    } else {
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    }

    const o = R.orb;
    const u = o.u;
    gl.useProgram(o.prog);
    setOrbVertexUniforms(u);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform4fv(u.uViewport, viewport);
    gl.uniform3f(u.uBase, X[COL_R], X[COL_G], X[COL_B]);
    const think = clamp(X[THINK], 0, 1);
    const scanIdx = (Math.floor(scanT) % 4) * 3;
    gl.uniform3f(u.uScanCol, pal[scanIdx] * 1.2 + 0.25, pal[scanIdx + 1] * 1.2 + 0.25, pal[scanIdx + 2] * 1.2 + 0.25);
    gl.uniform4f(u.uMat, clamp(X[GLOSS], 0, 1), Math.max(0, X[IRI]), Math.max(0, X[RIM]), Math.max(0, X[HOT]));
    // thinking: the core pulses like a processing heartbeat
    const pulse = reduced ? 1 : 1 + think * 0.55 * Math.pow(0.5 + 0.5 * Math.sin(time * 9.4), 3);
    gl.uniform4f(u.uMat2, Math.max(0, X[DETAIL]), X[DETAIL_F], Math.max(0, X[CORE]) * pulse, clamp(X[ALPHA_MIN], 0.2, 1));
    let bright = X[BRIGHT];
    if (reduced && think > 0.01) bright *= 1 - 0.12 * think * (0.5 + 0.5 * Math.sin(time * 2.4));
    gl.uniform4f(u.uMat3, clamp(X[SAT], 0, 1.2), bright, clamp(X[SCAN], 0, 1), flash);
    gl.uniform4f(u.uMat4, clamp(X[RESOLVED], 0, 1), clamp(X[OVERRIDE], 0, 1), 0.9, msaa || bloom ? 0 : 1);
    const scanPos = 1.3 - (scanT % 1) * 2.6;
    gl.uniform4f(u.uTimes, detailT, flickerT, scanPos, filmT);
    gl.uniform4f(u.uPass, bloom ? 1 : 0, threshold, gain, 1);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);

    gl.disable(gl.CULL_FACE);
    gl.depthFunc(gl.LESS);
    gl.depthMask(false);
  }

  function drawRings(first, count, side, bloom, pxScale, threshold, gain, additive) {
    const r = R.ring;
    const u = r.u;
    gl.useProgram(r.prog);
    if (additive) gl.blendFunc(gl.ONE, gl.ONE);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
    gl.uniform4fv(u.uViewport, viewport);
    gl.uniform3f(u.uCenter, center[0], center[1], center[2]);
    gl.uniform1f(u.uPxScale, pxScale);
    gl.uniform1i(u.uFirst, first);
    gl.uniformMatrix3fv(u.uRingRot, false, ringRot);
    gl.uniform4fv(u.uRingA, ringA);
    gl.uniform4fv(u.uRingB, ringB);
    gl.uniform4fv(u.uRingC, ringC);
    gl.uniform4f(u.uPass, side, bloom ? 1 : 0, threshold, gain);
    gl.uniform1f(u.uExposure, 1);
    gl.uniform1f(u.uSat, ringSatValue);
    gl.bindVertexArray(R.ringVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, R.ringCount, count);
  }

  function drawParticles(side, bloom, pxScale, threshold, gain) {
    const X = S.x;
    const inten = X[PART_INT] * X[BRIGHT];
    if (inten < 0.01) return;
    const p = R.part;
    const u = p.u;
    gl.useProgram(p.prog);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
    gl.uniform3f(u.uCenter, center[0], center[1], center[2]);
    gl.uniformMatrix3fv(u.uSysRot, false, mSys);
    gl.uniform4f(u.uPart, partT, clamp(X[PART_EJECT], 0, 1), 2.6 * pxRatio, inten);
    gl.uniform4f(u.uPart2, 1.28, 2.05, partOrbit, reduced ? 0 : 2.4);
    gl.uniform1f(u.uPxScale, pxScale);
    gl.uniform4f(u.uPass, side, bloom ? 1 : 0, threshold, gain);
    gl.uniform3f(u.uColor, X[COL_R] * 1.5 + 0.12, X[COL_G] * 1.5 + 0.12, X[COL_B] * 1.5 + 0.12);
    gl.uniform4fv(u.uViewport, viewport);
    gl.uniform1f(u.uExposure, 1);
    gl.bindVertexArray(R.partVao);
    gl.drawArrays(gl.POINTS, 0, PARTICLES);
  }

  // ================================================================ events

  function onIntersect(entries) {
    const e = entries[entries.length - 1];
    onScreen = e.isIntersecting;
    updateRunning();
  }

  function onVisibility() {
    pageVisible = !document.hidden;
    updateRunning();
  }

  function onContextLost(e) {
    e.preventDefault();
    lost = true;
    R = null;
    probeSync = null; // GL objects die with the context
    updateRunning();
  }

  function onContextRestored() {
    if (destroyed) return;
    lost = false;
    try {
      initGL();
    } catch (err) {
      console.error(err);
      R = null;
    }
    resize();
    updateRunning();
  }

  function localPointer(e) {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    pointerTX = (e.offsetX / w) * 2 - 1;
    pointerTY = 1 - (e.offsetY / h) * 2;
  }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragging = true;
    dragId = e.pointerId;
    lastPX = e.clientX;
    lastPY = e.clientY;
    lastPT = performance.now();
    dragVX = 0;
    dragVY = 0;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* capture is best effort */
    }
    if (opts.cursor) canvas.style.cursor = 'grabbing';
  }

  function onPointerMove(e) {
    if (dragging && e.pointerId === dragId) {
      const now = performance.now();
      const dtm = Math.max(8, now - lastPT) / 1000;
      const k = (Math.PI * 1.3) / Math.max(160, canvas.clientWidth || 160);
      const ay = (e.clientX - lastPX) * k;
      const ax = (e.clientY - lastPY) * k;
      lastPX = e.clientX;
      lastPY = e.clientY;
      lastPT = now;
      quatPreRotate(qOrb, 0, 1, 0, ay);
      quatPreRotate(qOrb, 1, 0, 0, ax);
      dragVY = clamp(mix(dragVY, ay / dtm, 0.5), -6, 6);
      dragVX = clamp(mix(dragVX, ax / dtm, 0.5), -6, 6);
      S.x[SWING_X] = clamp(S.x[SWING_X] + ay * 0.45, -0.5, 0.5);
      S.x[SWING_Y] = clamp(S.x[SWING_Y] + ax * 0.45, -0.5, 0.5);
    }
    if (e.pointerType !== 'touch') {
      pointerActive = true;
      localPointer(e);
    }
  }

  function onPointerUp(e) {
    if (e.pointerId !== dragId) return;
    dragging = false;
    dragId = -1;
    if (performance.now() - lastPT > 90) {
      dragVX = 0;
      dragVY = 0;
    }
    if (reduced) {
      dragVX *= 0.3;
      dragVY *= 0.3;
    }
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch (err) {
      /* already released */
    }
    if (opts.cursor) canvas.style.cursor = 'grab';
    if (e.pointerType === 'touch') pointerActive = false;
  }

  function onPointerLeave(e) {
    if (!dragging && e.pointerType !== 'touch') pointerActive = false;
  }

  // ================================================================ fallbacks / dev

  // Shaders failed on a live WebGL2 context (driver bug): the canvas cannot
  // switch to a 2D context any more, so paint the 2D orb offscreen and blit it.
  function initBlitFallback() {
    R = null;
    try {
      const prog = program(FULLSCREEN_VS, BLIT_FS, 'blit');
      checkProgram(prog);
      const off = document.createElement('canvas');
      const ctx = off.getContext('2d');
      const tex = gl.createTexture();
      const vao = gl.createVertexArray();
      const look = {
        color: [135, 146, 168], ringColors: [[255, 90, 79], [255, 178, 56], [53, 224, 208], [200, 255, 77]],
        probs: [0.25, 0.25, 0.25, 0.25], dominant: -1, confidence: 0.5, state: 'idle', override: false, spin: 0, glow: 1,
      };
      fallbackPainter = () => {
        off.width = canvas.width;
        off.height = canvas.height;
        look.state = state;
        look.override = override;
        look.dominant = state === 'result' ? classIndex : -1;
        look.confidence = confidence;
        for (let i = 0; i < 4; i++) look.probs[i] = state === 'result' ? probs[i] : 0.25;
        const src = state === 'result' && classIndex >= 0 ? classIndex : -1;
        const hex = opts.colors[src >= 0 ? PALETTE_KEYS[src] : 'idle'];
        const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
        if (m) {
          const v = parseInt(m[1], 16);
          look.color = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
        }
        paintOrb2D(ctx, off.width, off.height, look);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, off);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.useProgram(prog.prog);
        gl.bindVertexArray(vao);
        gl.disable(gl.BLEND);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
    } catch (err) {
      console.error(err);
      fallbackPainter = null;
    }
  }

  // Synchronous benchmark: renders n frames back to back and waits for the
  // GPU (readPixels) -> upper bound of CPU + GPU cost per frame, in ms.
  function renderFrames(count = 120) {
    if (!R) return NaN;
    const px = new Uint8Array(4);
    if (needsResize) resize();
    update(1 / 60);
    render();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now();
    for (let i = 0; i < count; i++) {
      update(1 / 60);
      render();
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return (performance.now() - t0) / count;
  }

  // GPU time per frame via EXT_disjoint_timer_query_webgl2 (if exposed). The
  // frames are issued back to back, each wrapped in its own timer query, and
  // the results are polled with timers (independent of rAF throttling).
  function measureGpu(count = 60) {
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!ext || !R) return Promise.resolve(null);
    if (needsResize) resize();
    const pending = [];
    for (let i = 0; i < count; i++) {
      const q = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      update(1 / 60);
      render();
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(q);
    }
    return new Promise((resolve) => {
      const results = [];
      let polls = 0;
      const poll = () => {
        if (destroyed || !R || gl.isContextLost()) return resolve(null);
        for (let i = pending.length - 1; i >= 0; i--) {
          const q = pending[i];
          if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
            if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) results.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(q);
            pending.splice(i, 1);
          }
        }
        if (pending.length && ++polls < 200) return setTimeout(poll, 16);
        results.sort((a, b) => a - b);
        resolve(results.length ? {
          median: results[results.length >> 1], p90: results[Math.floor(results.length * 0.9)],
          min: results[0], max: results[results.length - 1], n: results.length,
        } : null);
      };
      setTimeout(poll, 16);
    });
  }
}
