// Data display: cards, stat tiles, progress, level chips, empty and loading states, avatar,
// tabs, segmented control, file drop zone, and when() for loading/error/empty handling.
// Every builder returns a DOM node made with el(): server strings only ever become text.

import { gsap, el, countTo } from '../core/env.js';
import { icon, svgEl } from './icons.js';
import { motionOK, EASE, swap, onFirstView } from './motion.js';
import { LEVELS, RISKS, formatBytes, formatPercent, initials } from './format.js';

// ---------- Card ----------

/**
 * card({ kicker: 'Semester 5', title: 'Machine Learning', body: [nodes or text], foot, tone })
 * tone ('low' | 'average' | 'good' | 'excellent') adds a thin coloured edge.
 */
export function card({ kicker, title, body, foot, tone, tag = 'article', className = '' } = {}) {
  return el(tag, { class: `card ${className}`.trim(), data: tone ? { tone } : undefined }, [
    kicker || title ? el('header', { class: 'card__head' }, [
      kicker ? el('p', { class: 'mono card__kicker', text: kicker }) : null,
      title ? el('h3', { class: 'card__title', text: title }) : null,
    ]) : null,
    body !== undefined ? el('div', { class: 'card__body' }, body) : null,
    foot ? el('footer', { class: 'card__foot' }, foot) : null,
  ]);
}

// ---------- Stat tile ----------

/**
 * stat({ label: 'Average', value: 61.4, decimals: 1, suffix: '%', hint: 'All marks so far' })
 * Counts up from zero the first time it scrolls into view. value null shows "–".
 */
export function stat({ label, value, decimals = 0, suffix = '', hint, tone } = {}) {
  const num = el('span', { class: 'stat__num', text: value === null || value === undefined ? '–' : (0).toFixed(decimals) });
  const node = el('div', { class: 'stat', data: tone ? { tone } : undefined }, [
    el('p', { class: 'mono stat__label', text: label }),
    el('p', { class: 'stat__value display' }, [num, suffix && value !== null && value !== undefined ? el('small', { text: suffix }) : null]),
    hint ? el('p', { class: 'stat__hint', text: hint }) : null,
  ]);
  if (value !== null && value !== undefined) {
    if (!motionOK) num.textContent = Number(value).toFixed(decimals);
    else onFirstView(node, () => countTo(num, Number(value), { decimals, duration: 1.4 }));
  }
  return node;
}

// ---------- Progress ----------

/**
 * progressBar({ value: 3, max: 9, label: 'Steps done', showValue: true, tone: 'good' })
 * The fill is a scaleX transform, animated once when it first comes into view.
 */
export function progressBar({ value = 0, max = 100, label, showValue = true, tone, valueText } = {}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const text = valueText || (max === 100 ? formatPercent(value) : `${value} of ${max}`);
  const fill = el('span', { class: 'meter__fill' });
  const node = el('div', { class: 'meter', data: tone ? { tone } : undefined }, [
    label || showValue ? el('div', { class: 'meter__top' }, [
      label ? el('span', { class: 'meter__label', text: label }) : el('span'),
      showValue ? el('span', { class: 'meter__value mono', text }) : null,
    ]) : null,
    el('div', {
      class: 'meter__track', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(max),
      'aria-valuenow': String(value), 'aria-valuetext': text, 'aria-label': label || 'Progress',
    }, fill),
  ]);
  if (!motionOK) fill.style.transform = `scaleX(${ratio})`;
  else {
    fill.style.transform = 'scaleX(0)';
    onFirstView(node, () => gsap.to(fill, { scaleX: ratio, duration: 1.3, ease: EASE.out }));
  }
  return node;
}

/**
 * progressRing({ value: 33, max: 100, size: 96, label: 'Journey', center: '3/9' })
 * An SVG ring drawn with stroke-dashoffset, animated once on entry.
 */
