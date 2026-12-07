// Shared by the sign-in and join pages: the calm backdrop, the hand-over into the app, and the
// small helpers both forms need.

import { el } from '../core/env.js';
import { mountBackdrop } from './backdrop.js';
import { leave, motionOK } from './motion.js';

/** Where a role lands when the server did not say (the contract's `home`). */
export function homeFor(user) {
  if (user && typeof user.home === 'string' && user.home.startsWith('/')) return user.home;
  if (user && user.role === 'student') return '/me';
  if (user && user.role) return '/classroom';
  return '/';
}

/** Resolve with the promise, or with `fallback` once `ms` have passed. */
export function withTimeout(promise, ms, fallback = null) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

const narrow = () => window.matchMedia('(max-width: 760px)').matches;

/**
 * The full-screen backdrop behind the sign-in and join forms: the cohort as a calm nebula, set off
 * to the side of the form on wide screens and lifted above it on phones.
 */
export function authBackdrop(canvas) {
  const offset = () => (narrow() ? [0, 0.28] : [-0.2, 0]);
  const backdrop = mountBackdrop(canvas, { formation: 'nebula', intensity: 0.62, offset: offset() });
  let wasNarrow = narrow();
  window.addEventListener('resize', () => {
    if (narrow() === wasNarrow) return;
    wasNarrow = narrow();
    backdrop.setOffset(...offset());
  }, { passive: true });
  return backdrop;
}

/**
 * The hand-over into the app after a successful sign-in or join: the cohort gathers into its orbit
 * and brightens, the page fades to black, then the browser moves on. About 1.4 s; instant with
 * reduced motion.
 */
export async function enterApp(backdrop, url, { hold = 0 } = {}) {
  if (motionOK) {
    backdrop.setIntensity(0.95);
    backdrop.setOffset(0, 0);
    const flight = backdrop.setFormation('orbit', { duration: 1.5 });
    await Promise.race([flight, new Promise((resolve) => setTimeout(resolve, 1250 + hold))]);
  }
  await leave(url, { duration: 0.5 });
}

/** Read `?next=` only to tell the visitor why they are here. */
export function arrivedFromApp() {
  return new URLSearchParams(window.location.search).has('next');
}

/** One sentence for the polite live region. */
export function announce(text) {
  const node = document.getElementById('announce') || document.body.appendChild(el('p', { class: 'sr-only', id: 'announce', 'aria-live': 'polite' }));
  node.textContent = '';
  // A fresh text node in the next frame, so the same sentence twice is still read.
  requestAnimationFrame(() => {
    node.textContent = text;
  });
}
