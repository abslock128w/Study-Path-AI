// Small helpers shared by the sections of the student app (/me).
// Everything that comes from the server becomes text (el(..., { text }) or textContent), never markup.

import { el, lines, revealLines, motionOK } from '../app/ui.js';
import { svgEl } from '../app/icons.js';

/** Only http(s) links become links. Anything else (javascript:, data:, relative paths) is dropped. */
export function safeHttpUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** "https://www.nptel.ac.in/courses" -> "nptel.ac.in" */
export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** A download link for a file object from the API: only our own /api/files/<id> paths. */
export function fileHref(file) {
  if (!file || typeof file !== 'object') return null;
  if (typeof file.url === 'string' && /^\/api\/files\/\d+$/.test(file.url)) return file.url;
  if (Number.isInteger(file.id) && file.id > 0) return `/api/files/${file.id}`;
  return null;
}

/** Tone for a percentage, by the same bands as the area levels (weak < 50 <= watch < 60 <= steady < 75 <= strong). */
export function toneFor(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'neutral';
  const v = Number(value);
  if (v < 50) return 'low';
  if (v < 60) return 'average';
  if (v < 75) return 'good';
  return 'excellent';
}

/** A few icons the kit does not have, drawn on the same 24 x 24 grid. */
const EXTRA = {
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10'],
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M4 20h16'],
  flag: ['M5 21V4', 'M5 4h12l-2.5 4L17 12H5'],
  target: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 12.01V12'],
  trend: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0'],
};

export function xicon(name, { className = '' } = {}) {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: `icon ${className}`.trim() });
  for (const d of EXTRA[name] || []) svg.append(svgEl('path', { d }));
  return svg;
}

/**
 * The heading block of a section.
 *   pageHead({ kicker: 'Marks', title: ['Every', el('em', ...)], text: '...' })
 * The title is an h1 made of masked lines that rise in once the section is on screen.
 */
export function pageHead({ kicker, title, text, aside } = {}) {
  const h1 = el('h1', { class: 'display me-head__title' }, lines([].concat(title)));
  const node = el('header', { class: 'me-head' }, [
    el('div', { class: 'me-head__main' }, [
      kicker ? el('p', { class: 'mono me-head__kicker', text: kicker }) : null,
      h1,
    ]),
    text || aside ? el('div', { class: 'me-head__aside' }, [text ? el('p', { class: 'me-head__text' }, text) : null, aside || null]) : null,
  ]);
  // The section swaps in after the old one has faded (about 0.25 s): start the rise then.
  if (motionOK) revealLines(h1, { delay: 0.22 });
  return node;
}

/** A small section heading inside a page: mono kicker + title. */
export function blockHead(kicker, title, { level = 'h2', action, id } = {}) {
  return el('div', { class: 'me-block-head' }, [
    el('div', {}, [
      kicker ? el('p', { class: 'mono me-block-head__kicker', text: kicker }) : null,
      el(level, { class: 'me-block-head__title', text: title, id }),
    ]),
    action || null,
  ]);
}

/** A link styled as a text link with an arrow, pointing at another section. */
export function sectionLink(label, hash) {
  return el('a', { class: 'text-link me-link', href: `#${hash}` }, [el('span', { text: label }), arrowIcon()]);
}

function arrowIcon() {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: 'icon' });
  svg.append(svgEl('path', { d: 'M5 12h14' }), svgEl('path', { d: 'M13 6l6 6-6 6' }));
  return svg;
}

let announceTimer = 0;

/** Say something to screen readers (the page's polite live region). */
export function announce(message) {
  const region = document.getElementById('announce');
  if (!region) return;
  clearTimeout(announceTimer);
  region.textContent = '';
  // A fresh text node in a new task, so the same message twice is still read.
  announceTimer = setTimeout(() => {
    region.textContent = message;
  }, 60);
}

/** "08" style step numbers. */
export const pad2 = (n) => String(n).padStart(2, '0');

/** First name for a greeting. */
export function firstName(name) {
  const word = String(name || '').trim().split(/\s+/)[0];
  return word || 'there';
}

/** "Good morning" / "Good afternoon" / "Good evening" by the local clock. */
export function greeting(date = new Date()) {
  const h = date.getHours();
  if (h < 5) return 'Good evening';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/** Numbers in words for small counts in sentences ("two subjects"). */
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const countWord = (n) => (n >= 0 && n <= 10 ? WORDS[n] : String(n));

/** Pick the journey a student most likely wants: one in progress, then one not started, then any. */
export function pickJourney(journeys, preferredId) {
  if (!Array.isArray(journeys) || !journeys.length) return null;
  const byId = preferredId !== undefined && preferredId !== null ? journeys.find((j) => j.id === preferredId) : null;
  if (byId) return byId;
  const hasCurrent = (j) => j.steps && j.steps.some((s) => s.status === 'current');
  return journeys.find((j) => hasCurrent(j) && j.done > 0)
    || journeys.find(hasCurrent)
    || journeys[0];
}
