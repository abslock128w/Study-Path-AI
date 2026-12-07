// cohort-math.js
// Small, allocation-free helpers shared by the cohort field modules.

export const TAU = Math.PI * 2;
export const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

export function smootherstep01(t) {
  t = clamp(t, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function easeInOutCubic(t) {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// Stable integer hash -> [0, 1). Same index + seed always gives the same value.
export function hash01(i, seed) {
  let x = (Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul((seed | 0) + 0x165667b1, 0x9e3779b1)) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x85ebca77) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae3d) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

// Box-Muller: two uniforms -> one standard normal sample.
export function gauss(u1, u2) {
  return Math.sqrt(-2 * Math.log(Math.max(u1, 1e-7))) * Math.cos(TAU * u2);
}

// Exact critically damped spring step (stable for any dt). s = {x, v}.
export function springStep(s, target, omega, dt) {
  const x0 = s.x - target;
  const e = Math.exp(-omega * dt);
  const tmp = (s.v + omega * x0) * dt;
  s.v = (s.v - omega * tmp) * e;
  s.x = target + (x0 + tmp) * e;
}

export function damp(cur, target, rate, dt) {
  return target + (cur - target) * Math.exp(-rate * dt);
}

export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

// ---------------------------------------------------------------- mat4 (column-major, GL)

export function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
  out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
  return out;
}

// Camera basis from a target-relative pose. Writes eye (3), right (3), up (3), fwd (3) into b[0..11].
export function poseBasis(b, tx, ty, tz, az, el, dist, roll) {
  const ce = Math.cos(el);
  const dx = ce * Math.sin(az), dy = Math.sin(el), dz = ce * Math.cos(az);
  b[0] = tx + dx * dist; b[1] = ty + dy * dist; b[2] = tz + dz * dist;
  const fx = -dx, fy = -dy, fz = -dz;
  // right = normalize(cross(fwd, worldUp))
  let rx = -fz, ry = 0, rz = fx;
  let rl = Math.hypot(rx, rz);
  if (rl < 1e-6) { rx = 1; rz = 0; rl = 1; }
  rx /= rl; rz /= rl;
  // up = cross(right, fwd)
  let ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
  if (roll !== 0) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const nrx = rx * c + ux * s, nry = ry * c + uy * s, nrz = rz * c + uz * s;
    const nux = -rx * s + ux * c, nuy = -ry * s + uy * c, nuz = -rz * s + uz * c;
    rx = nrx; ry = nry; rz = nrz; ux = nux; uy = nuy; uz = nuz;
  }
  b[3] = rx; b[4] = ry; b[5] = rz;
  b[6] = ux; b[7] = uy; b[8] = uz;
  b[9] = fx; b[10] = fy; b[11] = fz;
  return b;
}

export function viewFromBasis(out, b) {
  const ex = b[0], ey = b[1], ez = b[2];
  out[0] = b[3]; out[4] = b[4]; out[8] = b[5];
  out[1] = b[6]; out[5] = b[7]; out[9] = b[8];
  out[2] = -b[9]; out[6] = -b[10]; out[10] = -b[11];
  out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
  out[12] = -(b[3] * ex + b[4] * ey + b[5] * ez);
  out[13] = -(b[6] * ex + b[7] * ey + b[8] * ez);
  out[14] = b[9] * ex + b[10] * ey + b[11] * ez;
  return out;
}

export function mul4(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

// Project a world point; writes clip x, y, w into out[0..2]. Returns w.
export function projectClip(m, x, y, z, out) {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[3] * x + m[7] * y + m[11] * z + m[15];
  return out[2];
}

export function parseColor(str, fallback) {
  const out = [fallback[0], fallback[1], fallback[2]];
  if (typeof str !== 'string') return out;
  let s = str.trim();
  if (s[0] === '#') s = s.slice(1);
  if (s.length === 3 || s.length === 4) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  if (s.length !== 6 && s.length !== 8) return out;
  const v = parseInt(s.slice(0, 6), 16);
  if (!Number.isFinite(v)) return out;
  out[0] = ((v >> 16) & 255) / 255;
  out[1] = ((v >> 8) & 255) / 255;
  out[2] = (v & 255) / 255;
  return out;
}
