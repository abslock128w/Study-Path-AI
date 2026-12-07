// The celebrations of the journey: a particle burst drawn on a small 2D canvas that exists only
// while it plays, and a shock ring. Both are finite (a second or two) and remove themselves.
// Nothing here runs when the visitor prefers reduced motion.

import { gsap, el, token } from '../core/env.js';
import { motionOK } from '../app/ui.js';

const TAU = Math.PI * 2;

function palette(kind) {
  const accent = token('--accent') || '#c8ff4d';
  const good = token('--good') || '#35e0d0';
  const text = token('--text') || '#eef0f4';
  const average = token('--average') || '#ffb238';
  if (kind === 'finale') return [accent, accent, good, good, text, average];
  return [accent, accent, accent, good, text];
}

/**
 * burst(parent, x, y, { count, power, size, kind })
 * Draws sparks flying out from (x, y) in parent's coordinates. Resolves when it is over.
 */
export function burst(parent, x, y, { count = 70, power = 1, size = 560, kind = 'step', duration = 1.7 } = {}) {
  if (!motionOK || !parent) return Promise.resolve();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = el('canvas', { class: 'burst', 'aria-hidden': 'true' });
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  canvas.style.transform = `translate(${x - size / 2}px, ${y - size / 2}px)`;
  parent.append(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return Promise.resolve();
  }
  ctx.scale(dpr, dpr);
  const colors = palette(kind);
  const c = size / 2;
  const parts = Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * TAU + Math.random() * 0.6;
    const speed = (140 + Math.random() * 380) * power;
    return {
      x: c,
      y: c,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 60 * power,
      life: 0.7 + Math.random() * (duration - 0.7),
      age: 0,
      r: 1.2 + Math.random() * 2.4,
      color: colors[i % colors.length],
      streak: Math.random() < 0.55,
    };
  });

  return new Promise((resolve) => {
    let last = 0;
    let elapsed = 0;
    const tick = (time) => {
      const dt = last ? Math.min(0.05, time - last) : 0.016;
      last = time;
      elapsed += dt;
      ctx.clearRect(0, 0, size, size);
      let alive = 0;
      for (const p of parts) {
        p.age += dt;
        if (p.age >= p.life) continue;
        alive += 1;
        const drag = Math.pow(0.12, dt); // strong air resistance: a fast pop, then a drift
        p.vx *= drag;
        p.vy = p.vy * drag + 220 * dt; // a little gravity
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const k = 1 - p.age / p.life;
        ctx.globalAlpha = Math.min(1, k * 1.6);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = p.color;
        if (p.streak) {
          ctx.lineWidth = p.r * 0.9;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (0.6 + 0.4 * k), 0, TAU);
          ctx.fill();
        }
      }
      if (!alive || elapsed > duration + 0.4) {
        gsap.ticker.remove(tick);
        canvas.remove();
        resolve();
      }
    };
    gsap.ticker.add(tick);
  });
}

/** A ring that grows and fades from (x, y). */
export function shockwave(parent, x, y, { size = 80, scale = 3.4, duration = 1, tone = 'accent' } = {}) {
  if (!motionOK || !parent) return Promise.resolve();
  const ring = el('span', { class: 'shock', 'aria-hidden': 'true', data: { tone } });
  ring.style.width = `${size}px`;
  ring.style.height = `${size}px`;
  ring.style.left = `${x - size / 2}px`;
  ring.style.top = `${y - size / 2}px`;
  parent.append(ring);
  return gsap.fromTo(ring, { scale: 0.5, opacity: 0.95 }, { scale, opacity: 0, duration, ease: 'expo.out' })
    .then(() => ring.remove());
}
