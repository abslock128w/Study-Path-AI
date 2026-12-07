// cohort-layout.js
// Data analysis, per-formation particle encodings (computed once), aspect-dependent
// layout (uniform values + camera poses) and a JS mirror of the shader decode used by
// the 2D fallback, the focus particle and getAnchors().
import { TAU, GOLDEN_ANGLE, clamp, hash01, gauss, poseBasis } from './cohort-math.js';

export const FORMATIONS = Object.freeze(['nebula', 'scatter', 'clusters', 'columns', 'orbit']);
export const NF = 5;
export const NCLASS = 4;
export const POSE = 10; // tx ty tz az el dist fov roll shiftX shiftY
export const VIS = 8;   // focalMul dofNear dofFar fogNear fogFar bloom sway -

const D2R = Math.PI / 180;

// ------------------------------------------------------------------ data analysis

function scoreOf(co, a, p, s, asg, inn, back, c) {
  const sR = Math.max(1, co.shMax - co.shMin);
  const bR = Math.max(1, co.backMax);
  const base = 0.2 * a / 100 + 0.24 * p / 100 + 0.18 * clamp((s - co.shMin) / sR, 0, 1) +
    0.12 * asg / 100 + 0.14 * inn / 100 + 0.12 * (1 - clamp(back / bR, 0, 1));
  return 0.5 * base + 0.5 * c / 3;
}

const niceRange = (lo, hi) => {
  const a = Math.floor(lo / 10) * 10;
  let b = Math.ceil(hi / 10) * 10;
  if (b <= a) b = a + 10;
  return [a, b];
};

export function analyseCohort(data, strideOpt, countOpt) {
  const stride = (strideOpt | 0) >= 7 ? strideOpt | 0 : 7;
  const bytes = data && data.length ? data : new Uint8Array(0);
  const maxN = Math.floor(bytes.length / stride);
  const cnum = Number(countOpt);
  const n = Number.isFinite(cnum) && cnum >= 0 ? Math.min(Math.floor(cnum), maxN) : maxN;
  const cls = new Uint8Array(n);
  const counts = [0, 0, 0, 0];
  let aMin = 255, aMax = 0, pMin = 255, pMax = 0, sMin = 255, sMax = 0, bMax = 0;
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    const a = bytes[o], p = bytes[o + 1], s = bytes[o + 2], b = bytes[o + 5];
    const c = Math.min(3, bytes[o + 6]);
    cls[i] = c; counts[c]++;
    if (a < aMin) aMin = a; if (a > aMax) aMax = a;
    if (p < pMin) pMin = p; if (p > pMax) pMax = p;
    if (s < sMin) sMin = s; if (s > sMax) sMax = s;
    if (b > bMax) bMax = b;
  }
  if (n === 0) { aMin = 0; aMax = 100; pMin = 0; pMax = 100; sMin = 0; sMax = 120; }
  const co = {
    n, stride, data: bytes, cls, counts, nMax: Math.max(1, counts[0], counts[1], counts[2], counts[3]),
    shMin: sMin, shMax: sMax, backMax: bMax,
    attRange: niceRange(aMin, aMax), prevRange: niceRange(pMin, pMax), shRange: niceRange(sMin, sMax),
  };
  const score = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    score[i] = scoreOf(co, bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3], bytes[o + 4], bytes[o + 5], cls[i]);
  }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((x, y) => (score[y] - score[x]) || (x - y));
  const gRank = new Float32Array(n);
  const classRank = new Uint32Array(n);
  const scoresDesc = new Float32Array(n);
  const classScoresDesc = counts.map((c) => new Float32Array(c));
  const seen = [0, 0, 0, 0];
  for (let r = 0; r < n; r++) {
    const i = order[r];
    gRank[i] = n > 1 ? r / (n - 1) : 0;
    scoresDesc[r] = score[i];
    const c = cls[i];
    classScoresDesc[c][seen[c]] = score[i];
    classRank[i] = seen[c]++;
  }
  co.score = score; co.gRank = gRank; co.classRank = classRank;
  co.scoresDesc = scoresDesc; co.classScoresDesc = classScoresDesc;
  return co;
}

