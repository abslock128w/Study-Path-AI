// Pointer-driven 3D tilt with a moving glare, for panels and cards.

import { finePointer, reducedMotion, $$ } from './env.js';

const MAX_DEG = 7;

function attach(node) {
  if (node.dataset.tiltReady) return;
  node.dataset.tiltReady = '1';
  node.classList.add('tilt');

  node.addEventListener('pointermove', (event) => {
    const box = node.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    node.classList.add('is-tilting');
    node.style.setProperty('--ry', `${((x - 0.5) * 2 * MAX_DEG).toFixed(2)}deg`);
    node.style.setProperty('--rx', `${((0.5 - y) * 2 * MAX_DEG).toFixed(2)}deg`);
    node.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
    node.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
    node.style.setProperty('--glare', '1');
  });

  node.addEventListener('pointerleave', () => {
    node.classList.remove('is-tilting');
    node.style.setProperty('--rx', '0deg');
    node.style.setProperty('--ry', '0deg');
    node.style.setProperty('--glare', '0');
  });
}

/** Call again after rendering new cards; already-wired nodes are skipped. */
export function initTilt(selector = '[data-tilt]') {
  if (!finePointer || reducedMotion) return;
  $$(selector).forEach(attach);
}
