// Signal orb: Canvas 2D fallback for browsers without WebGL2.
// A static radial-gradient orb with the four probability arcs. It honours
// the same API; it only animates briefly after a change and while thinking.

const TAU = Math.PI * 2;
const RINGS = [
  { r: 1.45, tilt: 0.34, rot: 0.21 },
  { r: 1.57, tilt: 0.42, rot: -0.66 },
  { r: 1.69, tilt: 0.38, rot: 1.01 },
  { r: 1.81, tilt: 0.3, rot: -1.36 },
];

function hexToRgb(hex, fallback) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return fallback;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Pure painter. `look`: { color, ringColors[4], probs[4], dominant, confidence,
// state, override, spin, glow }.
export function paintOrb2D(ctx, w, h, look) {
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) * 0.18;
  const col = look.color;
  const conf = look.confidence;
  const idle = look.state === 'idle';

  // ambient glow
  const glow = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 2.7);
  glow.addColorStop(0, rgba(col, 0.32 * look.glow));
  glow.addColorStop(0.45, rgba(col, 0.09 * look.glow));
  glow.addColorStop(1, rgba(col, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const ringPass = (front) => {
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const g = RINGS[i];
      const rx = R * g.r;
      const ry = rx * g.tilt;
      const c = look.ringColors[i];
      const p = look.probs[i];
      const dom = i === look.dominant ? 1 : 0;
      const start = look.spin * (0.6 + i * 0.17) + i * 1.3;
      const cosr = Math.cos(g.rot);
      const sinr = Math.sin(g.rot);
      const seg = 120;
      const point = (a) => {
        const x = Math.cos(a) * rx;
        const y = Math.sin(a) * ry;
        return [cx + x * cosr - y * sinr, cy + x * sinr + y * cosr];
      };
      // faint full track, then the probability arc
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        let pen = false;
        for (let k = 0; k <= seg; k++) {
          const a = (k / seg) * TAU;
          const inFront = Math.sin(a) > 0;
          const rel = (((a - start) % TAU) + TAU) % TAU;
          const inArc = pass === 0 || rel <= p * TAU;
          if (inFront === front && inArc) {
            const [x, y] = point(a);
            if (pen) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
            pen = true;
          } else pen = false;
        }
        if (pass === 0) {
          ctx.strokeStyle = rgba(c, idle ? 0.1 : 0.16);
          ctx.lineWidth = 1;
        } else {
          ctx.strokeStyle = rgba(c, (idle ? 0.35 : 0.95) * (look.override ? 0.45 : 1));
          ctx.lineWidth = (1.4 + dom * 1.8) * (w / 480 + 0.5);
        }
        ctx.stroke();
      }
    }
  };

  ringPass(false);

  // orb body
  ctx.save();
  ctx.globalAlpha = idle ? 0.8 : 0.72 + 0.28 * conf;
  const body = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.05, cx, cy, R);
  body.addColorStop(0, rgba(mixRgb(col, [255, 255, 255], 0.55), 1));
  body.addColorStop(0.38, rgba(col, 1));
  body.addColorStop(0.82, rgba(mixRgb(col, [8, 9, 12], 0.72), 1));
  body.addColorStop(1, rgba(mixRgb(col, [8, 9, 12], 0.55), 1));
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = rgba(mixRgb(col, [255, 255, 255], 0.3), 0.55);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R - 0.75, 0, TAU);
  ctx.stroke();
  const spec = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.45, 0, cx - R * 0.38, cy - R * 0.45, R * 0.42);
  spec.addColorStop(0, 'rgba(255,255,255,0.55)');
  spec.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = spec;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.fill();

  if (look.state === 'thinking') {
    ctx.strokeStyle = 'rgba(235,240,250,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.18, look.spin * 3, look.spin * 3 + 1.1);
    ctx.stroke();
  }

  ringPass(true);

  if (look.override) {
    // hard clamp ring with four brackets: visibly "ruled"
    const rx = R * 1.24;
    const ry = R * 0.36;
    ctx.strokeStyle = 'rgba(214,220,230,0.95)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = 'rgba(232,236,242,1)';
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + Math.PI / 4;
      const x = cx + Math.cos(a) * rx;
      const y = cy + Math.sin(a) * ry;
      ctx.fillRect(x - 6, y - 4, 12, 8);
    }
  }
}

