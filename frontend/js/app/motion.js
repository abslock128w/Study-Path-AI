// Motion for the signed-in pages. GSAP only, transform and opacity only, and nothing at all when
// the visitor prefers reduced motion (or GSAP failed to load): content then simply appears.

import { gsap, reducedMotion, finePointer, el } from '../core/env.js';

/** True when animations may run. */
export const motionOK = !reducedMotion && Boolean(gsap);

export const EASE = { out: 'expo.out', soft: 'power3.out', in: 'power2.in', inOut: 'power3.inOut' };

/** Stop the pre-boot failsafe and show everything marked [data-intro]. */
export function endBoot() {
  clearTimeout(window.__appBootTimer);
  document.documentElement.classList.remove('is-booting');
}

/** True while the pre-boot class still hides [data-intro] (false once the failsafe fired). */
export const stillBooting = () => document.documentElement.classList.contains('is-booting');

/**
 * Fade and rise a group of nodes in, one after another.
 *   staggerIn(list.children)
 *   staggerIn(cards, { y: 40, stagger: 0.08, delay: 0.2 })
 */
export function staggerIn(nodes, { y = 22, x = 0, delay = 0, stagger = 0.055, duration = 0.9, ease = EASE.out } = {}) {
  const list = Array.from(nodes || []).filter(Boolean);
  if (!motionOK || !list.length) return null;
  return gsap.fromTo(
    list,
    { opacity: 0, y, x },
    { opacity: 1, y: 0, x: 0, duration, ease, delay, stagger, overwrite: 'auto', clearProps: 'transform,opacity' },
  );
}

/**
 * Masked line reveal for a heading built with lines() (or written as
 * <span class="line"><span class="line__in">...</span></span> in HTML).
 */
export function revealLines(heading, { delay = 0, stagger = 0.09, duration = 1.25 } = {}) {
  const inner = heading ? heading.querySelectorAll('.line__in') : [];
  if (!motionOK || !inner.length) return null;
  return gsap.fromTo(
    inner,
    { yPercent: 118, rotateX: -62, transformOrigin: '50% 100%', transformPerspective: 900 },
    { yPercent: 0, rotateX: 0, duration, ease: EASE.out, stagger, delay, clearProps: 'transform' },
  );
}

/**
 * Build the masked lines of a display heading. Strings become text; nodes (an <em class="serif">)
 * are kept as they are.
 *   h1.append(...lines(['Your', 'learning', el('em', { class: 'serif', text: 'path.' })]))
 */
export function lines(parts) {
  return parts.map((part) => el('span', { class: 'line' }, el('span', { class: 'line__in' }, part)));
}

/**
 * Page-load choreography for everything marked [data-intro] inside root, in document order:
 *   data-intro="lines"   a heading with .line__in spans (masked rise)
 *   data-intro="rise"    fades up (the default)
 *   data-intro="fade"    fades only
 *   data-intro="panel"   a larger rise with a slight scale, for the main card
 *   data-intro="stagger" its children rise one after another
 * Ends the pre-boot hiding in the same frame, so nothing flashes.
 */
export function intro(root = document, { delay = 0.05, gap = 0.08 } = {}) {
  const nodes = Array.from(root.querySelectorAll('[data-intro]'));
  if (!motionOK || !stillBooting()) {
    endBoot();
    return null;
  }
  const tl = gsap.timeline({ defaults: { ease: EASE.out } });
  let at = delay;
  for (const node of nodes) {
    const kind = node.dataset.intro || 'rise';
    if (kind === 'lines' && node.querySelector('.line__in')) {
      tl.add(revealLines(node, { duration: 1.35 }), at);
      at += 0.16;
      continue;
    }
    if (kind === 'stagger') {
      const kids = Array.from(node.children);
      tl.fromTo(kids, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.9, stagger: 0.06, clearProps: 'transform,opacity' }, at);
      at += Math.min(0.3, kids.length * 0.03);
      continue;
    }
    if (kind === 'panel') {
      tl.fromTo(node, { opacity: 0, y: 48, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 1.3, clearProps: 'transform,opacity' }, at);
    } else if (kind === 'fade') {
      tl.fromTo(node, { opacity: 0 }, { opacity: 1, duration: 1.1, clearProps: 'opacity' }, at);
    } else {
      tl.fromTo(node, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 1.05, clearProps: 'transform,opacity' }, at);
    }
    at += gap;
  }
  // The from-states above are applied synchronously, so the page can be shown now.
  endBoot();
  return tl;
}