// number of entries strictly greater than s in a descending array
function countGreater(desc, s) {
  let lo = 0, hi = desc.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (desc[mid] > s) lo = mid + 1; else hi = mid; }
  return lo;
}

// ------------------------------------------------------------------ encoders (one vec4 each)

function encNebula(q, h1, h2, h3, h4, h5, h6, h7, out, o) {
  let x, y, z, w;
  if (q < 0.085) { // bulge: the strongest students form the glowing core
    const u = q / 0.085;
    const rr = 0.08 + 1.75 * Math.pow(u, 0.62) * (0.35 + 0.65 * h1);
    const ct = h2 * 2 - 1, st = Math.sqrt(Math.max(0, 1 - ct * ct)), ph = h3 * TAU;
    x = rr * st * Math.cos(ph); y = rr * ct * 0.52; z = rr * st * Math.sin(ph);
    w = 1.6 - 0.55 * u;
  } else if (q < 0.9) { // disc: log-spiral arms + inter-arm dust, warped into filaments
    const t = (q - 0.085) / 0.815;
    const r = Math.max(0.7, 1.35 + 8.6 * Math.pow(t, 0.9) + gauss(h1, h2) * 0.3);
    const dust = h3 < 0.14;
    let th;
    if (dust) th = h4 * TAU;
    else {
      const arm = Math.min(3, Math.floor(h4 * 4));
      const major = (arm & 1) === 0;
      th = arm * (Math.PI / 2) + (major ? 0 : 0.42) + Math.log(r) * 2.25 + gauss(h5, h6) * (major ? 0.12 : 0.2);
    }
    x = r * Math.cos(th); z = r * Math.sin(th);
    y = gauss(h6, h1) * (0.16 + 0.5 * Math.exp(-r / 2.2));
    const k = r / 10;
    const wx = Math.sin(z * 0.55 + 1.3 + Math.sin(x * 0.31) * 1.7);
    const wz = Math.sin(x * 0.6 - 0.7 + Math.sin(z * 0.27) * 1.9);
    x += wx * 0.55 * k; z += wz * 0.55 * k;
    y += Math.sin(x * 0.45 + z * 0.3) * 0.25 * k;
    w = dust ? 0.5 : 0.75 + 0.35 * (1 - t);
  } else { // sparse halo around (and near) the camera
    const rr = 2.6 + 10.5 * Math.pow(h1, 0.75);
    const ct = h2 * 2 - 1, st = Math.sqrt(Math.max(0, 1 - ct * ct)), ph = h3 * TAU;
    x = rr * st * Math.cos(ph); y = rr * ct * 0.8; z = rr * st * Math.sin(ph);
    w = 0.38;
  }
  if (h7 < 0.0075) w = 2.6; // a few bright stars
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = w;
}

function encScatter(a, p, s, h1, h2, h3, co, out, o) {
  const xr = co.attRange, yr = co.prevRange, sr = co.shRange;
  out[o] = clamp((a + (h1 - 0.5) * 0.96 - xr[0]) / (xr[1] - xr[0]), 0, 1);
  out[o + 1] = clamp((p + (h2 - 0.5) * 0.96 - yr[0]) / (yr[1] - yr[0]), 0, 1);
  out[o + 2] = clamp((s + (h3 - 0.5) * 0.96 - sr[0]) / (sr[1] - sr[0]), 0, 1);
  out[o + 3] = 1;
}

