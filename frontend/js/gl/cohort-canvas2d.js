// cohort-canvas2d.js
// Static Canvas2D fallback: same formations, same camera, same anchors; redrawn only when
// the field state changes (no idle animation, no DOF/bloom/streaks).
import { decodeJS } from './cohort-layout.js';
import { clamp, smootherstep01, projectClip } from './cohort-math.js';

export function createCanvas2DRenderer(canvas, model) {
  let ctx = null;
  try { ctx = canvas.getContext('2d', { alpha: true }); } catch (e) { ctx = null; }
  if (!ctx) return null;

  const sprites = new Map();
  const A = new Float32Array(5), B = new Float32Array(5), C = new Float32Array(5);
  const clip = new Float32Array(3);

  function sprite(r, g, b) {
    const key = (Math.round(r * 31) << 10) | (Math.round(g * 31) << 5) | Math.round(b * 31);
    let s = sprites.get(key);
    if (s) return s;
    s = document.createElement('canvas');
    s.width = s.height = 32;
    const c = s.getContext('2d');
    const grd = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    const rgb = (a) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
    grd.addColorStop(0, rgb(1));
    grd.addColorStop(0.18, rgb(0.85));
    grd.addColorStop(0.45, rgb(0.22));
    grd.addColorStop(1, rgb(0));
    c.fillStyle = grd;
    c.fillRect(0, 0, 32, 32);
    sprites.set(key, s);
    return s;
  }

  function toScreen(cam, sx, sy, x, y, z, F) {
    const w = projectClip(cam.vp, x, y, z, clip);
    if (w < F.near) return 0;
    clip[0] = ((clip[0] / w + sx) * 0.5 + 0.5) * F.bufW;
    clip[1] = (0.5 - (clip[1] / w + sy) * 0.5) * F.bufH;
    return w;
  }

  function drawLines(F, cam, sx, sy, w0, w1) {
    const v = model.lines, L = F.L;
    ctx.lineWidth = Math.max(1, F.bufH / 900);
    const cr = Math.round(F.lineColor[0] * 255), cg = Math.round(F.lineColor[1] * 255), cb = Math.round(F.lineColor[2] * 255);
    ctx.strokeStyle = `rgb(${cr},${cg},${cb})`;
    for (let i = 0; i < v.length; i += 8) {
      const floor = v[i + 3] >= 10;
      const a = (floor ? (v[i + 3] - 10) * w1 * 1.5 : v[i + 3] * w0) * F.intensity;
      if (a < 0.004) continue;
      let x0, y0, z0, x1, y1, z1;
      if (floor) {
        x0 = v[i] * L.floor[1]; y0 = L.floor[0]; z0 = v[i + 2] * L.floor[2];
        x1 = v[i + 4] * L.floor[1]; y1 = L.floor[0]; z1 = v[i + 6] * L.floor[2];
      } else {
        x0 = v[i] * L.scatHalf; y0 = v[i + 1] * L.scatHalf; z0 = v[i + 2] * L.scatHalf;
        x1 = v[i + 4] * L.scatHalf; y1 = v[i + 5] * L.scatHalf; z1 = v[i + 6] * L.scatHalf;
      }
      const fade = floor ? 1 - clamp((Math.hypot(v[i], v[i + 2]) - 0.3) / 0.7, 0, 1) : 1;
      if (fade <= 0) continue;
      if (!toScreen(cam, sx, sy, x0, y0, z0, F)) continue;
      const ax = clip[0], ay = clip[1];
      if (!toScreen(cam, sx, sy, x1, y1, z1, F)) continue;
      ctx.globalAlpha = clamp(a * fade, 0, 1);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(clip[0], clip[1]); ctx.stroke();
    }
  }

  function drawLayer(F, cam, sx, sy, layerIdx, layerAlpha) {
    const n = model.n, forms = model.forms, meta = model.meta, L = F.L;
    const cm = Math.round(F.colorMix * 16) / 16;
    const kMix = smootherstep01(F.mix), kJump = smootherstep01(F.jump);
    const minR = Math.max(0.9, F.minPx);
    for (let i = 0; i < n; i++) {
      const cls = meta[i * 4] | 0;
      let x, y, z, size, bright;
      if (layerIdx >= 0) {
        decodeJS(layerIdx, forms, (layerIdx * n + i) * 4, cls, L, F.time, 0, A);
        x = A[0]; y = A[1]; z = A[2]; size = A[3]; bright = A[4];
      } else {
        decodeJS(F.idxA, forms, (F.idxA * n + i) * 4, cls, L, F.time, F.motion, A);
        decodeJS(F.idxB, forms, (F.idxB * n + i) * 4, cls, L, F.time, F.motion, B);
        x = A[0] + (B[0] - A[0]) * kMix; y = A[1] + (B[1] - A[1]) * kMix; z = A[2] + (B[2] - A[2]) * kMix;
        size = A[3] + (B[3] - A[3]) * kMix; bright = A[4] + (B[4] - A[4]) * kMix;
        if (F.jump > 0) {
          decodeJS(F.idxC, forms, (F.idxC * n + i) * 4, cls, L, F.time, F.motion, C);
          x += (C[0] - x) * kJump; y += (C[1] - y) * kJump; z += (C[2] - z) * kJump;
          size += (C[3] - size) * kJump; bright += (C[4] - bright) * kJump;
        }
      }
      const depth = toScreen(cam, sx, sy, x, y, z, F);
      if (!depth) continue;
      const fog = 1 - clamp((depth - cam.fog[0]) / Math.max(1e-3, cam.fog[1] - cam.fog[0]), 0, 1);
      const r0 = cam.sizeScale * size / depth;
      const r = Math.max(minR, Math.min(r0 * 2.6, F.maxPx));
      const energy = Math.min(1, (r0 * 2.6 * r0 * 2.6) / (r * r));
      const a = bright * energy * fog * (0.06 + 0.94 * F.hi[cls]) * layerAlpha * F.intensity * 0.8;
      if (a < 0.01) continue;
      const cr = F.neutral[0] + (F.colors[cls * 3] - F.neutral[0]) * cm;
      const cg = F.neutral[1] + (F.colors[cls * 3 + 1] - F.neutral[1]) * cm;
      const cb = F.neutral[2] + (F.colors[cls * 3 + 2] - F.neutral[2]) * cm;
      ctx.globalAlpha = Math.min(1, a);
      ctx.drawImage(sprite(cr, cg, cb), clip[0] - r, clip[1] - r, r * 2, r * 2);
    }
  }

  function render(F) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (F.bufW < 1 || F.bufH < 1 || F.intensity <= 0.001) return true;
    ctx.globalCompositeOperation = 'lighter';
    if (F.mode === 0) {
      if (F.setW[0] > 0.002 || F.setW[1] > 0.002) drawLines(F, F.cam, F.shift[0], F.shift[1], F.setW[0], F.setW[1]);
      drawLayer(F, F.cam, F.shift[0], F.shift[1], -1, 1);
    } else {
      for (let s = 0; s < 2; s++) {
        if (F.setW[s] <= 0.002) continue;
        const cam = F.statCams[s === 0 ? 1 : 3];
        drawLines(F, cam, F.pageOff[0] + cam.shift[0], F.pageOff[1] + cam.shift[1], s === 0 ? F.setW[0] : 0, s === 1 ? F.setW[1] : 0);
      }
      for (let i = 0; i < F.layerCount; i++) {
        const cam = F.statCams[F.layerIdx[i]];
        drawLayer(F, cam, F.pageOff[0] + cam.shift[0], F.pageOff[1] + cam.shift[1], F.layerIdx[i], F.layerAlpha[i]);
      }
    }
    if (F.focusOn && F.focusAlpha > 0.003) {
      const cam = F.mode === 0 ? F.cam : F.statCams[F.focusCam];
      const sx = F.mode === 0 ? F.shift[0] : F.pageOff[0] + cam.shift[0];
      const sy = F.mode === 0 ? F.shift[1] : F.pageOff[1] + cam.shift[1];
      if (toScreen(cam, sx, sy, F.focusPos[0], F.focusPos[1], F.focusPos[2], F)) {
        const r = F.focusPx;
        ctx.globalAlpha = F.focusAlpha * F.intensity;
        ctx.drawImage(sprite(F.focusColor[0], F.focusColor[1], F.focusColor[2]), clip[0] - r * 0.35, clip[1] - r * 0.35, r * 0.7, r * 0.7);
        ctx.strokeStyle = `rgba(${Math.round(F.focusColor[0] * 255)},${Math.round(F.focusColor[1] * 255)},${Math.round(F.focusColor[2] * 255)},0.6)`;
        ctx.lineWidth = Math.max(1, r * 0.03);
        ctx.beginPath(); ctx.arc(clip[0], clip[1], r * 0.36, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    return true;
  }

  return { render, destroy() { sprites.clear(); ctx.clearRect(0, 0, canvas.width, canvas.height); }, get lost() { return false; } };
}