export function progressRing({ value = 0, max = 100, size = 96, stroke = 7, label = 'Progress', center, tone } = {}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const arc = svgEl('circle', {
    class: 'ring__arc', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke,
    'stroke-dasharray': c.toFixed(2), 'stroke-dashoffset': (motionOK ? c : c * (1 - ratio)).toFixed(2),
  });
  const svg = svgEl('svg', { class: 'ring__svg', viewBox: `0 0 ${size} ${size}`, width: size, height: size, 'aria-hidden': 'true' }, [
    svgEl('circle', { class: 'ring__track', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke }),
    arc,
  ]);
  const shown = center !== undefined ? center : formatPercent((value / (max || 1)) * 100);
  const node = el('div', {
    class: 'ring', role: 'img', 'aria-label': `${label}: ${shown}`, data: tone ? { tone } : undefined, vars: { '--size': `${size}px` },
  }, [svg, el('span', { class: 'ring__center', 'aria-hidden': 'true', text: shown })]);
  if (motionOK) onFirstView(node, () => gsap.to(arc, { attr: { 'stroke-dashoffset': c * (1 - ratio) }, duration: 1.5, ease: EASE.out }));
  return node;
}

// ---------- Chips ----------

/** A small label with a coloured dot. tone: 'low' | 'average' | 'good' | 'excellent' | 'neutral' | 'accent'. */
export function tag(text, { tone = 'neutral', title } = {}) {
  return el('span', { class: 'tag mono', data: { tone }, title }, [el('i', { 'aria-hidden': 'true' }), el('span', { text })]);
}

/** Area level chip: levelChip('weak') -> "Weak" in red. The word is always shown, never colour alone. */
export function levelChip(level) {
  const info = LEVELS[level] || { label: String(level || 'Unknown'), tone: 'neutral' };
  return el('span', { class: 'tag tag--level mono', data: { tone: info.tone, level: level || 'none' } }, [
    el('i', { 'aria-hidden': 'true' }), el('span', { text: info.label }),
  ]);
}

/** Risk chip: riskChip('high') -> "High risk"; riskChip(null) -> "No marks yet". */
export function riskChip(risk) {
  const info = RISKS[risk || 'none'] || RISKS.none;
  return el('span', { class: 'tag tag--risk mono', data: { tone: info.tone, risk: risk || 'none' } }, [
    el('i', { 'aria-hidden': 'true' }), el('span', { text: info.label }),
  ]);
}

// ---------- Avatar ----------

/** Initials in a circle; the colour is stable for a name. */
export function avatar(name, { size = 36 } = {}) {
  const text = initials(name);
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const tones = ['low', 'average', 'good', 'excellent'];
  return el('span', { class: 'avatar', 'aria-hidden': 'true', data: { tone: tones[hash % 4] }, vars: { '--size': `${size}px` }, text });
}

// ---------- Empty, error and loading states ----------

