// The opening counter. Progress is driven by real work (fonts, data, model
// report), not by a fake timer.

import { gsap, reducedMotion, $ } from './env.js';

export function createPreloader() {
  const root = $('#preloader');
  const count = $('#preloaderCount');
  const bar = $('#preloaderBar');
  const label = $('#preloaderLabel');
  const state = { value: 0 };
  let target = 0;

  const render = () => {
    const v = Math.round(state.value);
    count.textContent = String(v).padStart(3, '0');
    bar.style.transform = `scaleX(${state.value / 100})`;
  };

  return {
    set(percent, text) {
      target = Math.max(target, percent);
      if (text) label.textContent = text;
      if (reducedMotion) {
        state.value = target;
        render();
        return;
      }
      gsap.to(state, { value: target, duration: 1.1, ease: 'power2.out', overwrite: true, onUpdate: render });
    },

    finish() {
      return new Promise((resolve) => {
        const done = () => {
          root.classList.add('is-done');
          document.documentElement.classList.add('is-ready');
          resolve();
        };
        if (reducedMotion) {
          done();
          return;
        }
        label.textContent = 'Ready';
        gsap.to(state, {
          value: 100,
          duration: 0.8,
          ease: 'power3.inOut',
          overwrite: true,
          onUpdate: render,
          onComplete: () => {
            gsap
              .timeline({ onComplete: done })
              .to(count, { yPercent: -18, opacity: 0, duration: 0.7, ease: 'expo.in' })
              .to('.preloader__top, .preloader__bottom', { opacity: 0, duration: 0.4 }, 0)
              .to(root, { clipPath: 'inset(0 0 100% 0)', duration: 1.1, ease: 'expo.inOut' }, 0.35);
          },
        });
      });
    },
  };
}
