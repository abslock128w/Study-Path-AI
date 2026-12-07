// Hero: intro choreography and the scroll-away stretch of the headline.

import { gsap, reducedMotion, $, $$ } from '../core/env.js';

export function initHero() {
  const hero = $('#hero');
  const lines = $$('.hero__title .line__in', hero);
  const reveals = $$('[data-reveal]', hero);
  const nav = $('#nav');
  const scrollCue = $('.hero__scroll', hero);

  if (reducedMotion) return { intro: () => {} };

  gsap.set(lines, { yPercent: 118, rotateX: -75, transformOrigin: '50% 100%', transformPerspective: 1000 });
  gsap.set(reveals, { opacity: 0, y: 26 });
  gsap.set([nav, scrollCue], { opacity: 0 });

  // As the hero scrolls away the headline widens along the font's width axis
  // and drifts up: the "signal" stretching out into the cohort.
  const title = $('.hero__title', hero);
  const stretch = { value: 66 };
  gsap
    .timeline({ scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true } })
    .to(stretch, {
      value: 96,
      ease: 'none',
      onUpdate: () => title.style.setProperty('--hero-stretch', `${stretch.value.toFixed(1)}%`),
    }, 0)
    .to(title, { yPercent: -16, opacity: 0.12, ease: 'none' }, 0)
    .to('.hero__foot, .hero__stats, .hero__meta', { opacity: 0, y: -40, ease: 'none' }, 0);

  return {
    intro() {
      return gsap
        .timeline({ defaults: { ease: 'expo.out' } })
        .to(lines, { yPercent: 0, rotateX: 0, duration: 1.7, stagger: 0.12 }, 0.05)
        .to(nav, { opacity: 1, duration: 1.1 }, 0.5)
        .to(reveals, { opacity: 1, y: 0, duration: 1.2, stagger: 0.09 }, 0.6)
        .to(scrollCue, { opacity: 1, duration: 1 }, 1.1);
    },
  };
}