/** emptyState({ title: 'No journeys yet', text: '...', action: { label, onClick | href }, icon: 'path' }) */
export function emptyState({ title, text, action, icon: iconName = 'spark' } = {}) {
  let actionNode = null;
  if (action && action.href) actionNode = el('a', { class: 'btn btn--ghost btn--sm', href: action.href }, [el('span', { text: action.label }), icon('arrow')]);
  else if (action && action.onClick) {
    actionNode = el('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, [el('span', { text: action.label }), icon('arrow')]);
    actionNode.addEventListener('click', action.onClick);
  }
  return el('div', { class: 'empty-state' }, [
    el('span', { class: 'empty-state__icon' }, icon(iconName)),
    title ? el('h3', { class: 'empty-state__title', text: title }) : null,
    text ? el('p', { class: 'empty-state__text', text }) : null,
    actionNode,
  ]);
}

/** An error panel with a retry button. A 401 offers to sign in again instead. */
export function errorState(error, retry) {
  if (error && error.status === 401) {
    return emptyState({
      icon: 'lock', title: 'Your session has ended', text: 'Sign in again to carry on.',
      action: { label: 'Sign in', href: `/login?next=${encodeURIComponent(window.location.pathname)}` },
    });
  }
  const offline = error && !error.status;
  const node = emptyState({
    icon: 'alert',
    title: offline ? 'Could not reach the server' : 'This did not load',
    text: offline ? 'Check your connection, then try again.' : (error && error.message) || 'Something went wrong. Try again.',
    action: retry ? { label: 'Try again', onClick: retry } : null,
  });
  node.classList.add('empty-state--error');
  node.setAttribute('role', 'alert');
  return node;
}

/**
 * Placeholder shapes while data loads. The shimmer runs a few times and then rests (no endless
 * animation next to the WebGL field).
 *   skeleton({ kind: 'text', lines: 3 }) | skeleton({ kind: 'cards', count: 3 }) | skeleton({ kind: 'table', rows: 6 })
 */
export function skeleton({ kind = 'text', lines = 3, count = 3, rows = 6, label = 'Loading' } = {}) {
  const bar = (w) => el('span', { class: 'skel__bar', vars: { '--w': w } });
  let content;
  if (kind === 'cards') {
    content = Array.from({ length: count }, () => el('div', { class: 'skel__card' }, [bar('38%'), bar('72%'), bar('56%')]));
  } else if (kind === 'table') {
    content = Array.from({ length: rows }, (_, i) => el('div', { class: 'skel__row' }, [bar('22%'), bar(`${40 + ((i * 17) % 30)}%`), bar('14%')]));
  } else if (kind === 'stats') {
    content = Array.from({ length: count }, () => el('div', { class: 'skel__card skel__card--stat' }, [bar('40%'), bar('60%')]));
  } else {
    content = Array.from({ length: lines }, (_, i) => bar(i === lines - 1 ? '58%' : `${92 - i * 6}%`));
  }
  return el('div', { class: `skel skel--${kind}`, role: 'status', 'aria-live': 'polite' }, [
    el('span', { class: 'sr-only', text: label }),
    ...content,
  ]);
}

/**
 * Load something into a container with loading, empty and error states, animated with swap().
 *   when(() => call('/api/me/journeys'), {
 *     into: section,
 *     loading: () => skeleton({ kind: 'cards' }),       // optional
 *     render: (data) => journeyList(data.journeys),
 *     isEmpty: (data) => !data.journeys.length,         // optional
 *     empty: () => emptyState({ title: 'No journeys yet' }),
 *     error: (err, retry) => errorState(err, retry),    // optional
 *   })
 * Pass a function (not a bare promise) to get a working "Try again" button.
 * Resolves with the data, or null after an error.
 */
export async function when(source, { into, loading, render, isEmpty, empty, error = errorState, delay = 120 } = {}) {
  const run = () => when(source, { into, loading, render, isEmpty, empty, error, delay });
  let shown = false;
  // A fast answer never flashes a skeleton.
  const timer = setTimeout(() => {
    shown = true;
    into.replaceChildren(loading ? loading() : skeleton());
  }, delay);
  try {
    const data = await (typeof source === 'function' ? source() : source);
    clearTimeout(timer);
    const blank = isEmpty ? isEmpty(data) : data === null || data === undefined || (Array.isArray(data) && !data.length);
    const node = blank && empty ? empty(data) : render(data);
    if (shown || into.childElementCount) await swap(into, node);
    else {
      into.replaceChildren(...[].concat(node));
      if (motionOK) gsap.fromTo(into.children, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.8, ease: EASE.out, stagger: 0.05, clearProps: 'transform,opacity' });
    }
    return data;
  } catch (err) {
    clearTimeout(timer);
    console.warn('[when]', err);
    await swap(into, error(err, typeof source === 'function' ? run : null));
    return null;
  }
}

// ---------- Tabs ----------