// k = rank inside the class (0 = best). Best quarter fills the core, the rest three shells.
function encCluster(k, nc, h1, h2, h3, out, o) {
  let x = 0, y = 0, z = 0, w = 0.3;
  if (nc > 0) {
    const nCore = Math.floor(nc * 0.26);
    if (k < nCore) {
      const rr = 0.8 * Math.cbrt((k + 0.5) / nCore);
      const ct = h1 * 2 - 1, st = Math.sqrt(Math.max(0, 1 - ct * ct)), ph = h2 * TAU;
      x = rr * st * Math.cos(ph); y = rr * ct; z = rr * st * Math.sin(ph);
      w = 0.25;
    } else {
      const rest = nc - nCore, j = k - nCore;
      const a0 = 0.7056, a1 = 0.8464, tot = a0 + a1 + 1;
      const n0 = Math.round(rest * a0 / tot), n1 = Math.round(rest * a1 / tot), n2 = rest - n0 - n1;
      let shell, jj, N;
      if (j < n0) { shell = 0; jj = j; N = n0; } else if (j < n0 + n1) { shell = 1; jj = j - n0; N = n1; } else { shell = 2; jj = j - n0 - n1; N = n2; }
      N = Math.max(1, N);
      const rad = (shell === 0 ? 0.84 : shell === 1 ? 0.92 : 1.0) + (h3 - 0.5) * 0.02;
      const fy = clamp(1 - 2 * (jj + 0.2 + 0.6 * h1) / N, -1, 1);
      const fr = Math.sqrt(Math.max(0, 1 - fy * fy));
      const th = (jj * GOLDEN_ANGLE + shell * 1.7 + (h2 - 0.5) * 2.5 / Math.sqrt(N)) % TAU;
      x = rad * fr * Math.cos(th); y = rad * fy; z = rad * fr * Math.sin(th);
      w = shell === 2 ? 1 : 0.6;
    }
  }
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = w;
}

// kAsc = rank inside the class from the bottom (0 = weakest). flag: 0 volume, 1 edge, 2 top rim.
function encColumn(kAsc, nc, h1, h2, h3, out, o) {
  const f = nc > 0 ? (kAsc + 0.5) / nc : 0;
  let u, v, wz, flag;
  if (h1 < 0.1) {
    const c = Math.min(3, Math.floor(h2 * 4));
    u = (c & 1) ? 1 : -1; wz = (c & 2) ? 1 : -1; v = f; flag = 1;
  } else if (h1 < 0.15) {
    const s = h2 * 4, side = Math.min(3, Math.floor(s)), tp = (s - side) * 2 - 1;
    if (side === 0) { u = tp; wz = -1; } else if (side === 1) { u = 1; wz = tp; } else if (side === 2) { u = -tp; wz = 1; } else { u = -1; wz = -tp; }
    v = 1; flag = 2;
  } else {
    u = h2 * 2 - 1; wz = h3 * 2 - 1; v = f; flag = 0;
  }
  out[o] = u; out[o + 1] = v; out[o + 2] = wz; out[o + 3] = flag;
}

// Excellent is the innermost (hottest, fastest) ring, Low the outermost.
function encOrbit(c, k, h1, h2, h3, h4, h5, h6, out, o) {
  const ri = 3 - c;
  const rho0 = 0.95 + 0.52 * ri;
  let rho = rho0 + gauss(h1, h2) * (0.07 + 0.018 * ri);
  let y = gauss(h3, h4) * (0.022 + 0.018 * ri);
  let th = (k * GOLDEN_ANGLE + h5 * 0.15) % TAU;
  let w = 1;
  if (h6 < 0.07) { rho += gauss(h2, h5) * 0.28; y *= 2.6; w = 0.5; } else if (h6 > 0.95) {
    const step = TAU / 48;
    th = Math.round(th / step) * step; rho = rho0 + (h1 - 0.5) * 0.18; y *= 0.25; w = 1.7;
  }
  out[o] = Math.max(0.3, rho); out[o + 1] = th; out[o + 2] = y; out[o + 3] = w;
}

// ------------------------------------------------------------------ build all encodings