export function createFallbackOrb(canvas, opts, ctx) {
  const colors = opts.colors;
  const classColors = ['low', 'average', 'good', 'excellent'].map((k) => hexToRgb(colors[k], [200, 200, 200]));
  const idleColor = hexToRgb(colors.idle, [135, 146, 168]);
  let state = 'idle';
  let override = false;
  let dominant = -1;
  let confidence = 0;
  const probs = [0.25, 0.25, 0.25, 0.25];
  const shown = { color: idleColor.slice(), probs: probs.slice() };
  let raf = 0;
  let lastDraw = 0;
  let animateUntil = 0;
  let destroyed = false;
  let running = true;
  let t0 = performance.now();
  let frames = 0;
  let fpsT = t0;
  let fps = 0;
  const info = { fps: 0, time: 0, frameMs: 0, quality: 0, mode: 'canvas2d' };
  const look = { color: shown.color, ringColors: classColors, probs: shown.probs, dominant: -1, confidence: 0, state, override, spin: 0, glow: 1 };

  function targetColor() {
    if (state === 'thinking') return mixRgb(idleColor, [220, 226, 236], 0.35);
    if (state === 'result' && dominant >= 0) return classColors[dominant];
    return idleColor;
  }

  // Returns the largest remaining easing distance, so the loop can keep
  // running until the look has actually converged (time-based easing).
  function draw(now) {
    const w = canvas.width;
    const h = canvas.height;
    const dt = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 1 / 60;
    lastDraw = now;
    const k = 1 - Math.exp(-dt * (opts.reducedMotion ? 18 : 7));
    const tc = targetColor();
    let remaining = 0;
    for (let i = 0; i < 3; i++) {
      shown.color[i] += (tc[i] - shown.color[i]) * k;
      remaining = Math.max(remaining, Math.abs(tc[i] - shown.color[i]) / 255);
    }
    for (let i = 0; i < 4; i++) {
      const tp = state === 'thinking' ? 0.25 : probs[i];
      shown.probs[i] += (tp - shown.probs[i]) * k;
      remaining = Math.max(remaining, Math.abs(tp - shown.probs[i]));
    }
    look.dominant = state === 'result' ? dominant : -1;
    look.confidence = state === 'result' ? confidence : 0.5;
    look.state = state;
    look.override = override;
    look.spin = opts.reducedMotion ? 0 : (now - t0) * 0.001 * (state === 'thinking' ? 2.2 : 0.25);
    look.glow = state === 'idle' ? 0.5 : 1;
    paintOrb2D(ctx, w, h, look);
    return remaining;
  }

  function loop(now) {
    raf = 0;
    if (destroyed || !running) return;
    const remaining = draw(now);
    frames++;
    if (now - fpsT > 500) {
      fps = (frames * 1000) / (now - fpsT);
      frames = 0;
      fpsT = now;
    }
    if (api.onFrame) {
      info.fps = fps;
      info.time = (now - t0) / 1000;
      api.onFrame(info);
    }
    if (state === 'thinking' || now < animateUntil || remaining > 0.002) raf = requestAnimationFrame(loop);
    else lastDraw = 0;
  }

  function kick(ms = 400) {
    animateUntil = performance.now() + ms;
    if (!raf && running && !destroyed && onScreen) raf = requestAnimationFrame(loop);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, opts.maxDpr);
    const w = Math.max(1, Math.round((canvas.clientWidth || canvas.width) * dpr));
    const h = Math.max(1, Math.round((canvas.clientHeight || canvas.height) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    kick(50);
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  if (ro) ro.observe(canvas);
  // pause while scrolled off-screen (rAF already stops in hidden tabs)
  let onScreen = true;
  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) kick(50);
      else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    })
    : null;
  if (io) io.observe(canvas);
  resize();

  const api = {
    get mode() {
      return 'canvas2d';
    },
    get state() {
      return state;
    },
    get quality() {
      return 0;
    },
    onFrame: null,
    setState(next) {
      if (next !== 'idle' && next !== 'thinking' && next !== 'result') return;
      state = next;
      kick();
    },
    setPrediction(pred) {
      if (!pred) return;
      const n = Array.isArray(pred.probabilities) || ArrayBuffer.isView(pred.probabilities) ? pred.probabilities : [];
      let sum = 0;
      for (let i = 0; i < 4; i++) {
        probs[i] = Math.max(0, Number(n[i]) || 0);
        sum += probs[i];
      }
      dominant = Math.max(0, Math.min(3, Math.round(Number(pred.classIndex) || 0)));
      confidence = Math.max(0, Math.min(1, Number(pred.confidence)));
      if (!Number.isFinite(confidence)) confidence = probs[dominant] || 0.5;
      if (sum > 0) for (let i = 0; i < 4; i++) probs[i] /= sum;
      else for (let i = 0; i < 4; i++) probs[i] = i === dominant ? confidence : (1 - confidence) / 3;
      state = 'result';
      kick();
    },
    setOverride(on) {
      override = Boolean(on);
      kick();
    },
    setPointer() {},
    resize,
    start() {
      running = true;
      kick();
    },
    stop() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      api.onFrame = null;
    },
  };
  return api;
}
