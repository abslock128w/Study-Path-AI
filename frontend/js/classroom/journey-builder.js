// The journey builder: the journey's title, area and description, and its ordered steps shown as
// the route a student travels (numbered stations along a path), with an editor for the selected
// step. Steps can be added, duplicated, deleted and reordered (drag by the handle, or Move up /
// Move down and the arrow keys on the handle). Nothing is sent until Save:
//   PUT /api/journeys/:jid/steps (the ordered steps; ids keep students' progress)
//   PATCH /api/journeys/:jid {title, area, description}
// Errors come back per step ("steps[3].resource_url") and are put on that step and field.
// Unsaved work is kept in sessionStorage, so leaving the section or reloading loses nothing.

import { gsap } from '../core/env.js';
import {
  el, icon, field, input, toast, confirmDialog, formAlert, describeError, setFieldError, motionOK, formatBytes,
  formatDate,
} from '../app/ui.js';
import {
  api, LIMITS, KINDS, KIND_LABEL, KIND_HINT, AREAS, areaName, safeUrl, hostOf, kindIcon, jbIcon, svg, liveRegion, announce,
  parseStepField, counter, FILE_TYPES, FILE_TYPES_TEXT, attachedSegmented, URL_MESSAGE,
} from './journey-common.js';
import { journeyPreview } from './journey-preview.js';

let keySeed = 0;
const newKey = () => `s${(keySeed += 1)}`;
let builderSeed = 0;

const EMPTY_STEP = () => ({ key: newKey(), id: null, origPos: null, title: '', description: '', kind: 'read', resource_url: '', resource_label: '', file: null, errors: {} });

function fromServer(step, index) {
  return {
    key: newKey(), id: step.id, origPos: index + 1, title: step.title || '', description: step.description || '', kind: step.kind,
    resource_url: step.resource_url || '', resource_label: step.resource_label || '', file: step.file || null, errors: {},
  };
}

const sigStep = (s) => [s.id || 0, s.title.trim(), s.description.trim(), s.kind, s.resource_url.trim(), s.resource_label.trim(), s.file ? s.file.id : 0];
const sigMeta = (m) => [m.title.trim(), m.area || '', m.description.trim()];

/**
 * mountBuilder(root, { ctx, detail, canEdit, readOnlyReason, onMeta(meta), onSaved(journey), onDirty(bool), onGone() })
 * Returns { get dirty(), save(), discard(), confirmLeave(), stash(), setDetail(journey), destroy() }.
 */