export function buildEncodings(co) {
  const n = co.n, d = co.data, st = co.stride;
  const forms = new Float32Array(NF * n * 4);
  const meta = new Float32Array(n * 4);
  const shR = Math.max(1, co.shMax - co.shMin);
  for (let i = 0; i < n; i++) {
    const o = i * st, c = co.cls[i], nc = co.counts[c], k = co.classRank[i];
    const h1 = hash01(i, 1), h2 = hash01(i, 2), h3 = hash01(i, 3), h4 = hash01(i, 4);
    const h5 = hash01(i, 5), h6 = hash01(i, 6), h7 = hash01(i, 7);
    meta[i * 4] = c; meta[i * 4 + 1] = hash01(i, 8);
    meta[i * 4 + 2] = clamp((d[o + 2] - co.shMin) / shR, 0, 1); meta[i * 4 + 3] = co.score[i];
    encNebula(co.gRank[i], h1, h2, h3, h4, h5, h6, h7, forms, (0 * n + i) * 4);
    encScatter(d[o], d[o + 1], d[o + 2], h4, h5, h6, co, forms, (1 * n + i) * 4);
    encCluster(k, nc, h2, h3, h4, forms, (2 * n + i) * 4);
    encColumn(nc - 1 - k, nc, h5, h6, h7, forms, (3 * n + i) * 4);
    encOrbit(c, k, h1, h3, h5, h7, h2, h6, forms, (4 * n + i) * 4);
  }
  return { forms, meta };
}

const num = (v, f) => (Number.isFinite(+v) ? +v : f);

// Encodes a single (possibly hypothetical) student into out[0..19]; returns its class.
export function encodeStudent(co, s, out) {
  const a = clamp(num(s.attendance, 75), 0, 100), p = clamp(num(s.previous_marks, 70), 0, 100);
  const sh = clamp(num(s.study_hours, 4) * 10, 0, 255), asg = clamp(num(s.assignment_score, 60), 0, 100);
  const inn = clamp(num(s.internal_score, 60), 0, 100), back = clamp(num(s.backlogs, 0), 0, 10);
  const c = clamp(Math.round(num(s.classIndex, 1)), 0, 3);
  const sc = scoreOf(co, a, p, sh, asg, inn, back, c);
  const q = co.n > 1 ? clamp(countGreater(co.scoresDesc, sc) / (co.n - 1), 0, 1) : 0;
  const nc = co.counts[c], kc = countGreater(co.classScoresDesc[c], sc);
  const seed = (Math.round(a * 7) * 73856093) ^ (Math.round(p * 7) * 19349663) ^ (Math.round(sh) * 83492791) ^ (Math.round(asg + inn * 101) * 2654435);
  encNebula(q, hash01(seed, 1), hash01(seed, 2), hash01(seed, 3), hash01(seed, 4), hash01(seed, 5), hash01(seed, 6), 1, out, 0);
  encScatter(a, p, sh, 0.5, 0.5, 0.5, co, out, 4);
  out[8] = 0; out[9] = 0; out[10] = 0; out[11] = 1;                     // sphere centre
  out[12] = 0; out[13] = nc > 0 ? 1 - (kc + 0.5) / (nc + 1) : 0.02; out[14] = 0; out[15] = 3; // tower axis at its rank
  out[16] = 0; out[17] = 0; out[18] = 0; out[19] = 1;                   // calm centre of the disc
  return c;
}

// ------------------------------------------------------------------ layout

const BASE_POSE = [
  // tx, ty, tz, az, el, dist, fovDeg, roll, shiftX, shiftY
  [0, 0.2, 0, 0.95, 0.3, 7.2, 62, -0.12, 0.1, 0.05],
  [0, -0.05, 0, 0.62, 0.36, 0, 30, 0, 0, 0],
  [0, -0.05, 0, 0.42, 0.3, 0, 30, 0, 0, 0],
  [0, 0, 0, -0.55, 0.13, 0, 34, 0, 0, 0],
  [0, 0, 0, 0.25, 0.61, 0, 32, 0.04, 0, 0],
];
const BASE_VIS = [
  // focalMul, dofNear, dofFar, fogNear, fogFar (x distance), bloom, sway
  [1.0, 0.015, 0.0015, 1.15, 2.6, 0.8, 1.0, 0],
  [1.0, 0.0045, 0.0025, 1.12, 1.9, 0.35, 0.55, 0],
  [1.0, 0.007, 0.0035, 1.08, 1.85, 0.45, 0.6, 0],
  [1.0, 0.0075, 0.004, 1.12, 2.1, 0.45, 0.55, 0],
  [1.0, 0.006, 0.0035, 1.08, 1.9, 0.4, 0.6, 0],
];
const FORM_SIZE = [0.032, 0.0135, 0.014, 0.012, 0.013];   // world-space sprite radius
const FORM_BRIGHT = [0.75, 1.1, 0.95, 0.75, 0.8];
// fill fractions of the half-viewport (x, y) per formation: landscape (room for setOffset(0.3)) / portrait
const FIT_L = [[0, 0], [0.5, 0.74], [0.6, 0.72], [0.5, 0.74], [0.66, 0.8]];
const FIT_P = [[0, 0], [0.86, 0.5], [0.88, 0.55], [0.86, 0.55], [0.92, 0.6]];
const AXES = [[0.38, 0.92, 0.1, 0.16], [-0.3, 0.95, 0.12, -0.13], [0.22, 0.9, -0.38, 0.15], [-0.15, 0.93, -0.33, -0.2]];

