// Signal orb: small allocation-free math helpers.
// Every function writes into a caller-owned typed array, so the render loop
// never creates garbage. Matrices are column-major (WebGL convention).

export const TAU = Math.PI * 2;

export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function mix(a, b, t) {
  return a + (b - a) * t;
}

// ---------------------------------------------------------------- mat4

export function perspective(out, fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
  out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
  return out;
}

// out = proj * translate(0, 0, -dist)  (camera on +Z looking at the origin)
export function viewProjFromCamera(out, proj, dist) {
  for (let i = 0; i < 12; i++) out[i] = proj[i];
  out[12] = proj[12] - proj[8] * dist;
  out[13] = proj[13] - proj[9] * dist;
  out[14] = proj[14] - proj[10] * dist;
  out[15] = proj[15] - proj[11] * dist;
  return out;
}

// ---------------------------------------------------------------- mat3

export function mat3Identity(out, o = 0) {
  out[o] = 1; out[o + 1] = 0; out[o + 2] = 0;
  out[o + 3] = 0; out[o + 4] = 1; out[o + 5] = 0;
  out[o + 6] = 0; out[o + 7] = 0; out[o + 8] = 1;
  return out;
}

export function mat3RotX(out, a, o = 0) {
  const c = Math.cos(a), s = Math.sin(a);
  out[o] = 1; out[o + 1] = 0; out[o + 2] = 0;
  out[o + 3] = 0; out[o + 4] = c; out[o + 5] = s;
  out[o + 6] = 0; out[o + 7] = -s; out[o + 8] = c;
  return out;
}

export function mat3RotY(out, a, o = 0) {
  const c = Math.cos(a), s = Math.sin(a);
  out[o] = c; out[o + 1] = 0; out[o + 2] = -s;
  out[o + 3] = 0; out[o + 4] = 1; out[o + 5] = 0;
  out[o + 6] = s; out[o + 7] = 0; out[o + 8] = c;
  return out;
}

export function mat3RotZ(out, a, o = 0) {
  const c = Math.cos(a), s = Math.sin(a);
  out[o] = c; out[o + 1] = s; out[o + 2] = 0;
  out[o + 3] = -s; out[o + 4] = c; out[o + 5] = 0;
  out[o + 6] = 0; out[o + 7] = 0; out[o + 8] = 1;
  return out;
}

// out = a * b. `out` may alias neither input (use a scratch matrix).
export function mat3Mul(out, a, b, oo = 0, ao = 0, bo = 0) {
  for (let c = 0; c < 3; c++) {
    const b0 = b[bo + c * 3], b1 = b[bo + c * 3 + 1], b2 = b[bo + c * 3 + 2];
    out[oo + c * 3] = a[ao] * b0 + a[ao + 3] * b1 + a[ao + 6] * b2;
    out[oo + c * 3 + 1] = a[ao + 1] * b0 + a[ao + 4] * b1 + a[ao + 7] * b2;
    out[oo + c * 3 + 2] = a[ao + 2] * b0 + a[ao + 5] * b1 + a[ao + 8] * b2;
  }
  return out;
}

export function mat3Copy(out, a, oo = 0, ao = 0) {
  for (let i = 0; i < 9; i++) out[oo + i] = a[ao + i];
  return out;
}

export function mat3FromQuat(out, q, o = 0) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, yx = y * x2, yy = y * y2, zx = z * x2, zy = z * y2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  out[o] = 1 - yy - zz; out[o + 1] = yx + wz; out[o + 2] = zx - wy;
  out[o + 3] = yx - wz; out[o + 4] = 1 - xx - zz; out[o + 5] = zy + wx;
  out[o + 6] = zx + wy; out[o + 7] = zy - wx; out[o + 8] = 1 - xx - yy;
  return out;
}

// v_out = transpose(m) * v  (inverse rotation), written into out[0..2]
export function mat3TransposeMulVec(out, m, x, y, z) {
  out[0] = m[0] * x + m[1] * y + m[2] * z;
  out[1] = m[3] * x + m[4] * y + m[5] * z;
  out[2] = m[6] * x + m[7] * y + m[8] * z;
  return out;
}

// ---------------------------------------------------------------- quaternions

// q = rotation(axis, angle) * q   (axis must be unit length)
export function quatPreRotate(q, ax, ay, az, angle) {
  if (angle === 0) return q;
  const h = angle * 0.5;
  const s = Math.sin(h);
  const rx = ax * s, ry = ay * s, rz = az * s, rw = Math.cos(h);
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  q[0] = rw * qx + rx * qw + ry * qz - rz * qy;
  q[1] = rw * qy - rx * qz + ry * qw + rz * qx;
  q[2] = rw * qz + rx * qy - ry * qx + rz * qw;
  q[3] = rw * qw - rx * qx - ry * qy - rz * qz;
  const n = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  q[0] *= n; q[1] *= n; q[2] *= n; q[3] *= n;
  return q;
}

// ---------------------------------------------------------------- colour

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// '#rrggbb' | '#rgb' -> linear-light [r, g, b]; returns null when unparsable.
export function hexToLinear(hex) {
  if (typeof hex !== 'string') return null;
  const m = HEX.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

// ---------------------------------------------------------------- springs

// A bank of damped springs integrated together (semi-implicit Euler with
// fixed sub-steps, so it is stable for any frame time). omega is the natural
// frequency (rad/s); zeta = 1 is critically damped (no overshoot).
export class SpringBank {
  constructor(count) {
    this.n = count;
    this.x = new Float64Array(count);
    this.v = new Float64Array(count);
    this.target = new Float64Array(count);
    this.omega = new Float64Array(count).fill(5);
    this.zeta = new Float64Array(count).fill(1);
  }

  config(i, omega, zeta = 1) {
    this.omega[i] = omega;
    this.zeta[i] = zeta;
  }

  set(i, value) {
    this.x[i] = value;
    this.target[i] = value;
    this.v[i] = 0;
  }

  step(dt) {
    if (dt <= 0) return;
    const steps = Math.max(1, Math.ceil(dt * 240));
    const h = dt / steps;
    const { x, v, target, omega, zeta, n } = this;
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < n; i++) {
        const w = omega[i];
        const a = w * w * (target[i] - x[i]) - 2 * zeta[i] * w * v[i];
        v[i] += a * h;
        x[i] += v[i] * h;
      }
    }
  }
}