export function mountBuilder(root, { ctx, detail, canEdit, readOnlyReason, onMeta, onSaved, onDirty, onGone }) {
  const uid = `jb${(builderSeed += 1)}`;
  const stashKey = `jb-draft:${ctx.classroom.id}:${detail.id}`;
  const narrowMQ = window.matchMedia('(max-width: 999px)');
  const cleanups = [];
  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    cleanups.push(() => target.removeEventListener(type, handler, options));
  };

  let server = detail; // the last journey the server sent
  let editable = canEdit;
  let reason = readOnlyReason;
  let original = { meta: { title: detail.title, area: detail.area || '', description: detail.description || '' }, steps: detail.steps.map(fromServer) };
  let meta = { ...original.meta };
  let steps = original.steps.map((s) => ({ ...s, errors: {} }));
  let selected = steps.length ? steps[0].key : null;
  let saving = false;
  let mode = 'edit';
  let dirty = false;
  let drag = null;
  let drawnLength = 0;
  let destroyed = false;

  // A journey made without steps starts with one empty step to fill in.
  if (!steps.length && editable) {
    const first = EMPTY_STEP();
    steps.push(first);
    selected = first.key;
  }

  const live = liveRegion();
  const alert = formAlert();

  // ---------- Meta form ----------

  const titleInput = input({ name: 'title', maxlength: String(LIMITS.title), autocomplete: 'off', required: '' });
  const areaSelect = el('select', { name: 'area' }, [el('option', { value: '', text: 'No area' }), ...AREAS.map((a) => el('option', { value: a, text: areaName(a) }))]);
  const descInput = el('textarea', { name: 'description', maxlength: String(LIMITS.description), rows: '3' });
  const metaForm = el('form', { class: 'jb-meta', novalidate: '', 'aria-labelledby': `${uid}-meta` });
  metaForm.addEventListener('submit', (event) => event.preventDefault());
  const titleCount = counter(titleInput, LIMITS.title);
  const descCount = counter(descInput, LIMITS.description);
  const isAuto = detail.source === 'auto';
  const metaFields = el('fieldset', { class: 'jb-meta__fields' }, [
    field('Title', titleInput),
    field('Subject area', areaSelect, { hint: isAuto ? 'Built-in journeys keep their area.' : 'Used to suggest the journey to students weak in it.' }),
    field('What it is for', descInput, { optional: true, hint: 'Students read this first. One or two lines.' }),
  ]);
  titleInput.closest('.fld').querySelector('.fld__label').append(titleCount.node);
  descInput.closest('.fld').querySelector('.fld__label').append(descCount.node);
  metaForm.append(el('h2', { class: 'jb-sub', id: `${uid}-meta`, text: 'About this journey' }), metaFields);

  function fillMeta() {
    titleInput.value = meta.title;
    areaSelect.value = meta.area || '';
    descInput.value = meta.description;
    titleCount.update();
    descCount.update();
    areaSelect.disabled = !editable || isAuto;
  }
  listen(titleInput, 'input', () => {
    meta.title = titleInput.value;
    if (titleInput.value.trim()) setFieldError(titleInput, '');
    changed();
    if (onMeta) onMeta({ ...meta });
  });
  listen(areaSelect, 'change', () => {
    meta.area = areaSelect.value;
    changed();
    if (onMeta) onMeta({ ...meta });
  });
  listen(descInput, 'input', () => {
    meta.description = descInput.value;
    changed();
  });

  // ---------- Route ----------

  const svgNode = svg('svg', { class: 'jb-route__svg', 'aria-hidden': 'true', focusable: 'false' });
  const maskId = `${uid}-mask`;
  const revealPath = svg('path', { class: 'jb-route__reveal' });
  const mask = svg('mask', { id: maskId, maskUnits: 'userSpaceOnUse' });
  mask.append(revealPath);
  const defs = svg('defs');
  defs.append(mask);
  const basePath = svg('path', { class: 'jb-route__base' });
  const trailPath = svg('path', { class: 'jb-route__trail', mask: `url(#${maskId})` });
  svgNode.append(defs, basePath, trailPath);

  const list = el('ol', { class: 'jb-route__list', 'aria-label': 'Steps in order', id: `${uid}-route` });
  const addButton = el('button', { type: 'button', class: 'jb-add' }, [icon('plus'), el('span', { 'data-label': '', text: 'Add a step' })]);
  const addHint = el('p', { class: 'jb-add__hint mono' });
  const finish = el('li', { class: 'jb-station jb-station--finish', 'aria-hidden': 'false' }, [
    el('div', { class: 'jb-station__rail' }, el('span', { class: 'jb-station__marker' }, jbIcon('flag'))),
    el('div', { class: 'jb-finish' }, [el('p', { class: 'jb-finish__text', text: 'Finish' }), editable ? addButton : null, addHint]),
  ]);
  const route = el('div', { class: 'jb-route' }, [svgNode, list]);
  const nodes = new Map(); // key -> li

  function stationFor(step) {
    let li = nodes.get(step.key);
    if (li) return li;
    const open = el('button', { type: 'button', class: 'jb-station__open', 'aria-controls': `${uid}-editor` });
    const grip = editable
      ? el('button', { type: 'button', class: 'jb-station__grip', 'aria-describedby': `${uid}-grip-help` }, jbIcon('grip'))
      : null;
    li = el('li', { class: 'jb-station', data: { key: step.key } }, [
      el('div', { class: 'jb-station__rail' }, el('span', { class: 'jb-station__marker', 'aria-hidden': 'true' }, el('span', { class: 'jb-station__no' }))),
      el('div', { class: 'jb-station__card' }, [open, grip]),
      el('div', { class: 'jb-station__slot' }),
    ]);
    // A keyboard press (detail 0) moves focus into the editor; a pointer click stays on the route.
    open.addEventListener('click', (event) => select(step.key, { focusEditor: narrowMQ.matches || event.detail === 0 }));
    if (grip) {
      grip.addEventListener('pointerdown', (event) => startDrag(event, step.key, li));
      grip.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          move(step.key, event.key === 'ArrowUp' ? -1 : 1, { focus: 'grip' });
        }
      });
      grip.addEventListener('click', () => select(step.key));
    }
    nodes.set(step.key, li);
    return li;
  }

  function fillStation(step, index) {
    const li = stationFor(step);
    const n = index + 1;
    li.dataset.side = String(index % 2);
    li.dataset.kind = step.kind;
    li.classList.toggle('is-selected', step.key === selected);
    li.classList.toggle('has-error', Object.keys(step.errors).length > 0);
    li.querySelector('.jb-station__no').textContent = String(n);
    const open = li.querySelector('.jb-station__open');
    if (step.key === selected) open.setAttribute('aria-current', 'step');
    else open.removeAttribute('aria-current');
    const url = safeUrl(step.resource_url);
    const resource = step.file
      ? [icon('file'), el('span', { text: step.file.name })]
      : url
        ? [icon('link'), el('span', { text: step.resource_label || hostOf(url) })]
        : step.kind === 'meet'
          ? [jbIcon('users'), el('span', { text: 'In person, no link' })]
          : [icon('alert'), el('span', { text: step.resource_url.trim() ? 'Link needs fixing' : 'No link yet' })];
    const missing = !step.file && !url && step.kind !== 'meet';
    open.replaceChildren(...[
      el('span', { class: 'sr-only', text: `Step ${n} of ${steps.length}: ` }),
      el('span', { class: 'jb-station__kind mono' }, [kindIcon(step.kind), el('span', { text: KIND_LABEL[step.kind] || step.kind })]),
      el('span', { class: 'jb-station__title', data: { empty: String(!step.title.trim()) }, text: step.title.trim() || 'Untitled step' }),
      el('span', { class: 'jb-station__res', data: { missing: String(missing) } }, resource),
      Object.keys(step.errors).length ? el('span', { class: 'jb-station__flag mono' }, [icon('alert'), el('span', { text: 'Needs a fix' })]) : null,
    ].filter(Boolean));
    const grip = li.querySelector('.jb-station__grip');
    if (grip) grip.setAttribute('aria-label', `Move step ${n}, ${step.title.trim() || 'untitled'}`);
    return li;
  }

  function renderRoute() {
    const keep = new Set(steps.map((s) => s.key));
    for (const [key, li] of nodes) {
      if (!keep.has(key)) {
        li.remove();
        nodes.delete(key);
      }
    }
    const items = steps.map(fillStation);
    // Moving existing nodes keeps focus and state; append() reorders them.
    list.append(...items, finish);
    finish.dataset.side = String(steps.length % 2);
    const full = steps.length >= LIMITS.maxSteps;
    addButton.disabled = full;
    addHint.textContent = full ? `A journey can have at most ${LIMITS.maxSteps} steps.` : `${steps.length} of ${LIMITS.maxSteps} steps`;
    placeEditor();
    schedulePath();
  }

  // The path through the markers. Measured after a render and on resize, never per frame.
  let pathFrame = 0;
  function schedulePath() {
    cancelAnimationFrame(pathFrame);
    pathFrame = requestAnimationFrame(drawPath);
  }
  function drawPath() {
    if (destroyed || !route.isConnected || drag) return;
    const points = [];
    for (const li of list.children) {
      const marker = li.querySelector('.jb-station__marker');
      if (!marker) continue;
      const rail = marker.parentElement;
      points.push([
        li.offsetLeft + rail.offsetLeft + marker.offsetLeft + marker.offsetWidth / 2,
        li.offsetTop + rail.offsetTop + marker.offsetTop + marker.offsetHeight / 2,
      ]);
    }
    const width = route.offsetWidth;
    const height = route.offsetHeight;
    svgNode.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svgNode.setAttribute('width', String(width));
    svgNode.setAttribute('height', String(height));
    if (points.length < 2) {
      basePath.setAttribute('d', '');
      trailPath.setAttribute('d', '');
      revealPath.setAttribute('d', '');
      return;
    }
    let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    for (let i = 1; i < points.length; i += 1) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      const mid = (y1 - y0) / 2;
      d += ` C${x0.toFixed(1)} ${(y0 + mid).toFixed(1)} ${x1.toFixed(1)} ${(y1 - mid).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    }
    basePath.setAttribute('d', d);
    trailPath.setAttribute('d', d);
    revealPath.setAttribute('d', d);
    const length = revealPath.getTotalLength();
    revealPath.setAttribute('stroke-dasharray', `${length} ${length}`);
    if (motionOK && length > drawnLength + 4) {
      // The route draws itself the first time, and only the new part after a step is added.
      const from = drawnLength ? length - drawnLength : length;
      gsap.fromTo(revealPath, { attr: { 'stroke-dashoffset': from } }, { attr: { 'stroke-dashoffset': 0 }, duration: drawnLength ? 0.7 : 1.6, ease: 'power2.inOut', overwrite: true });
    } else {
      revealPath.setAttribute('stroke-dashoffset', '0');
    }
    drawnLength = length;
  }

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => schedulePath());
    observer.observe(list);
    cleanups.push(() => observer.disconnect());
  } else {
    listen(window, 'resize', schedulePath);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedulePath);

  // ---------- Reorder ----------

  /** FLIP: remember where the stations are, change the order, then slide them from there. */
  function flip(change) {
    const before = new Map();
    if (motionOK) for (const li of list.children) before.set(li, li.getBoundingClientRect().top);
    change();
    if (!motionOK) return;
    for (const li of list.children) {
      const top = before.get(li);
      if (top === undefined) continue;
      const dy = top - li.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) gsap.fromTo(li, { y: dy }, { y: 0, duration: 0.55, ease: 'expo.out', clearProps: 'transform' });
    }
  }

  function move(key, delta, { focus } = {}) {
    if (!editable) return;
    const from = steps.findIndex((s) => s.key === key);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= steps.length) {
      announce(live, delta < 0 ? 'This is already the first step.' : 'This is already the last step.');
      return;
    }
    flip(() => {
      const [step] = steps.splice(from, 1);
      steps.splice(to, 0, step);
      selected = key;
      renderRoute();
      renderEditor({ keepFocus: true });
    });
    const step = steps[to];
    announce(live, `${step.title.trim() || 'Untitled step'} moved to step ${to + 1} of ${steps.length}.`);
    changed();
    if (focus === 'grip') {
      const grip = nodes.get(key).querySelector('.jb-station__grip');
      if (grip) grip.focus();
    }
  }

  function startDrag(event, key, li) {
    if (!editable || event.button !== 0 || drag) return;
    event.preventDefault();
    const grip = event.currentTarget;
    grip.setPointerCapture(event.pointerId);
    // Measure once, at the start. Pointer moves only compare numbers.
    const items = Array.from(list.children).filter((node) => node !== finish).map((node) => {
      const rect = node.getBoundingClientRect();
      return { node, top: rect.top + window.scrollY, height: rect.height, shift: 0 };
    });
    const from = items.findIndex((item) => item.node === li);
    if (from < 0) return;
    const gap = items.length > 1 ? Math.max(0, items[1].top - (items[0].top + items[0].height)) : 0;
    drag = { key, li, grip, items, from, to: from, startY: event.clientY + window.scrollY, clientY: event.clientY, gap, pointerId: event.pointerId, scroll: 0 };
    li.classList.add('is-dragging');
    route.classList.add('is-dragging');
    const onMove = (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.clientY = e.clientY;
      dragTo();
      autoScroll();
    };
    const onEnd = (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      endDrag(e.type === 'pointercancel');
    };
    const onKey = (e) => {
      if (e.key === 'Escape' && drag) {
        e.preventDefault();
        endDrag(true);
      }
    };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onEnd);
    grip.addEventListener('pointercancel', onEnd);
    window.addEventListener('keydown', onKey);
    drag.detach = () => {
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onEnd);
      grip.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('keydown', onKey);
    };
  }

  function dragTo() {
    const { items, from, li } = drag;
    const dy = drag.clientY + window.scrollY - drag.startY;
    if (motionOK) gsap.set(li, { y: dy });
    else li.style.transform = `translateY(${dy}px)`;
    const centre = items[from].top + items[from].height / 2 + dy;
    let to = from;
    for (let i = 0; i < items.length; i += 1) {
      if (i === from) continue;
      const mid = items[i].top + items[i].height / 2;
      if (i > from && centre > mid) to = i;
      if (i < from && centre < mid && to >= from) to = i;
    }
    if (to === drag.to) return;
    drag.to = to;
    const size = items[from].height + drag.gap;
    items.forEach((item, i) => {
      if (i === from) return;
      const shift = from < to && i > from && i <= to ? -size : to < from && i >= to && i < from ? size : 0;
      if (shift === item.shift) return;
      item.shift = shift;
      if (motionOK) gsap.to(item.node, { y: shift, duration: 0.32, ease: 'power3.out', overwrite: true });
      else item.node.style.transform = shift ? `translateY(${shift}px)` : '';
    });
    announce(live, `Position ${to + 1} of ${items.length}.`);
  }

  function autoScroll() {
    const edge = 72;
    const speed = drag.clientY < edge ? -(edge - drag.clientY) / 4 : drag.clientY > window.innerHeight - edge ? (drag.clientY - (window.innerHeight - edge)) / 4 : 0;
    if (!speed || drag.scroll) return;
    const step = () => {
      if (!drag) return;
      const v = drag.clientY < edge ? -(edge - drag.clientY) / 4 : drag.clientY > window.innerHeight - edge ? (drag.clientY - (window.innerHeight - edge)) / 4 : 0;
      if (!v) {
        drag.scroll = 0;
        return;
      }
      window.scrollBy(0, v);
      dragTo();
      drag.scroll = requestAnimationFrame(step);
    };
    drag.scroll = requestAnimationFrame(step);
  }

  function endDrag(cancel) {
    const current = drag;
    current.detach();
    cancelAnimationFrame(current.scroll);
    try {
      current.grip.releasePointerCapture(current.pointerId);
    } catch {
      // Already released.
    }
    const { li, items, from } = current;
    const to = cancel ? from : current.to;
    const visualTop = li.getBoundingClientRect().top;
    drag = null;
    li.classList.remove('is-dragging');
    route.classList.remove('is-dragging');
    for (const item of items) {
      if (motionOK) gsap.killTweensOf(item.node);
      gsap ? gsap.set(item.node, { clearProps: 'transform' }) : (item.node.style.transform = '');
    }
    if (to !== from) {
      const [step] = steps.splice(from, 1);
      steps.splice(to, 0, step);
      selected = step.key;
      renderRoute();
      renderEditor({ keepFocus: false });
      announce(live, `${step.title.trim() || 'Untitled step'} moved to step ${to + 1} of ${steps.length}.`);
      changed();
    } else {
      schedulePath();
      if (cancel) announce(live, 'Move cancelled.');
    }
    if (motionOK) {
      const dy = visualTop - li.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) gsap.fromTo(li, { y: dy }, { y: 0, duration: 0.5, ease: 'expo.out', clearProps: 'transform' });
    }
    current.grip.focus({ preventScroll: true });
  }

  // ---------- Step editor ----------

  const editor = el('form', { class: 'jb-editor', id: `${uid}-editor`, novalidate: '', 'aria-labelledby': `${uid}-editor-title` });
  editor.addEventListener('submit', (event) => event.preventDefault());
  const editorSlot = el('div', { class: 'jb-builder__editor' });

  function placeEditor() {
    const target = narrowMQ.matches && selected && nodes.get(selected) ? nodes.get(selected).querySelector('.jb-station__slot') : editorSlot;
    if (editor.parentElement !== target) target.append(editor);
  }
  const onMQ = () => {
    placeEditor();
    schedulePath();
  };
  if (narrowMQ.addEventListener) {
    narrowMQ.addEventListener('change', onMQ);
    cleanups.push(() => narrowMQ.removeEventListener('change', onMQ));
  }

  function selectedStep() {
    return steps.find((s) => s.key === selected) || null;
  }

  function select(key, { focusEditor = false } = {}) {
    if (key === selected) {
      if (focusEditor) focusFirstField();
      return;
    }
    selected = key;
    for (const s of steps) {
      const li = nodes.get(s.key);
      if (!li) continue;
      li.classList.toggle('is-selected', s.key === key);
      const open = li.querySelector('.jb-station__open');
      if (s.key === key) open.setAttribute('aria-current', 'step');
      else open.removeAttribute('aria-current');
    }
    placeEditor();
    renderEditor({ animate: true });
    schedulePath();
    if (focusEditor) focusFirstField();
  }

  function focusFirstField() {
    const target = editor.querySelector('input[name="title"]') || editor;
    target.focus({ preventScroll: true });
    if (narrowMQ.matches) editor.scrollIntoView({ block: 'nearest', behavior: motionOK ? 'smooth' : 'auto' });
  }

  function renderEditor({ animate = false, keepFocus = false } = {}) {
    const step = selectedStep();
    const active = keepFocus && editor.contains(document.activeElement) ? document.activeElement.dataset.tool || document.activeElement.name : null;
    if (!step) {
      editor.replaceChildren(el('p', { class: 'jb-editor__none', text: 'Choose a step on the route to edit it.' }));
      return;
    }
    const index = steps.indexOf(step);
    const n = index + 1;

    const tools = editable ? el('div', { class: 'jb-editor__tools', role: 'group', 'aria-label': 'Step actions' }, [
      tool('up', 'Move up', () => move(step.key, -1, { focus: 'tool' }), index === 0),
      tool('down', 'Move down', () => move(step.key, 1, { focus: 'tool' }), index === steps.length - 1),
      tool('copy', 'Duplicate', () => duplicate(step.key), steps.length >= LIMITS.maxSteps),
      tool('trash', 'Delete', () => remove(step.key), steps.length <= LIMITS.minSteps),
    ]) : null;

    const title = input({ name: 'title', maxlength: String(LIMITS.title), autocomplete: 'off', value: step.title, required: '' });
    const desc = el('textarea', { name: 'description', maxlength: String(LIMITS.description), rows: '4' });
    desc.value = step.description;
    const url = el('input', { type: 'url', name: 'resource_url', inputmode: 'url', maxlength: String(LIMITS.url), autocomplete: 'off', spellcheck: 'false', placeholder: 'https://', value: step.resource_url });
    const label = input({ name: 'resource_label', maxlength: String(LIMITS.label), autocomplete: 'off', value: step.resource_label, placeholder: 'For example: VTU model question paper (PDF)' });

    const titleCnt = counter(title, LIMITS.title);
    const descCnt = counter(desc, LIMITS.description);

    // Kind: seven radio chips.
    const kinds = el('fieldset', { class: 'jb-kinds' }, [
      el('legend', { class: 'fld__label mono', text: 'Kind of step' }),
      el('div', { class: 'jb-kinds__list' }, KINDS.map((k) => {
        const radio = el('input', { type: 'radio', name: 'kind', value: k, id: `${uid}-kind-${k}`, class: 'jb-kind__input', 'aria-describedby': `${uid}-kind-hint` });
        radio.checked = step.kind === k;
        radio.addEventListener('change', () => {
          step.kind = k;
          kindHint.textContent = KIND_HINT[k];
          urlHint();
          if (step.errors.resource_url && k === 'meet') clearError(step, 'resource_url', url);
          refreshStation(step);
          changed();
        });
        return el('label', { class: 'jb-kind', for: radio.id }, [radio, el('span', { class: 'jb-kind__chip' }, [kindIcon(k), el('span', { text: KIND_LABEL[k] })])]);
      })),
    ]);
    const kindHint = el('p', { class: 'fld__hint', id: `${uid}-kind-hint`, text: KIND_HINT[step.kind] });
    kinds.append(kindHint);

    // The "open link" test: a real link, enabled only for an http(s) URL.
    const test = el('a', { class: 'jb-test btn btn--sm btn--ghost', target: '_blank', rel: 'noopener noreferrer' }, [jbIcon('external'), el('span', { text: 'Open link' }), el('span', { class: 'sr-only', text: ' (opens in a new tab)' })]);
    function syncTest() {
      const safe = safeUrl(url.value);
      if (safe) {
        test.href = safe;
        test.removeAttribute('aria-disabled');
        test.tabIndex = 0;
      } else {
        test.removeAttribute('href');
        test.setAttribute('aria-disabled', 'true');
        test.tabIndex = -1;
      }
    }
    syncTest();

    const urlField = field('Resource link', url, { hint: ' ', optional: step.kind === 'meet' });
    const hintNode = urlField.querySelector('.fld__hint');
    function urlHint() {
      hintNode.textContent = step.kind === 'meet'
        ? 'A meeting needs no link. Say where and when in "What to do".'
        : step.file
          ? 'Optional, because a file is attached.'
          : 'An http:// or https:// link students open for this step.';
      const opt = urlField.querySelector('.fld__opt');
      if (step.kind === 'meet' || step.file) {
        if (!opt) urlField.querySelector('.fld__label').append(el('span', { class: 'fld__opt', text: ' (optional)' }));
      } else if (opt) opt.remove();
    }
    urlHint();
    urlField.querySelector('.fld__box').classList.add('jb-url-box');
    urlField.querySelector('.fld__box').append(test);

    // A file instead of (or as well as) a link.
    const fileBox = el('div', { class: 'jb-file' });
    function renderFile() {
      if (step.file) {
        const remove = el('button', { type: 'button', class: 'jb-chip-btn' }, [icon('close'), el('span', { text: 'Remove file' })]);
        remove.addEventListener('click', () => {
          step.file = null;
          renderFile();
          urlHint();
          refreshStation(step);
          changed();
          announce(live, 'File removed from this step.');
        });
        const id = Number(step.file.id);
        fileBox.replaceChildren(el('div', { class: 'jb-file__chip' }, [
          icon('file'),
          el('a', { href: `/api/files/${id}`, download: '', class: 'jb-file__name', text: step.file.name }),
          el('span', { class: 'jb-file__size mono', text: formatBytes(step.file.size) }),
          editable ? remove : null,
        ]));
        return;
      }
      if (!editable) {
        fileBox.replaceChildren();
        return;
      }
      const picker = el('input', { type: 'file', class: 'sr-only', accept: FILE_TYPES.join(','), id: `${uid}-file`, tabindex: '-1' });
      const choose = el('button', { type: 'button', class: 'jb-chip-btn' }, [icon('upload'), el('span', { text: 'Attach a file instead' })]);
      const note = el('span', { class: 'jb-file__note', 'aria-live': 'polite', text: `${FILE_TYPES_TEXT}, up to 4 MB` });
      const bar = el('span', { class: 'jb-file__bar', hidden: '' }, el('span', { class: 'jb-file__fill' }));
      choose.addEventListener('click', () => picker.click());
      picker.addEventListener('change', async () => {
        const file = picker.files && picker.files[0];
        // Cleared at once, so picking the same file again (after an error) still works.
        picker.value = '';
        if (!file) return;
        const lower = file.name.toLowerCase();
        if (!FILE_TYPES.some((ext) => lower.endsWith(ext))) {
          note.textContent = `${file.name} is not an allowed file. Use ${FILE_TYPES_TEXT}.`;
          note.dataset.error = 'true';
          return;
        }
        if (file.size > LIMITS.fileBytes) {
          note.textContent = `${file.name} is ${formatBytes(file.size)}. The limit is 4 MB.`;
          note.dataset.error = 'true';
          return;
        }
        choose.disabled = true;
        choose.classList.add('is-working');
        bar.hidden = false;
        const fill = bar.firstChild;
        fill.style.transform = 'scaleX(0)';
        note.dataset.error = 'false';
        note.textContent = `Uploading ${file.name}`;
        try {
          const answer = await api.uploadFile(ctx.classroom.id, file, (ratio) => {
            fill.style.transform = `scaleX(${ratio})`;
          });
          step.file = answer.file;
          if (step.errors.resource_url) clearError(step, 'resource_url', url);
          renderFile();
          urlHint();
          refreshStation(step);
          changed();
          announce(live, `${answer.file.name} attached. Save to keep it.`);
        } catch (error) {
          choose.disabled = false;
          choose.classList.remove('is-working');
          bar.hidden = true;
          note.dataset.error = 'true';
          note.textContent = error.code === 'storage_full'
            ? error.message
            : error.status === 413
              ? `${file.name} is too large. The limit is 4 MB.`
            : describeError(error, 'The file did not upload. Try again.');
        }
      });
      fileBox.replaceChildren(el('div', { class: 'jb-file__pick' }, [choose, picker, bar, note]));
    }
    renderFile();

    const body = el('fieldset', { class: 'jb-editor__fields' }, [
      field('Title', title),
      field('What to do', desc, { optional: true, hint: 'Say what to do and how the student knows the step is done.' }),
      kinds,
      el('div', { class: 'jb-editor__resource' }, [
        urlField,
        field('Button text', label, { optional: true, hint: 'What the button says. Leave it empty to show the site name.' }),
        fileBox,
      ]),
    ]);
    title.closest('.fld').querySelector('.fld__label').append(titleCnt.node);
    desc.closest('.fld').querySelector('.fld__label').append(descCnt.node);
    if (!editable) body.disabled = true;

    const progressNote = step.origPos ? reachedNote(step) : null;
    editor.replaceChildren(...[
      el('header', { class: 'jb-editor__head' }, [
        el('div', {}, [
          el('p', { class: 'mono jb-editor__kicker', text: `Step ${n} of ${steps.length}${step.id ? '' : ' · new'}` }),
          el('h2', { class: 'jb-editor__title', id: `${uid}-editor-title`, text: editable ? `Edit step ${n}` : `Step ${n}` }),
        ]),
        tools,
      ]),
      progressNote,
      body,
    ].filter(Boolean));

    // Typing updates the draft and the station at once.
    title.addEventListener('input', () => {
      step.title = title.value;
      if (title.value.trim()) clearError(step, 'title', title);
      refreshStation(step);
      changed();
    });
    desc.addEventListener('input', () => {
      step.description = desc.value;
      clearError(step, 'description', desc);
      changed();
    });
    url.addEventListener('input', () => {
      step.resource_url = url.value;
      syncTest();
      if (!url.value.trim() || safeUrl(url.value)) clearError(step, 'resource_url', url);
      refreshStation(step);
      changed();
    });
    url.addEventListener('blur', () => {
      const message = urlProblem(step);
      if (message && url.value.trim()) setError(step, 'resource_url', message, url);
    });
    label.addEventListener('input', () => {
      step.resource_label = label.value;
      clearError(step, 'resource_label', label);
      refreshStation(step);
      changed();
    });

    // Show the errors this step already has (from Save or from the server).
    for (const [name, message] of Object.entries(step.errors)) {
      const control = editor.querySelector(`[name="${name}"]`) || (name === 'file_id' ? url : null);
      if (control) setFieldError(control, message);
    }

    if (keepFocus && active) {
      const again = editor.querySelector(`[data-tool="${active}"]`) || editor.querySelector(`[name="${active}"]`);
      if (again && !again.disabled) again.focus({ preventScroll: true });
      else {
        const fallback = editor.querySelector('[data-tool]:not([disabled])');
        if (fallback) fallback.focus({ preventScroll: true });
      }
    }
    if (animate && motionOK) {
      gsap.fromTo(editor.children, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.5, ease: 'expo.out', stagger: 0.04, clearProps: 'transform,opacity' });
    }
  }

  function tool(name, text, onClick, disabled) {
    const b = el('button', { type: 'button', class: 'jb-tool', data: { tool: name } }, [jbIcon(name), el('span', { text })]);
    b.disabled = Boolean(disabled);
    b.addEventListener('click', onClick);
    return b;
  }

  /** How many students have finished this saved step (steps are finished in order). */
  function reachedCount(step) {
    if (!step.origPos) return 0;
    return (server.assignments || []).filter((a) => a.done >= step.origPos).length;
  }
  function reachedNote(step) {
    const n = reachedCount(step);
    if (!n) return null;
    return el('p', { class: 'jb-editor__reached' }, [icon('info'), el('span', { text: `${n} ${n === 1 ? 'student has' : 'students have'} finished this step. Changing it keeps their progress; deleting it removes it.` })]);
  }

  function refreshStation(step) {
    const index = steps.indexOf(step);
    if (index >= 0) fillStation(step, index);
  }

  function setError(step, name, message, control) {
    step.errors[name] = message;
    if (control) setFieldError(control, message);
    refreshStation(step);
  }
  function clearError(step, name, control) {
    if (!step.errors[name]) return;
    delete step.errors[name];
    if (control) setFieldError(control, '');
    refreshStation(step);
  }

  // ---------- Add, duplicate, delete ----------

  listen(addButton, 'click', () => {
    if (steps.length >= LIMITS.maxSteps) return;
    const step = EMPTY_STEP();
    steps.push(step);
    selected = step.key;
    renderRoute();
    renderEditor({ animate: true });
    const li = nodes.get(step.key);
    if (motionOK) gsap.fromTo(li, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.6, ease: 'expo.out', clearProps: 'transform,opacity' });
    changed();
    announce(live, `Step ${steps.length} added.`);
    focusFirstField();
  });

  function duplicate(key) {
    const index = steps.findIndex((s) => s.key === key);
    if (index < 0 || steps.length >= LIMITS.maxSteps) return;
    const source = steps[index];
    const copy = { ...source, key: newKey(), id: null, origPos: null, errors: {} };
    flip(() => {
      steps.splice(index + 1, 0, copy);
      selected = copy.key;
      renderRoute();
      renderEditor({ animate: true });
    });
    const li = nodes.get(copy.key);
    if (motionOK) gsap.fromTo(li, { opacity: 0, x: -16 }, { opacity: 1, x: 0, duration: 0.6, ease: 'expo.out', clearProps: 'transform,opacity' });
    changed();
    announce(live, `Step ${index + 1} duplicated as step ${index + 2}.`);
    const t = editor.querySelector('[data-tool="copy"]');
    if (t && !t.disabled) t.focus({ preventScroll: true });
  }

  async function remove(key) {
    const index = steps.findIndex((s) => s.key === key);
    if (index < 0 || steps.length <= LIMITS.minSteps) return;
    const step = steps[index];
    const reached = reachedCount(step);
    if (reached) {
      const ok = await confirmDialog({
        title: `Delete step ${index + 1}?`,
        text: `${reached} ${reached === 1 ? 'student has' : 'students have'} already finished "${step.title.trim() || 'this step'}". When you save, the step and their progress on it are removed. Their other steps stay done.`,
        confirmLabel: 'Delete step',
        danger: true,
      });
      if (!ok || destroyed) return;
    }
    const li = nodes.get(key);
    const after = () => {
      flip(() => {
        steps.splice(steps.indexOf(step), 1);
        const next = steps[Math.min(index, steps.length - 1)];
        selected = next ? next.key : null;
        renderRoute();
        renderEditor({ keepFocus: false });
      });
      changed();
      announce(live, `Step ${index + 1} deleted. ${steps.length} ${steps.length === 1 ? 'step' : 'steps'} left. Save to keep this, or discard to undo.`);
      const target = editor.querySelector('[data-tool="trash"]:not([disabled])') || editor.querySelector('[data-tool]:not([disabled])') || editor;
      target.focus({ preventScroll: true });
    };
    if (motionOK && li) gsap.to(li, { opacity: 0, x: -20, duration: 0.22, ease: 'power2.in', onComplete: after });
    else after();
  }

  // ---------- Dirty state, stash ----------

  function computeDirty() {
    const a = JSON.stringify({ m: sigMeta(meta), s: steps.map(sigStep) });
    const b = JSON.stringify({ m: sigMeta(original.meta), s: original.steps.map(sigStep) });
    return a !== b;
  }

  let stashTimer = 0;
  function changed() {
    const was = dirty;
    dirty = computeDirty();
    renderSavebar();
    if (was !== dirty && onDirty) onDirty(dirty);
    clearTimeout(stashTimer);
    stashTimer = setTimeout(stash, 400);
  }

  function stash() {
    try {
      if (!dirty || !editable) {
        sessionStorage.removeItem(stashKey);
        return;
      }
      sessionStorage.setItem(stashKey, JSON.stringify({
        at: Date.now(),
        base: JSON.stringify({ m: sigMeta(original.meta), s: original.steps.map(sigStep) }),
        meta,
        steps: steps.map(({ errors, key, ...rest }) => rest),
      }));
    } catch {
      // Storage full or blocked: the in-page draft is still there.
    }
  }

  function readStash() {
    try {
      const raw = sessionStorage.getItem(stashKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  // ---------- Save bar ----------

  const saveButton = el('button', { type: 'button', class: 'btn btn--sm btn--primary jb-save' }, [icon('check'), el('span', { 'data-label': '', text: 'Save journey' })]);
  const discardButton = el('button', { type: 'button', class: 'btn btn--sm btn--ghost' }, el('span', { 'data-label': '', text: 'Discard changes' }));
  const saveText = el('p', { class: 'jb-savebar__text', 'aria-live': 'polite' });
  const savebar = el('div', { class: 'jb-savebar', data: { state: 'clean' } }, [
    el('span', { class: 'jb-savebar__dot', 'aria-hidden': 'true' }),
    saveText,
    el('div', { class: 'jb-savebar__actions' }, [discardButton, saveButton]),
  ]);
  let lastSaved = null;
  let savedTimer = 0;

  function renderSavebar() {
    const state = saving ? 'saving' : dirty ? 'dirty' : 'clean';
    savebar.dataset.state = state;
    // The bar shows while there is something to save, and for a moment after a save.
    clearTimeout(savedTimer);
    if (state === 'clean' && lastSaved && Date.now() - lastSaved.getTime() < 2500) {
      savebar.dataset.show = 'true';
      savedTimer = setTimeout(() => {
        if (savebar.dataset.state === 'clean') savebar.dataset.show = 'false';
      }, 2600);
    } else savebar.dataset.show = String(state !== 'clean');
    saveText.textContent = state === 'saving'
      ? 'Saving'
      : state === 'dirty'
        ? 'Unsaved changes'
        : lastSaved ? `Saved at ${new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(lastSaved)}` : 'All changes saved';
    saveButton.disabled = !dirty || saving;
    discardButton.hidden = !dirty || saving;
  }

  listen(saveButton, 'click', () => save());
  listen(discardButton, 'click', async () => {
    const ok = await confirmDialog({ title: 'Discard your changes?', text: 'The journey goes back to how it was last saved.', confirmLabel: 'Discard changes', danger: true });
    if (ok) discard();
  });
  listen(root, 'keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (dirty) save();
    }
  });
  listen(window, 'beforeunload', (event) => {
    if (dirty) {
      stash();
      event.preventDefault();
      event.returnValue = '';
    }
  });

  // ---------- Validate and save ----------

  function urlProblem(step) {
    const raw = step.resource_url.trim();
    if (raw && raw.length > LIMITS.url) return `A link can be at most ${LIMITS.url} characters.`;
    if (raw && !safeUrl(raw)) return URL_MESSAGE;
    if (!raw && !step.file && step.kind !== 'meet') return 'Add a link (or a file) students can open. Only a Meet step can go without one.';
    return '';
  }

  function isNewOrChanged(step) {
    if (!step.id) return true;
    const before = original.steps.find((s) => s.id === step.id);
    return !before || JSON.stringify(sigStep(before)) !== JSON.stringify(sigStep(step));
  }

  function validate() {
    let first = null;
    const bad = [];
    for (const [i, step] of steps.entries()) {
      const errors = {};
      if (!step.title.trim()) errors.title = 'Give the step a title.';
      else if (step.title.trim().length > LIMITS.title) errors.title = `At most ${LIMITS.title} characters.`;
      if (step.description.length > LIMITS.description) errors.description = `At most ${LIMITS.description} characters.`;
      if (!KINDS.includes(step.kind)) errors.kind = 'Choose a kind of step.';
      const u = urlProblem(step);
      // A step saved earlier without a link is only flagged on the route; a new or edited step
      // must have something to open (or be a Meet step).
      const missingOnly = u && !step.resource_url.trim();
      if (u && (!missingOnly || isNewOrChanged(step))) errors.resource_url = u;
      if (step.resource_label.length > LIMITS.label) errors.resource_label = `At most ${LIMITS.label} characters.`;
      step.errors = errors;
      if (Object.keys(errors).length) {
        bad.push(i + 1);
        if (!first) first = { step, field: Object.keys(errors)[0] };
      }
    }
    const metaErrors = {};
    if (!meta.title.trim()) metaErrors.title = 'Give the journey a title.';
    if (meta.description.length > LIMITS.description) metaErrors.description = `At most ${LIMITS.description} characters.`;
    return { bad, first, metaErrors };
  }

  function showStepErrors(bad, first) {
    renderRoute();
    if (first) {
      selected = first.step.key;
      renderRoute();
      renderEditor();
      const control = editor.querySelector(`[name="${first.field}"]`) || editor.querySelector('input[name="title"]');
      if (control) {
        control.focus({ preventScroll: true });
        control.scrollIntoView({ block: 'center', behavior: motionOK ? 'smooth' : 'auto' });
      }
    }
    const words = bad.length === 1 ? `Step ${bad[0]} needs a fix` : `Steps ${bad.slice(0, -1).join(', ')} and ${bad[bad.length - 1]} need a fix`;
    alert.show(`${words} before you can save. The fields are marked.`);
  }

  async function save() {
    if (!editable || saving || !dirty) return false;
    alert.clear();
    const { bad, first, metaErrors } = validate();
    for (const [name, message] of Object.entries({ title: '', description: '', ...metaErrors })) {
      setFieldError(metaForm.elements.namedItem(name), message);
    }
    if (Object.keys(metaErrors).length) {
      renderRoute();
      renderEditor();
      const control = metaForm.elements.namedItem(Object.keys(metaErrors)[0]);
      control.focus();
      alert.show('The journey needs a title before you can save.');
      return false;
    }
    if (bad.length) {
      showStepErrors(bad, first);
      return false;
    }
    if (steps.length < LIMITS.minSteps) {
      alert.show('A journey needs at least one step.');
      return false;
    }

    const metaChanged = JSON.stringify(sigMeta(meta)) !== JSON.stringify(sigMeta(original.meta));
    const stepsChanged = JSON.stringify(steps.map(sigStep)) !== JSON.stringify(original.steps.map(sigStep));
    saving = true;
    renderSavebar();
    saveButton.classList.add('is-working');
    let ok = true;
    let latest = null;
    try {
      if (stepsChanged) {
        const payload = steps.map((s) => ({
          ...(s.id ? { id: s.id } : {}),
          title: s.title.trim(),
          description: s.description.trim(),
          kind: s.kind,
          resource_url: s.resource_url.trim(),
          resource_label: s.resource_label.trim(),
          ...(s.file ? { file_id: s.file.id } : {}),
        }));
        const answer = await api.putSteps(detail.id, payload);
        latest = answer.journey;
        // The answer has the steps in the order sent: take their ids and positions.
        latest.steps.forEach((s, i) => {
          if (!steps[i]) return;
          steps[i].id = s.id;
          steps[i].origPos = i + 1;
          steps[i].file = s.file || null;
          steps[i].errors = {};
        });
        original.steps = steps.map((s) => ({ ...s, errors: {} }));
      }
      if (metaChanged) {
        const body = { title: meta.title.trim(), description: meta.description.trim() };
        if (!isAuto) body.area = meta.area || '';
        const answer = await api.patchJourney(detail.id, body);
        latest = answer.journey;
        original.meta = { title: latest.title, area: latest.area || '', description: latest.description || '' };
        meta = { ...original.meta };
      }
    } catch (error) {
      ok = false;
      handleSaveError(error);
    }
    saving = false;
    saveButton.classList.remove('is-working');
    if (latest) {
      server = latest;
      if (onSaved) onSaved(latest);
    }
    const was = dirty;
    dirty = computeDirty();
    if (was !== dirty && onDirty) onDirty(dirty);
    renderSavebar();
    if (ok) {
      lastSaved = new Date();
      renderSavebar();
      fillMeta();
      renderRoute();
      renderEditor({ keepFocus: true });
      stash();
      toast('Journey saved. Students see the new version now.', { kind: 'ok' });
      announce(live, 'Journey saved.');
      ctx.emit('journeys:changed', { journeyId: detail.id, reason: 'saved' });
    }
    return ok;
  }

  function handleSaveError(error) {
    if (error.status === 403) {
      setReadOnly(describeError(error, 'You cannot change this journey.'));
      alert.show(`${describeError(error, 'You cannot change this journey.')} Your changes are not saved.`);
      return;
    }
    if (error.status === 404) {
      alert.show('This journey no longer exists. Someone may have deleted it.');
      if (onGone) onGone();
      return;
    }
    if (error.fields) {
      const bad = new Set();
      let first = null;
      const general = [];
      for (const [key, message] of Object.entries(error.fields)) {
        const where = parseStepField(key);
        if (where && where.field && steps[where.index]) {
          const step = steps[where.index];
          const name = where.field === 'file_id' ? 'resource_url' : where.field;
          step.errors[name] = String(message);
          bad.add(where.index + 1);
          if (!first) first = { step, field: name };
        } else if (['title', 'area', 'description'].includes(key)) {
          setFieldError(metaForm.elements.namedItem(key), String(message));
          general.push(`${key === 'title' ? 'Title' : key === 'area' ? 'Subject area' : 'Description'}: ${message}`);
        } else {
          general.push(String(message));
        }
      }
      if (bad.size) showStepErrors(Array.from(bad).sort((a, b) => a - b), first);
      if (general.length) alert.show(`${error.message} ${general.join(' ')}`.trim());
      return;
    }
    alert.show(describeError(error, 'The journey was not saved. Try again.'));
    toast('The journey was not saved.', { kind: 'error' });
  }

  function discard() {
    meta = { ...original.meta };
    steps = original.steps.map((s) => ({ ...s, errors: {} }));
    if (!steps.length && editable) steps.push(EMPTY_STEP());
    if (!steps.some((s) => s.key === selected)) selected = steps[0] ? steps[0].key : null;
    alert.clear();
    for (const name of ['title', 'description']) setFieldError(metaForm.elements.namedItem(name), '');
    fillMeta();
    renderRoute();
    renderEditor();
    changed();
    if (onMeta) onMeta({ ...meta });
    announce(live, 'Changes discarded.');
  }

  function setReadOnly(why) {
    editable = false;
    reason = why;
    metaFields.disabled = true;
    addButton.remove();
    for (const li of nodes.values()) {
      const grip = li.querySelector('.jb-station__grip');
      if (grip) grip.remove();
    }
    savebar.hidden = true;
    renderReadOnly();
    renderEditor();
  }

  // ---------- Banners ----------

  const banners = el('div', { class: 'jb-banners' });
  function renderReadOnly() {
    const existing = banners.querySelector('.jb-banner--lock');
    if (existing) existing.remove();
    if (editable) return;
    banners.prepend(el('div', { class: 'jb-banner jb-banner--lock', role: 'note' }, [
      icon('lock'),
      el('p', {}, [el('strong', { text: 'Read only. ' }), el('span', { text: reason || 'You cannot change this journey.' })]),
    ]));
  }

  function offerRestore() {
    const saved = readStash();
    if (!saved || !editable) return;
    const current = JSON.stringify({ m: sigMeta(original.meta), s: original.steps.map(sigStep) });
    const theirs = JSON.stringify({ m: sigMeta(saved.meta), s: (saved.steps || []).map((s) => sigStep({ ...s, title: s.title || '', description: s.description || '', resource_url: s.resource_url || '', resource_label: s.resource_label || '' })) });
    if (theirs === current) {
      sessionStorage.removeItem(stashKey);
      return;
    }
    const changedSince = saved.base !== current;
    const restore = el('button', { type: 'button', class: 'btn btn--sm btn--primary' }, el('span', { text: 'Restore my changes' }));
    const drop = el('button', { type: 'button', class: 'btn btn--sm btn--ghost' }, el('span', { text: 'Discard them' }));
    const node = el('div', { class: 'jb-banner jb-banner--restore', role: 'status' }, [
      icon('info'),
      el('p', { text: `You left unsaved changes here at ${formatDate(new Date(saved.at), { time: true })}.${changedSince ? ' The journey was saved by someone since then; restoring and saving replaces that version.' : ''}` }),
      el('div', { class: 'jb-banner__actions' }, [restore, drop]),
    ]);
    restore.addEventListener('click', () => {
      meta = { title: saved.meta.title || '', area: saved.meta.area || '', description: saved.meta.description || '' };
      const ids = new Set(original.steps.map((s) => s.id));
      steps = (saved.steps || []).map((s) => ({
        ...EMPTY_STEP(), ...s, id: s.id && ids.has(s.id) ? s.id : null,
        origPos: s.id && ids.has(s.id) ? original.steps.find((o) => o.id === s.id).origPos : null, errors: {},
      }));
      if (!steps.length) steps.push(EMPTY_STEP());
      selected = steps[0].key;
      fillMeta();
      renderRoute();
      renderEditor();
      changed();
      if (onMeta) onMeta({ ...meta });
      node.remove();
      announce(live, 'Your unsaved changes are back. Save to keep them.');
      saveButton.focus();
    });
    drop.addEventListener('click', () => {
      sessionStorage.removeItem(stashKey);
      node.remove();
      announce(live, 'Old changes discarded.');
    });
    banners.append(node);
  }

  // ---------- Edit / preview ----------

  const bodyNode = el('div', { class: 'jb-builder__body' });
  const editView = el('div', { class: 'jb-builder__grid' }, [
    el('div', { class: 'jb-builder__main' }, [
      metaForm,
      el('section', { class: 'jb-route-wrap', 'aria-labelledby': `${uid}-route-title` }, [
        el('div', { class: 'jb-route-wrap__head' }, [
          el('h2', { class: 'jb-sub', id: `${uid}-route-title`, text: 'The route' }),
          el('p', { class: 'jb-route-wrap__hint', id: `${uid}-grip-help`, text: editable
            ? 'Choose a step to edit it. Drag a step by its handle, or focus the handle and press the up and down arrow keys.'
            : 'Choose a step to see it.' }),
        ]),
        route,
      ]),
    ]),
    editorSlot,
  ]);

  const modeSwitch = attachedSegmented({
    label: 'View', name: `${uid}-mode`, value: 'edit',
    options: [{ value: 'edit', label: editable ? 'Edit' : 'Steps' }, { value: 'preview', label: 'Preview as student' }],
    onChange: (value) => {
      mode = value;
      showMode(true);
    },
  });

  function showMode(animate) {
    if (mode === 'preview') {
      const by = ctx.user && (ctx.user.display_name || ctx.user.username);
      const node = journeyPreview({ title: meta.title, description: meta.description, area: meta.area, by: detail.source === 'auto' ? 'StudyPath' : by, steps });
      bodyNode.replaceChildren(node);
      if (animate && motionOK) gsap.fromTo(node, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.6, ease: 'expo.out', clearProps: 'transform,opacity' });
      announce(live, 'Showing the journey as a student sees it.');
    } else {
      bodyNode.replaceChildren(editView);
      renderRoute();
      drawnLength = 0; // draw the route again when coming back
      schedulePath();
      if (animate && motionOK) gsap.fromTo(editView, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.6, ease: 'expo.out', clearProps: 'transform,opacity' });
    }
  }

  const node = el('div', { class: 'jb-builder' }, [
    el('div', { class: 'jb-builder__bar' }, modeSwitch.node),
    banners,
    alert.node,
    bodyNode,
    editable ? savebar : null,
    live,
  ]);
  root.replaceChildren(node);

  if (!editable) {
    metaFields.disabled = true;
    renderReadOnly();
  }
  fillMeta();
  showMode(false);
  renderEditor();
  renderSavebar();
  offerRestore();
  dirty = computeDirty();
  renderSavebar();
  if (dirty && onDirty) onDirty(true);

  return {
    get dirty() {
      return dirty;
    },
    /** Call when the builder is put on screen (the kit's segmented control measures itself then). */
    shown() {
      modeSwitch.refresh();
      schedulePath();
    },
    save,
    discard,
    stash,
    /** Ask before leaving with unsaved edits. Resolves true when it is fine to leave. */
    async confirmLeave() {
      if (!dirty) return true;
      const ok = await confirmDialog({
        title: 'Leave without saving?',
        text: 'Your changes to this journey are not saved. They stay in this browser tab, and you can restore them when you come back.',
        confirmLabel: 'Leave without saving',
        cancelLabel: 'Keep editing',
        danger: true,
      });
      if (ok) stash();
      return ok;
    },
    /** New server data (after assigning, unassigning or a refresh). The draft is kept. */
    setDetail(next) {
      server = next;
      if (!dirty) {
        original = { meta: { title: next.title, area: next.area || '', description: next.description || '' }, steps: next.steps.map(fromServer) };
        const keepIndex = Math.max(0, steps.findIndex((s) => s.key === selected));
        meta = { ...original.meta };
        steps = original.steps.map((s) => ({ ...s, errors: {} }));
        if (!steps.length && editable) steps.push(EMPTY_STEP());
        selected = steps[Math.min(keepIndex, steps.length - 1)] ? steps[Math.min(keepIndex, steps.length - 1)].key : null;
        fillMeta();
        if (mode === 'edit') {
          renderRoute();
          renderEditor();
        }
      }
    },
    destroy() {
      destroyed = true;
      if (dirty) stash();
      clearTimeout(stashTimer);
      cancelAnimationFrame(pathFrame);
      clearTimeout(savedTimer);
      if (drag) {
        drag.detach();
        drag = null;
      }
      if (gsap) gsap.killTweensOf([revealPath, ...nodes.values(), editor, ...editor.children]);
      for (const fn of cleanups) fn();
    },
  };
}