const swaps = new WeakMap();

/**
 * Replace the content of a container with an animated hand-over: the old content fades out, the
 * new one rises in. Children of a new node marked [data-stagger] come in one after another.
 *   await swap(panel, renderStep(2), { axis: 'x', direction: 1 })
 * Resolves when the new content is in place (before its entrance has finished).
 */
export async function swap(container, next, { axis = 'y', direction = 1, distance = 14 } = {}) {
  const token = {};
  swaps.set(container, token);
  const incoming = [].concat(next).filter(Boolean);
  const outgoing = Array.from(container.children);
  if (motionOK && outgoing.length) {
    gsap.killTweensOf(outgoing);
    const out = { opacity: 0, duration: 0.24, ease: EASE.in, overwrite: true };
    out[axis] = -distance * direction;
    await gsap.to(outgoing, out);
    if (swaps.get(container) !== token) return false; // a newer swap took over
  }
  container.replaceChildren(...incoming);
  if (motionOK) {
    const targets = [];
    for (const node of incoming) {
      if (node.nodeType !== 1) continue;
      if (node.hasAttribute('data-stagger')) targets.push(...node.children);
      else targets.push(node);
    }
    const from = { opacity: 0 };
    from[axis] = distance * 1.6 * direction;
    const to = { opacity: 1, duration: 0.8, ease: EASE.out, stagger: 0.05, clearProps: 'transform,opacity' };
    to[axis] = 0;
    gsap.fromTo(targets, from, to);
  }
  return true;
}

/** A short, subtle horizontal shake for a form that was refused. */
export function shake(node) {
  if (!motionOK || !node) return null;
  gsap.killTweensOf(node, 'x');
  return gsap.fromTo(node, { x: 0 }, {
    keyframes: { x: [0, -7, 6, -4, 2, 0] },
    duration: 0.46, ease: 'power1.inOut', clearProps: 'transform',
  });
}

/**
 * Leave the page through a dark curtain, then navigate. Used after sign-in, join and sign-out so the
 * next page can fade up from the same black.
 */
export async function leave(url, { duration = 0.55, replace = false } = {}) {
  if (motionOK) {
    const curtain = document.querySelector('.app-curtain') || document.body.appendChild(el('div', { class: 'app-curtain', 'aria-hidden': 'true' }));
    await gsap.fromTo(curtain, { opacity: 0 }, { opacity: 1, duration, ease: 'power2.inOut' });
  }
  if (replace) window.location.replace(url);
  else window.location.assign(url);
}

/**
 * Magnetic hover for a button: it leans a little towards the pointer. Desktop pointers only.
 * The box is measured once when the pointer enters, never per frame.
 */
export function magnetic(node, { strength = 0.22 } = {}) {
  if (!motionOK || !finePointer || !node) return;
  const moveX = gsap.quickTo(node, 'x', { duration: 0.5, ease: 'power3' });
  const moveY = gsap.quickTo(node, 'y', { duration: 0.5, ease: 'power3' });
  let box = null;
  node.addEventListener('pointerenter', () => {
    box = node.getBoundingClientRect();
  });
  node.addEventListener('pointermove', (event) => {
    if (!box) return;
    moveX((event.clientX - (box.left + box.width / 2)) * strength);
    moveY((event.clientY - (box.top + box.height / 2)) * strength * 1.3);
  });
  node.addEventListener('pointerleave', () => {
    box = null;
    gsap.to(node, { x: 0, y: 0, duration: 0.8, ease: 'elastic.out(1, 0.45)', overwrite: true });
  });
}

/** Run once when a node first scrolls into view (or at once without IntersectionObserver). */
export function onFirstView(node, callback, { threshold = 0.25 } = {}) {
  if (typeof IntersectionObserver === 'undefined') {
    callback();
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      callback();
    }
  }, { threshold });
  observer.observe(node);
}
