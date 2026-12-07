// Page chrome: nav behaviour, scroll rail, horizontal pipeline, marquee, footer.

import { gsap, ScrollTrigger, reducedMotion, finePointer, clamp, $, $$ } from '../core/env.js';

export function initNav(scroll) {
  const nav = $('#nav');
  const links = $$('[data-nav]');
  let lastY = window.scrollY;

  ScrollTrigger.create({
    start: 0,
    end: 'max',
    onUpdate: () => {
      const y = window.scrollY;
      nav.classList.toggle('is-scrolled', y > 40);
      // Hide while reading down, bring back on the slightest scroll up.
      if (Math.abs(y - lastY) > 6) {
        nav.classList.toggle('is-hidden', y > lastY && y > window.innerHeight * 0.6);
        lastY = y;
      }
    },
  });

  for (const link of links) {
    ScrollTrigger.create({
      trigger: `#${link.dataset.nav}`,
      start: 'top 55%',
      end: 'bottom 55%',
      onToggle: (self) => link.classList.toggle('is-active', self.isActive),
    });
  }
  void scroll;
}

export function initRail() {
  const fill = $('#railFill');
  const index = $('#railIndex');
  const label = $('#railLabel');
  const sections = $$('[data-section]');

  ScrollTrigger.create({
    start: 0,
    end: 'max',
    onUpdate: (self) => {
      fill.style.transform = `scaleY(${self.progress.toFixed(4)})`;
    },
  });

  sections.forEach((section, i) => {
    ScrollTrigger.create({
      trigger: section,
      start: 'top 50%',
      end: 'bottom 50%',
      onToggle: (self) => {
        if (!self.isActive) return;
        index.textContent = String(i).padStart(2, '0');
        label.textContent = section.dataset.section;
      },
    });
  });
}

export function initPipeline() {
  const section = $('#pipeline');
  const track = $('#pipelineTrack');
  const steps = $$('.step', track);

  // Touch devices and reduced motion get a native horizontal swipe instead.
  if (reducedMotion || !finePointer || window.innerWidth < 960) {
    section.classList.add('is-native');
    return;
  }

  const distance = () => Math.max(0, track.scrollWidth - window.innerWidth);
  const size = () => {
    section.style.height = `${window.innerHeight + distance()}px`;
  };
  size();
  ScrollTrigger.addEventListener('refreshInit', size);

  gsap.to(track, {
    x: () => -distance(),
    ease: 'none',
    scrollTrigger: {
      trigger: section,
      start: 'top top',
      end: 'bottom bottom',
      scrub: true,
      invalidateOnRefresh: true,
      onUpdate: coverflow,
      onRefresh: coverflow,
    },
  });

  // 3D carousel: cards turn to face the viewer as they pass the centre of
  // the screen and swing away, receding, toward the edges.
  function coverflow() {
    const centre = window.innerWidth / 2;
    let nearest = 0;
    let nearestDistance = Infinity;
    steps.forEach((step, i) => {
      const box = step.getBoundingClientRect();
      const offset = (box.left + box.width / 2 - centre) / window.innerWidth; // -1..1 across the screen
      const turn = clamp(offset, -1, 1);
      step.style.setProperty('--ry', `${(turn * -38).toFixed(2)}deg`);
      step.style.setProperty('--tz', `${(-Math.abs(turn) * 220).toFixed(1)}px`);
      step.style.setProperty('--o', (1 - Math.min(0.7, Math.abs(turn) * 0.8)).toFixed(3));
      if (Math.abs(offset) < nearestDistance) {
        nearestDistance = Math.abs(offset);
        nearest = i;
      }
    });
    steps.forEach((step, i) => step.classList.toggle('is-current', i === nearest));
  }
  coverflow();
}

export function initMarquee(scroll) {
  const row = $('.marquee__row');
  if (!row || reducedMotion) return;
  // One "phrase + dot" unit repeats four times: moving by a quarter loops seamlessly.
  let x = 0;
  gsap.ticker.add((time, delta) => {
    const velocity = scroll.velocity();
    x -= (0.035 + Math.abs(velocity) * 0.012) * delta * (velocity < 0 ? -1 : 1);
    const unit = row.scrollWidth / 4;
    if (x <= -unit) x += unit;
    if (x > 0) x -= unit;
    row.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) skewX(${clamp(velocity * -0.25, -8, 8).toFixed(2)}deg)`;
  });
}

export function initFooter() {
  const clock = $('#footerClock');
  const format = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'short' });
  const tick = () => {
    clock.textContent = format.format(new Date());
  };
  tick();
  setInterval(tick, 1000);

  if (reducedMotion) return;
  gsap.from('.footer__word', {
    yPercent: 60,
    opacity: 0,
    duration: 1.6,
    ease: 'expo.out',
    scrollTrigger: { trigger: '.footer', start: 'top 80%', once: true },
  });
}

export function setApiStatus(online, text) {
  const pill = $('#apiStatus');
  pill.dataset.state = online ? 'online' : 'offline';
  $('b', pill).textContent = text;
}
