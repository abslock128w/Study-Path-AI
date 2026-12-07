// Small helpers shared by the staff workspace sections: extra icons, downloads, copying, the
// page-level live region, risk ordering, and a calm horizontal bar that draws once.
// Server strings only ever become text (el() / textContent).

import { el, gsap } from '../core/env.js';
import { svgEl, icon as kitIcon } from '../app/icons.js';
import { motionOK, EASE, onFirstView } from '../app/motion.js';
import { AREA_LABEL } from '../app/format.js';

// Icons the kit does not have (24 x 24, stroked). Constants, never server data.
const EXTRA = {
  download: ['M12 4v12', 'M6 10l6 6 6-6', 'M4 20h16'],
  copy: ['M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  refresh: ['M20 11a8 8 0 0 0-14.6-4.5', 'M4 4v4h4', 'M4 13a8 8 0 0 0 14.6 4.5', 'M20 20v-4h-4'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M13 7l4 4'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  switch: ['M7 7h13', 'M16 3l4 4-4 4', 'M17 17H4', 'M8 13l-4 4 4 4'],
  userPlus: ['M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M2 21a7 7 0 0 1 14 0', 'M19 8v6', 'M16 11h6'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  filter: ['M4 5h16', 'M7 12h10', 'M10 19h4'],
  door: ['M5 21V4a1 1 0 0 1 1-1h9l4 2v16', 'M3 21h18', 'M12 12v.01'],
};

export function icon(name, options = {}) {
  if (!EXTRA[name]) return kitIcon(name, options);
  const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: `icon ${options.className || ''}`.trim() });
  for (const d of EXTRA[name]) svg.append(svgEl('path', { d }));
  return svg;
}

/** A button with an icon and a text label: btn('Add student', { icon: 'plus', kind: 'primary' }). */
export function btn(label, { icon: iconName, kind = 'ghost', size = 'sm', onClick, type = 'button', attrs = {} } = {}) {
  const classes = ['btn', size === 'sm' ? 'btn--sm' : '', kind === 'primary' ? 'btn--primary' : kind === 'danger' ? 'btn--danger' : 'btn--ghost'];
  const node = el('button', { type, class: classes.filter(Boolean).join(' '), ...attrs }, [
    el('span', { 'data-label': '', text: label }),
    iconName ? icon(iconName) : null,
  ]);
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

// ---------- Live region ----------

/** Say something to screen readers without moving focus. */
export function announce(text) {
  const node = document.getElementById('announce');
  if (!node) return;
  node.textContent = '';
  // A new text node on the next frame is announced even when the text repeats.
  requestAnimationFrame(() => {
    node.textContent = text;
  });
}

// ---------- Downloads and copying ----------

/** Save a Blob as a file through a temporary <a download>. */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: name, hidden: '' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Download an API file (a CSV template) with the session cookie. Errors come back as Error objects
 * with .status and .code, like session.call().
 */
export async function downloadFrom(path, fallbackName) {
  const response = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'text/csv, application/json' } });
  if (!response.ok) {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    const error = new Error((data && data.error) || `The server answered with an error (${response.status}).`);
    error.status = response.status;
    error.code = data && data.code;
    throw error;
  }
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const name = match && /^[\w.\-]+$/.test(match[1]) ? match[1] : fallbackName;
  saveBlob(blob, name);
  return name;
}

/** Copy text to the clipboard. Resolves true when it worked. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the old way
  }
  const area = el('textarea', { readonly: '', class: 'sr-only', 'aria-hidden': 'true' });
  area.value = text;
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

// ---------- Data helpers ----------

export const RISK_ORDER = { high: 0, medium: 1, low: 2, none: 3 };
export const riskRank = (risk) => RISK_ORDER[risk || 'none'];

// The server names areas itself ("Languages", "Projects"); remember its labels so every list agrees.
const SERVER_LABELS = {};

/** Remember area labels from a summary's weak_areas or a profile's areas. */
export function learnAreaLabels(list) {
  for (const item of list || []) if (item && item.area && item.label) SERVER_LABELS[item.area] = item.label;
}

/** Label for an area: the given label, else the server's, else the kit's. */
export const areaName = (area, label) => label || SERVER_LABELS[area] || AREA_LABEL[area] || String(area || '').replace(/_/g, ' ');

/**
 * Run fn once node is in the document (checked once a frame, no layout read). For kit controls that
 * measure themselves when built (segmented, tabs) but are built before a section is swapped in.
 */
