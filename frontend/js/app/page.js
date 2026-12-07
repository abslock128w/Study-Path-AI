// Page start-up for the signed-in pages: run the page's own boot function, and if anything in it
// throws, show the page as it is instead of leaving it blank or half animated.
//
//   import { bootPage } from './app/page.js';
//   bootPage(async () => { ... });

import { gsap } from '../core/env.js';
import { endBoot } from './motion.js';

export function bootPage(run) {
  return Promise.resolve()
    .then(run)
    .then(() => {
      window.__appReady = true;
    })
    .catch((error) => {
      console.error('[app] page start-up failed, showing the page without animation:', error);
      revealAll();
      // __appReady stays unset: preboot.js keeps a half-wired form from posting the old way.
    });
}

/** Undo any half-finished entrance: everything visible, in place. */
export function revealAll() {
  endBoot();
  if (gsap) {
    gsap.killTweensOf('[data-intro], [data-intro] > *, .line__in');
    gsap.set('[data-intro], [data-intro] > *, .line__in', { clearProps: 'opacity,transform,visibility' });
  }
}