/**
 * tabs({ label: 'Marks by semester', items: [{ id: 's1', label: 'Semester 1' }], active: 's1', onChange(id, panel) })
 * Returns { node, panel, select(id) }. Arrow keys, Home and End move between tabs (roving tabindex).
 * Render the active tab's content into `panel` in onChange (it is called once at start).
 */
export function tabs({ label, items, active, onChange } = {}) {
  const list = el('div', { class: 'tabs__list', role: 'tablist', 'aria-label': label });
  const ink = el('span', { class: 'tabs__ink', 'aria-hidden': 'true' });
  const panelId = `tp-${Math.random().toString(36).slice(2, 8)}`;
  const panel = el('div', { class: 'tabs__panel', role: 'tabpanel', id: panelId, tabindex: '0' });
  const buttons = items.map((item) => {
    const button = el('button', {
      type: 'button', role: 'tab', class: 'tabs__tab', id: `${panelId}-${item.id}`, 'aria-controls': panelId,
      'aria-selected': 'false', tabindex: '-1',
    }, [item.label, item.count !== undefined ? el('span', { class: 'tabs__count mono', text: String(item.count) }) : null]);
    button.addEventListener('click', () => select(item.id, { focus: false }));
    return button;
  });
  list.append(...buttons, ink);
  let current = null;

  function moveInk(button) {
    // Measured only when the selection changes, never per frame.
    const x = button.offsetLeft;
    const w = button.offsetWidth;
    if (motionOK && current !== null) gsap.to(ink, { x, scaleX: w / 100, duration: 0.6, ease: EASE.out });
    else if (gsap) gsap.set(ink, { x, scaleX: w / 100 });
    else ink.style.transform = `translateX(${x}px) scaleX(${w / 100})`;
  }

  function select(id, { focus = true } = {}) {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0 || id === current) return;
    buttons.forEach((button, i) => {
      const on = i === index;
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
      button.classList.toggle('is-active', on);
    });
    panel.setAttribute('aria-labelledby', buttons[index].id);
    if (focus) buttons[index].focus();
    moveInk(buttons[index]);
    current = id;
    if (onChange) onChange(id, panel);
  }

  list.addEventListener('keydown', (event) => {
    const index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % buttons.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    if (next === null) return;
    event.preventDefault();
    select(items[next].id);
  });

  const node = el('div', { class: 'tabs' }, [list, panel]);
  // The ink needs the tabs laid out: place it on the next frame, once.
  requestAnimationFrame(() => {
    const start = active && items.some((item) => item.id === active) ? active : items[0] && items[0].id;
    if (start !== undefined) select(start, { focus: false });
  });
  // Fonts can change tab widths after the first placement.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      const button = buttons.find((b) => b.classList.contains('is-active'));
      if (button) moveInk(button);
    });
  }
  return { node, panel, select, get active() { return current; } };
}

// ---------- Segmented control ----------

let segId = 0;

/**
 * segmented({ label: 'Show', name: 'risk', options: [{ value: 'all', label: 'All' }, ...], value: 'all', onChange })
 * Native radio buttons underneath, so arrow keys and screen readers work as expected.
 */
export function segmented({ label, name, options, value, onChange } = {}) {
  const group = name || `seg-${(segId += 1)}`;
  const thumb = el('span', { class: 'seg__thumb', 'aria-hidden': 'true' });
  const items = options.map((option) => {
    const radio = el('input', { type: 'radio', name: group, value: option.value, class: 'seg__input', id: `${group}-${option.value}` });
    if (option.value === value) radio.checked = true;
    return el('label', { class: 'seg__item', for: radio.id }, [radio, el('span', { text: option.label })]);
  });
  const node = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, [thumb, ...items]);
  let placed = false;
  function place() {
    const checked = node.querySelector('.seg__input:checked');
    if (!checked) return;
    const item = checked.parentElement;
    const x = item.offsetLeft;
    const w = item.offsetWidth;
    if (motionOK && placed) gsap.to(thumb, { x, scaleX: w / 100, duration: 0.55, ease: EASE.out });
    else if (gsap) gsap.set(thumb, { x, scaleX: w / 100 });
    else thumb.style.transform = `translateX(${x}px) scaleX(${w / 100})`;
    placed = true;
  }
  node.addEventListener('change', (event) => {
    place();
    if (onChange) onChange(event.target.value);
  });
  requestAnimationFrame(place);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { placed = false; place(); });
  return { node, get value() { const c = node.querySelector('.seg__input:checked'); return c ? c.value : null; } };
}

