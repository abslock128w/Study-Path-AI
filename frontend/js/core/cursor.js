// Trailing cursor ring and magnetic buttons. Desktop pointers only.

import { gsap, finePointer, reducedMotion, $, $$ } from './env.js';

export function initCursor() {
  if (!finePointer || reducedMotion) return;
  const cursor = $('#cursor');
  const label = $('.cursor__label', cursor);
  document.documentElement.classList.add('has-cursor');

  const ringX = gsap.quickTo('.cursor__ring', 'x', { duration: 0.3, ease: 'power3' });
  const ringY = gsap.quickTo('.cursor__ring', 'y', { duration: 0.3, ease: 'power3' });
  // The dot is the pointer itself: it moves with no easing at all.
  const dotX = gsap.quickSetter('.cursor__dot', 'x', 'px');
  const dotY = gsap.quickSetter('.cursor__dot', 'y', 'px');

  window.addEventListener(
    'pointermove',
    (event) => {
      cursor.classList.add('is-live');
      ringX(event.clientX);
      ringY(event.clientY);
      dotX(event.clientX);
      dotY(event.clientY);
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