export function whenAttached(node, fn, tries = 240) {
  const tick = () => {
    if (node.isConnected) fn();
    else if (tries > 0) {
      tries -= 1;
      requestAnimationFrame(tick);
    }
  };
  requestAnimationFrame(tick);
}

/** Highest risk first, then most backlogs, then lowest average. */
export function byNeed(a, b) {
  return riskRank(a.risk) - riskRank(b.risk)
    || (b.backlogs || 0) - (a.backlogs || 0)
    || (a.average ?? 101) - (b.average ?? 101)
    || String(a.usn).localeCompare(String(b.usn));
}

/** "1 student" / "14 students" */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Run async jobs with a small concurrency limit; stops on the first rate limit. */
export async function runQueue(items, job, { limit = 3, onProgress } = {}) {
  const results = [];
  let index = 0;
  let done = 0;
  let stop = null;
  async function worker() {
    while (index < items.length && !stop) {
      const item = items[index];
      index += 1;
      try {
        results.push({ item, ok: true, value: await job(item) });
      } catch (error) {
        results.push({ item, ok: false, error });
        if (error.status === 429 || error.status === 401) stop = error;
      }
      done += 1;
      if (onProgress) onProgress(done, items.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return { results, stopped: stop };
}

// ---------- Bars ----------

/**
 * A horizontal bar whose fill is a scaleX transform, drawn once when it first comes into view.
 * ratio 0..1. Returns the track node.
 */
export function bar(ratio, { tone, delay = 0, className = '' } = {}) {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const fill = el('span', { class: 'cr-bar__fill' });
  const track = el('span', { class: `cr-bar ${className}`.trim(), 'aria-hidden': 'true', data: tone ? { tone } : undefined }, fill);
  if (!motionOK) fill.style.transform = `scaleX(${r})`;
  else {
    fill.style.transform = 'scaleX(0)';
    onFirstView(track, () => gsap.to(fill, { scaleX: r, duration: 1.2, ease: EASE.out, delay }), { threshold: 0.1 });
  }
  return track;
}

/** Section heading used by every workspace section. */
export function sectionHead({ kicker, title, text, actions }) {
  return el('header', { class: 'cr-head' }, [
    el('div', { class: 'cr-head__copy' }, [
      kicker ? el('p', { class: 'mono cr-head__kicker', text: kicker }) : null,
      el('h1', { class: 'display cr-head__title', text: title }),
      text ? el('p', { class: 'cr-head__text', text }) : null,
    ]),
    actions && actions.length ? el('div', { class: 'cr-head__actions' }, actions) : null,
  ]);
}

/** A plain titled block inside a section. */
export function block({ title, kicker, text, actions, body, className = '', id }) {
  const headingId = id || `blk-${Math.random().toString(36).slice(2, 8)}`;
  return el('section', { class: `cr-block ${className}`.trim(), 'aria-labelledby': headingId }, [
    el('header', { class: 'cr-block__head' }, [
      el('div', {}, [
        kicker ? el('p', { class: 'mono cr-block__kicker', text: kicker }) : null,
        el('h2', { class: 'cr-block__title', id: headingId, text: title }),
        text ? el('p', { class: 'cr-block__text', text }) : null,
      ]),
      actions && actions.length ? el('div', { class: 'cr-block__actions' }, actions) : null,
    ]),
    body,
  ]);
}

/** Labelled native select. options: [{ value, label }]. */
export function selectControl({ label, options, value = '', name, id, onChange, hideLabel = false }) {
  const selId = id || `sel-${Math.random().toString(36).slice(2, 8)}`;
  const select = el('select', { id: selId, name, class: 'cr-select__input' }, options.map((o) => {
    const opt = el('option', { value: o.value, text: o.label });
    if (String(o.value) === String(value)) opt.selected = true;
    return opt;
  }));
  if (onChange) select.addEventListener('change', () => onChange(select.value));
  const node = el('div', { class: 'cr-select' }, [
    el('label', { class: `mono cr-select__label ${hideLabel ? 'sr-only' : ''}`.trim(), for: selId, text: label }),
    el('div', { class: 'cr-select__box' }, [select, icon('chevron', { className: 'cr-select__chev' })]),
  ]);
  return { node, select };
}

/** Swap the options of an existing select, keeping the value when it still exists. */
export function setOptions(select, options, keep = select.value) {
  select.replaceChildren(...options.map((o) => el('option', { value: o.value, text: o.label })));
  select.value = options.some((o) => String(o.value) === String(keep)) ? keep : (options[0] ? options[0].value : '');
}