// ---------- File drop zone ----------

/**
 * dropZone({ accept: ['.csv'], maxBytes: 4 * 1024 * 1024, title: 'Drop the marks CSV here', onFile(file) })
 * Click or drop. Checks the extension and the size before onFile is called; shows the name and size.
 * Returns { node, input, get file(), reset() }.
 */
export function dropZone({ accept = [], maxBytes = 4 * 1024 * 1024, title = 'Drop a file here, or click to choose', hint, name = 'file', onFile } = {}) {
  const exts = accept.map((ext) => ext.toLowerCase());
  const control = el('input', { type: 'file', name, class: 'drop__input', accept: exts.join(',') || undefined });
  const titleNode = el('span', { class: 'drop__title', text: title });
  const metaText = hint || `${exts.length ? exts.join(', ') : 'Any file'} · up to ${formatBytes(maxBytes)}`;
  const meta = el('span', { class: 'drop__meta mono', text: metaText });
  const err = el('span', { class: 'drop__error', 'aria-live': 'polite' });
  const node = el('label', { class: 'drop' }, [
    control,
    el('span', { class: 'drop__icon' }, icon('upload')),
    titleNode,
    meta,
    err,
  ]);
  let chosen = null;

  function fail(message) {
    chosen = null;
    control.value = '';
    node.classList.remove('has-file');
    node.classList.add('has-error');
    err.textContent = message;
    titleNode.textContent = title;
    meta.textContent = metaText;
  }

  function take(file) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (exts.length && !exts.some((ext) => lower.endsWith(ext))) {
      fail(`${file.name} is not a ${exts.join(' or ')} file. Choose a ${exts.join(' or ')} file.`);
      return;
    }
    if (file.size > maxBytes) {
      fail(`${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)}.`);
      return;
    }
    if (file.size === 0) {
      fail(`${file.name} is empty. Choose another file.`);
      return;
    }
    chosen = file;
    node.classList.remove('has-error');
    node.classList.add('has-file');
    err.textContent = '';
    titleNode.textContent = file.name;
    meta.textContent = `${formatBytes(file.size)} · click to choose another`;
    if (motionOK) gsap.fromTo(node.querySelector('.drop__icon'), { scale: 0.7 }, { scale: 1, duration: 0.7, ease: 'back.out(2.2)' });
    if (onFile) onFile(file);
  }

  control.addEventListener('change', () => take(control.files && control.files[0]));
  let depth = 0;
  node.addEventListener('dragenter', (event) => {
    event.preventDefault();
    depth += 1;
    node.classList.add('is-over');
  });
  node.addEventListener('dragover', (event) => event.preventDefault());
  node.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) node.classList.remove('is-over');
  });
  node.addEventListener('drop', (event) => {
    event.preventDefault();
    depth = 0;
    node.classList.remove('is-over');
    const file = event.dataTransfer && event.dataTransfer.files[0];
    take(file);
  });

  return {
    node,
    input: control,
    get file() {
      return chosen;
    },
    reset() {
      chosen = null;
      control.value = '';
      node.classList.remove('has-file', 'has-error');
      err.textContent = '';
      titleNode.textContent = title;
      meta.textContent = metaText;
    },
  };
}