export function createLayout() {
  return {
    aspect: 0, portrait: false, scatHalf: 1,
    clu: new Float32Array(16), cluAxis: new Float32Array(16),
    col: new Float32Array(16), floorY: -1.15, floor: new Float32Array(4), colHmax: 2.3,
    formSize: new Float32Array(FORM_SIZE), formBright: new Float32Array(FORM_BRIGHT),
    pose: new Float32Array(NF * POSE), vis: new Float32Array(NF * VIS),
  };
}

const TMPB = new Float32Array(12);

function fitDist(p, o, box, aspect, fx, fy) {
  poseBasis(TMPB, p[o], p[o + 1], p[o + 2], p[o + 3], p[o + 4], 1, p[o + 7]);
  const tanY = Math.tan(p[o + 6] / 2), tanX = tanY * aspect;
  let d = 0;
  for (let i = 0; i < 8; i++) {
    const rx = ((i & 1) ? box[3] : box[0]) - p[o];
    const ry = ((i & 2) ? box[4] : box[1]) - p[o + 1];
    const rz = ((i & 4) ? box[5] : box[2]) - p[o + 2];
    const xv = rx * TMPB[3] + ry * TMPB[4] + rz * TMPB[5];
    const yv = rx * TMPB[6] + ry * TMPB[7] + rz * TMPB[8];
    const zv = rx * TMPB[9] + ry * TMPB[10] + rz * TMPB[11];
    d = Math.max(d, Math.abs(xv) / (fx * tanX) - zv, Math.abs(yv) / (fy * tanY) - zv);
  }
  return d;
}

