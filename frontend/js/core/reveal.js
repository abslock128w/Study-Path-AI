// Scroll-triggered text reveals.
//   [data-split]  : heading split into masked lines that rise into place
//   [data-reveal] : block that fades up

import { gsap, ScrollTrigger, SplitText, reducedMotion, $$ } from './env.js';

export function splitLines(node) {
  if (reducedMotion || !SplitText) return null;
  return SplitText.create(node, { type: 'lines', mask: 'lines', linesClass: 'sl' });
}

export function initReveals() {
  if (reducedMotion) return;

  for (const heading of $$('[data-split]')) {
    const split = splitLines(heading);
    if (!split) continue;
    gsap.from(split.lines, {
      yPercent: 112,
      rotateX: -70,
      transformOrigin: '0% 100%',
      transformPerspective: 900,
      duration: 1.35,
      ease: 'expo.out',
      stagger: 0.1,
      scrollTrigger: { trigger: heading, start: 'top 88%', once: true },
    });
  }

  // Hero items are revealed by the intro timeline instead.
  const blocks = $$('[data-reveal]').filter((node) => !node.closest('.hero'));
  gsap.set(blocks, { opacity: 0, y: 28 });
  ScrollTrigger.batch(blocks, {
    start: 'top 90%',
    once: true,
    onEnter: (batch) =>
      gsap.to(batch, { opacity: 1, y: 0, duration: 1.1, ease: 'expo.out', stagger: 0.08, overwrite: true }),
  });
}
