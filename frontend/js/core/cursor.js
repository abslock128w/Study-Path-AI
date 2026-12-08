// Trailing cursor ring and magnetic buttons. Desktop pointers only.

import { gsap, finePointer, reducedMotion, $, $$ } from './env.js';
import { springStep } from '../gl/cohort-math.js';

const RING_OMEGA = 20;   // spring stiffness of the ring, 1/s (it trails a moving pointer by about 0.1 s)

export function initCursor() {
  if (!finePointer || reducedMotion) return;
  const cursor = $('#cursor');
  const label = $('.cursor__label', cursor);
  document.documentElement.classList.add('has-cursor');

  // The ring follows on a spring that is stepped once a frame. A tween restarted by every
  // pointer event would change speed each time one arrives, and events arrive unevenly.
  const ringX = gsap.quickSetter('.cursor__ring', 'x', 'px');
  const ringY = gsap.quickSetter('.cursor__ring', 'y', 'px');
  // The dot is the pointer itself: it moves with no easing at all.
  const dotX = gsap.quickSetter('.cursor__dot', 'x', 'px');
  const dotY = gsap.quickSetter('.cursor__dot', 'y', 'px');
  const x = { x: 0, v: 0 }, y = { x: 0, v: 0 };
  let targetX = 0, targetY = 0, placed = false, ticking = false;

  function tick(_time, deltaMs) {
    const dt = Math.min(deltaMs / 1000, 0.05);
    springStep(x, targetX, RING_OMEGA, dt);
    springStep(y, targetY, RING_OMEGA, dt);
    const settled = Math.abs(x.x - targetX) + Math.abs(y.x - targetY) < 0.05 && Math.abs(x.v) + Math.abs(y.v) < 1;
    if (settled) { x.x = targetX; y.x = targetY; x.v = y.v = 0; gsap.ticker.remove(tick); ticking = false; }
    ringX(x.x);
    ringY(y.x);
  }

  window.addEventListener(
    'pointermove',
    (event) => {
      cursor.classList.add('is-live');
      targetX = event.clientX;
      targetY = event.clientY;
      if (!placed) { x.x = targetX; y.x = targetY; placed = true; ringX(targetX); ringY(targetY); }
      if (!ticking) { ticking = true; gsap.ticker.add(tick); }
      dotX(targetX);
      dotY(targetY);
    },
    { passive: true },
  );
  window.addEventListener('pointerdown', () => cursor.classList.add('is-down'));
  window.addEventListener('pointerup', () => cursor.classList.remove('is-down'));

  // Event delegation, so elements rendered later (result cards) work too.
  document.addEventListener('pointerover', (event) => {
    const target = event.target.closest('a, button, input, label, [data-cursor], .cell');
    cursor.classList.toggle('is-hover', Boolean(target));
    const tagged = event.target.closest('[data-cursor]');
    cursor.classList.toggle('is-label', Boolean(tagged));
    if (tagged) label.textContent = tagged.dataset.cursor;
  });
}

export function initMagnetic() {
  if (!finePointer || reducedMotion) return;
  for (const node of $$('[data-magnetic]')) {
    const moveX = gsap.quickTo(node, 'x', { duration: 0.5, ease: 'power3' });
    const moveY = gsap.quickTo(node, 'y', { duration: 0.5, ease: 'power3' });
    node.addEventListener('pointermove', (event) => {
      const box = node.getBoundingClientRect();
      moveX((event.clientX - (box.left + box.width / 2)) * 0.28);
      moveY((event.clientY - (box.top + box.height / 2)) * 0.36);
    });
    node.addEventListener('pointerleave', () => {
      gsap.to(node, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)', overwrite: true });
    });
  }
}