export function computeLayout(co, aspect, L) {
  aspect = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const portrait = aspect < 0.85;
  L.aspect = aspect; L.portrait = portrait;
  const nMax = co.nMax;
  // clusters: sphere radius ~ cube root of the count (equal particle density)
  const R = [0, 0, 0, 0];
  let Rmax = 0;
  for (let c = 0; c < 4; c++) { R[c] = co.counts[c] > 0 ? 0.8 * Math.cbrt(co.counts[c] / nMax) : 0; Rmax = Math.max(Rmax, R[c]); }
  const compact = aspect < 1.25;
  if (!compact) {
    const gap = 0.32;
    let total = gap * 3;
    for (let c = 0; c < 4; c++) total += 2 * Math.max(R[c], 0.3);
    let x = -total / 2;
    for (let c = 0; c < 4; c++) {
      const s = Math.max(R[c], 0.3);
      L.clu[c * 4] = x + s; L.clu[c * 4 + 1] = 0; L.clu[c * 4 + 2] = 0; L.clu[c * 4 + 3] = R[c];
      x += 2 * s + gap;
    }
  } else {
    const gx = Rmax + 0.2, gy = Rmax + 0.26;
    for (let c = 0; c < 4; c++) {
      L.clu[c * 4] = (c & 1) ? gx : -gx; L.clu[c * 4 + 1] = (c & 2) ? -gy : gy; L.clu[c * 4 + 2] = 0; L.clu[c * 4 + 3] = R[c];
    }
  }
  for (let c = 0; c < 4; c++) {
    const a = AXES[c], l = Math.hypot(a[0], a[1], a[2]);
    L.cluAxis[c * 4] = a[0] / l; L.cluAxis[c * 4 + 1] = a[1] / l; L.cluAxis[c * 4 + 2] = a[2] / l; L.cluAxis[c * 4 + 3] = a[3];
  }
  // columns: square towers, height proportional to the count
  const spacing = portrait ? 0.78 : 0.95, half = portrait ? 0.22 : 0.26, Hmax = portrait ? 2.5 : 2.3;
  const floorY = -Hmax / 2;
  L.floorY = floorY; L.colHmax = Hmax;
  for (let c = 0; c < 4; c++) {
    L.col[c * 4] = (c - 1.5) * spacing; L.col[c * 4 + 1] = 0;
    L.col[c * 4 + 2] = Hmax * co.counts[c] / nMax; L.col[c * 4 + 3] = half;
  }
  L.floor[0] = floorY; L.floor[1] = 1.5 * spacing + 1.8; L.floor[2] = 2.6; L.floor[3] = 0;
  // camera poses
  const FIT = portrait ? FIT_P : FIT_L;
  for (let f = 0; f < NF; f++) {
    const b = BASE_POSE[f], o = f * POSE;
    for (let k = 0; k < POSE; k++) L.pose[o + k] = b[k];
    L.pose[o + 6] = b[6] * D2R;
    for (let k = 0; k < VIS; k++) L.vis[f * VIS + k] = BASE_VIS[f][k];
  }
  const P = L.pose;
  if (portrait) { P[6] = 74 * D2R; P[5] = 7.8; P[8] = 0.02; P[9] = 0.1; }
  const box = new Float32Array(6);
  const setBox = (x0, y0, z0, x1, y1, z1) => { box[0] = x0; box[1] = y0; box[2] = z0; box[3] = x1; box[4] = y1; box[5] = z1; };
  setBox(-1, -1, -1, 1, 1, 1);
  P[1 * POSE + 5] = fitDist(P, 1 * POSE, box, aspect, FIT[1][0], FIT[1][1]);
  let cx0 = Infinity, cx1 = -Infinity, cy0 = Infinity, cy1 = -Infinity;
  for (let c = 0; c < 4; c++) {
    const s = Math.max(L.clu[c * 4 + 3], 0.2);
    cx0 = Math.min(cx0, L.clu[c * 4] - s); cx1 = Math.max(cx1, L.clu[c * 4] + s);
    cy0 = Math.min(cy0, L.clu[c * 4 + 1] - s); cy1 = Math.max(cy1, L.clu[c * 4 + 1] + s);
  }
  P[2 * POSE + 1] = (cy0 + cy1) / 2;
  setBox(cx0, cy0, -Rmax, cx1, cy1, Rmax);
  P[2 * POSE + 5] = fitDist(P, 2 * POSE, box, aspect, FIT[2][0], FIT[2][1]);
  P[3 * POSE + 1] = floorY + Hmax * 0.46;
  setBox(-1.5 * spacing - half, floorY, -half, 1.5 * spacing + half, floorY + Hmax, half);
  P[3 * POSE + 5] = fitDist(P, 3 * POSE, box, aspect, FIT[3][0], FIT[3][1]);
  setBox(-2.85, -0.25, -2.85, 2.85, 0.25, 2.85);
  P[4 * POSE + 5] = fitDist(P, 4 * POSE, box, aspect, FIT[4][0], FIT[4][1]);
  return L;
}

// ------------------------------------------------------------------ JS mirror of the decode

