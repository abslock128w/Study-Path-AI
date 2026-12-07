// Smooth scrolling (Lenis) wired into GSAP's ticker and ScrollTrigger.

import { gsap, ScrollTrigger, reducedMotion, $$ } from './env.js';

export function initScroll() {
  gsap.registerPlugin(ScrollTrigger, window.SplitText, window.ScrambleTextPlugin, window.CustomEase);
  ScrollTrigger.config({ ignoreMobileResize: true });

  let lenis = null;
  if (!reducedMotion && window.Lenis) {
    lenis = new window.Lenis({ lerp: 0.1, wheelMultiplier: 1, smoothWheel: true });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((time) => lenis.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);
  }

  const scrollTo = (target, options = {}) => {
    if (lenis) lenis.scrollTo(target, { duration: 1.5, easing: (t) => 1 - Math.pow(1 - t, 4), ...options });
    else {
      const node = typeof target === 'string' ? document.querySelector(target) : target;
      if (node && node.scrollIntoView) node.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
      else window.scrollTo({ top: Number(target) || 0 });
    }
  };

  // In-page links glide instead of jumping.
  for (const link of $$('a[href^="#"]')) {
    link.addEventListener('click', (event) => {
      const id = link.getAttribute('href');
      const target = id === '#top' ? 0 : document.querySelector(id);
      if (target === null) return;
      event.preventDefault();
      scrollTo(target);
      if (typeof target !== 'number') history.replaceState(null, '', id);
    });
  }

  return {
    lenis,
    scrollTo,
    stop: () => (lenis ? lenis.stop() : document.documentElement.classList.add('is-locked')),
    start: () => (lenis ? lenis.start() : document.documentElement.classList.remove('is-locked')),
    velocity: () => (lenis ? lenis.velocity : 0),
  };
}