// Static decode (plus the slow nebula spin) of one encoded vec4. out: x y z size bright.
export function decodeJS(fi, e, o, cls, L, t, m, out) {
  const x = e[o], y = e[o + 1], z = e[o + 2], w = e[o + 3];
  if (fi === 0) {
    const r = Math.hypot(x, z);
    const ang = m * (t * 0.014 + 0.22 * Math.sin(t * 0.031 + r * 0.45));
    const c = Math.cos(ang), s = Math.sin(ang);
    out[0] = c * x - s * z; out[1] = y; out[2] = s * x + c * z;
    out[3] = (0.55 + 0.45 * w) * L.formSize[0]; out[4] = w * L.formBright[0];
  } else if (fi === 1) {
    const h = L.scatHalf;
    out[0] = (x * 2 - 1) * h; out[1] = (y * 2 - 1) * h; out[2] = (1 - z * 2) * h;
    out[3] = w * L.formSize[1]; out[4] = L.formBright[1];
  } else if (fi === 2) {
    const b = cls * 4, R = L.clu[b + 3];
    out[0] = L.clu[b] + x * R; out[1] = L.clu[b + 1] + y * R; out[2] = L.clu[b + 2] + z * R;
    out[3] = L.formSize[2]; out[4] = (0.85 + 0.3 * w) * L.formBright[2];
  } else if (fi === 3) {
    const b = cls * 4, a = L.col[b + 3];
    out[0] = L.col[b] + x * a; out[1] = L.floorY + y * L.col[b + 2]; out[2] = L.col[b + 1] + z * a;
    out[3] = L.formSize[3]; out[4] = (w > 1.5 ? 1.5 : w > 0.5 ? 1.25 : 1) * L.formBright[3];
  } else {
    const th = y + (x > 0.05 ? m * t * 0.2 / (x * Math.sqrt(x)) : 0);
    out[0] = x * Math.cos(th); out[1] = z; out[2] = x * Math.sin(th);
    out[3] = (0.8 + 0.2 * w) * L.formSize[4]; out[4] = w * L.formBright[4];
  }
  return out;
}

// ------------------------------------------------------------------ line geometry (vec4: xyz + kind)
// w < 10: scatter set (unit cube, w = brightness); w >= 10: floor grid (unit square, w - 10 = brightness)

export function buildLines(co) {
  const v = [];
  const seg = (a, b, w) => { v.push(a[0], a[1], a[2], w, b[0], b[1], b[2], w); };
  const E = [[-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (const [a, b] of edges) seg(E[a], E[b], 0.16);
  seg([-1, -1, 1], [1, -1, 1], 0.7);   // x axis: attendance (front bottom edge)
  seg([-1, -1, 1], [-1, 1, 1], 0.7);   // y axis: previous marks (front left edge)
  seg([1, -1, 1], [1, -1, -1], 0.7);   // z axis: study hours, increasing away from the viewer
  const div = (r) => clamp(Math.round((r[1] - r[0]) / 10), 2, 10);
  const nx = div(co.attRange), ny = div(co.prevRange), nz = div(co.shRange);
  for (let i = 1; i < nx; i++) {
    const x = -1 + 2 * i / nx;
    seg([x, -1, -1], [x, -1, 1], 0.07); seg([x, -1, -1], [x, 1, -1], 0.06);
    seg([x, -1, 1], [x, -0.94, 1], 0.6);
  }
  for (let i = 1; i < ny; i++) {
    const y = -1 + 2 * i / ny;
    seg([-1, y, -1], [1, y, -1], 0.06); seg([-1, y, -1], [-1, y, 1], 0.06);
    seg([-1, y, 1], [-0.94, y, 1], 0.6);
  }
  for (let i = 1; i < nz; i++) {
    const z = -1 + 2 * i / nz;
    seg([-1, -1, z], [1, -1, z], 0.07); seg([-1, -1, z], [-1, 1, z], 0.06);
    seg([1, -1, z], [0.94, -1, z], 0.6);
  }
  const G = 18, S = 24; // floor grid, subdivided so the radial fade interpolates correctly
  for (let i = 0; i <= G; i++) {
    const g = -1 + 2 * i / G;
    for (let s = 0; s < S; s++) {
      const a = -1 + 2 * s / S, b = -1 + 2 * (s + 1) / S;
      seg([a, 0, g], [b, 0, g], 10.1); seg([g, 0, a], [g, 0, b], 10.1);
    }
  }
  return new Float32Array(v);
}
