// The journey map: a winding route with one station per step.
//
// The stations are an ordered list of real buttons (DOM order = step order) laid over an SVG route
// that is decoration only. On wide screens the route runs left to right through a camera window
// (the track moves with a transform; drag, horizontal wheel and keyboard focus pan it). Below 700 px
// the route runs top to bottom in the page flow.
//
// Everything is measured once per layout (ResizeObserver) and sampled into lookup tables, so the
// per-frame code only interpolates numbers and writes transforms and stroke-dashoffset.
//
//   const map = createMap(journey, { onActivate: (index) => ..., onFocusStation: (index) => ... });
//   container.append(map.node);
//   await map.advance(nextSteps, completedIndex);   // the celebration after a step is done
//   await map.finale();

import { gsap, el } from '../core/env.js';
import { icon, svgEl } from '../app/icons.js';
import { motionOK, EASE } from '../app/motion.js';
import { STEP_KIND_LABEL } from '../app/format.js';
import { burst, shockwave } from './celebrate.js';
import { pad2, xicon } from './util.js';

const SAMPLES = 48;
const VERTICAL_QUERY = '(max-width: 700px)';
let uid = 0;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fx = (v) => Math.round(v * 10) / 10;

export const kindLabel = (kind) => STEP_KIND_LABEL[kind] || 'Step';

/** "Current step" / "Done" / "Locked" as words: the state is never shown by colour alone. */
export function statusWord(status) {
  if (status === 'done') return 'Done';
  if (status === 'current') return 'You are here';
  return 'Locked';
}

export function currentIndex(steps) {
  return steps.findIndex((s) => s.status === 'current');
}

export function allDone(steps) {
  return steps.length > 0 && steps.every((s) => s.status === 'done');
}

export function createMap(journey, { onActivate, onFocusStation } = {}) {
  const id = `jmap-${(uid += 1)}`;
  let steps = journey.steps.slice();
  const n = steps.length;
  const query = window.matchMedia(VERTICAL_QUERY);

  // ---------- DOM
  const viewport = el('div', { class: 'map', data: { mode: query.matches ? 'vertical' : 'horizontal' } });
  const track = el('div', { class: 'map__track' });
  const stop1 = svgEl('stop', { offset: '0', class: 'map__stop map__stop--a' });
  const stop2 = svgEl('stop', { offset: '1', class: 'map__stop map__stop--b' });
  const grad = svgEl('linearGradient', { id: `${id}-g`, gradientUnits: 'userSpaceOnUse' }, [stop1, stop2]);
  const maskPath = svgEl('path', { class: 'map__mask-path' });
  const mask = svgEl('mask', { id: `${id}-m`, maskUnits: 'userSpaceOnUse' }, [maskPath]);
  const routePath = svgEl('path', { class: 'map__route', mask: `url(#${id}-m)` });
  const glowPath = svgEl('path', { class: 'map__glow', stroke: `url(#${id}-g)` });
  const litPath = svgEl('path', { class: 'map__lit', stroke: `url(#${id}-g)` });
  const cometPath = svgEl('path', { class: 'map__comet' });
  const svg = svgEl('svg', { class: 'map__svg', 'aria-hidden': 'true', focusable: 'false' }, [
    svgEl('defs', {}, [grad, mask]), routePath, glowPath, litPath, cometPath,
  ]);

  const flagStart = el('div', { class: 'map__flag map__flag--start', 'aria-hidden': 'true' }, [
    el('span', { class: 'map__flag-dot' }), el('span', { class: 'mono map__flag-text', text: 'Start' }),
  ]);
  const flagFinish = el('div', { class: 'map__flag map__flag--finish', 'aria-hidden': 'true' }, [
    el('span', { class: 'map__flag-icon' }, xicon('flag')), el('span', { class: 'mono map__flag-text', text: 'Finish' }),
  ]);

  const halo1 = el('span', { class: 'map__halo' });
  const halo2 = el('span', { class: 'map__halo' });
  const traveller = el('div', { class: 'map__traveller', 'aria-hidden': 'true' }, [
    el('span', { class: 'map__aura' }), halo1, halo2, el('span', { class: 'map__orb' }),
  ]);

  const items = steps.map((step, i) => buildStation(step, i));
  const list = el('ol', { class: 'map__stations', 'aria-label': `Steps of ${journey.title || 'this journey'}` }, items.map((item) => item.li));
  const effects = el('div', { class: 'map__fx', 'aria-hidden': 'true' });
  track.append(svg, flagStart, flagFinish, traveller, list, effects);

  const bigNum = el('span', { class: 'map__big-num' });
  const bigKicker = el('span', { class: 'mono map__big-kicker' });
  const big = el('div', { class: 'map__big', 'aria-hidden': 'true' }, [bigNum]);
  const hint = el('p', { class: 'map__hint mono', 'aria-hidden': 'true' }, 'Drag or use the arrow keys to move along the path');
  viewport.append(big, track, hint);

  // ---------- state
  let layout = null; // { vertical, W, H, width, height, r, pts, start, finish, labelW, L, cum, lens, luts }
  let selected = -1;
  let focusIndex = Math.max(0, currentIndex(steps));
  const draw = { base: 0, lit: 0 };
  const cam = { x: 0 };
  const setTrackX = gsap ? gsap.quickSetter(track, 'x', 'px') : (x) => { track.style.transform = `translateX(${x}px)`; };
  let follow = false; // the camera follows the head of the lit route while it draws
  let entered = false;
  let visible = true;
  let aliveTl = null;
  let destroyed = false;
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });

  function buildStation(step, i) {
    const num = el('span', { class: 'st__num', text: pad2(i + 1) });
    const face = el('span', { class: 'st__face' }, [num, icon('check', { className: 'st__check' })]);
    const node = el('span', { class: 'st__node', 'aria-hidden': 'true' }, [
      el('span', { class: 'st__sel' }), face, el('span', { class: 'st__lock' }, icon('lock')),
    ]);
    const kind = el('span', { class: 'st__kind mono' });
    const title = el('span', { class: 'st__title', text: step.title || `Step ${i + 1}` });
    const label = el('span', { class: 'st__label', 'aria-hidden': 'true' }, [kind, title]);
    const button = el('button', { type: 'button', class: 'st__btn', tabindex: '-1', id: `${id}-s${i}` }, [node, label]);
    const li = el('li', { class: 'st' }, button);
    const item = { li, button, node, face, label, kind, title };
    paintStation(item, step, i);
    button.addEventListener('click', (event) => {
      if (suppressClick) {
        event.preventDefault();
        return;
      }
      setFocusIndex(i);
      if (onActivate) onActivate(i);
    });
    button.addEventListener('focus', () => {
      setFocusIndex(i);
      if (layout && !layout.vertical && entered) center(i, { duration: 0.8 });
      if (onFocusStation) onFocusStation(i);
    });
    return item;
  }

  function paintStation(item, step, i) {
    const status = step.status === 'done' || step.status === 'current' ? step.status : 'locked';
    item.li.dataset.status = status;
    item.kind.textContent = `${statusWord(status)} · ${kindLabel(step.kind)}`;
    item.title.textContent = step.title || `Step ${i + 1}`;
    let state = 'Locked. Finish the step before it first.';
    if (status === 'done') state = 'Done.';
    if (status === 'current') state = 'Current step.';
    item.button.setAttribute('aria-label', `Step ${i + 1} of ${n}: ${step.title || 'Untitled'}. ${kindLabel(step.kind)}. ${state}`);
    if (status === 'current') item.button.setAttribute('aria-current', 'step');
    else item.button.removeAttribute('aria-current');
  }

  function setFocusIndex(i) {
    focusIndex = i;
    items.forEach((item, k) => {
      item.button.tabIndex = k === i ? 0 : -1;
    });
  }
  setFocusIndex(focusIndex);

  // Arrow keys move along the path; Tab leaves the list (roving tabindex).
  list.addEventListener('keydown', (event) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next = null;
    if (event.key in keys) next = clamp(focusIndex + keys[event.key], 0, n - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = n - 1;
    if (next === null) return;
    event.preventDefault();
    items[next].button.focus({ preventScroll: Boolean(layout && !layout.vertical) });
  });

  // ---------- geometry

  function computeLayout(W, H, vertical) {
    const pts = [];
    let width;
    let height;
    let r;
    let labelW;
    let start;
    let finish;
    if (!vertical) {
      r = W < 1000 ? 26 : 30;
      const lead = W < 1000 ? 140 : 190;
      const minS = W < 1000 ? 178 : 210;
      const S = n > 1 ? clamp((W - lead * 2) / (n - 1), minS, 300) : 0;
      width = lead * 2 + S * (n - 1);
      height = H;
      const mid = H * 0.5 + 4;
      const A = Math.min(H * 0.15, 66);
      for (let i = 0; i < n; i += 1) {
        const up = i % 2 === 0;
        const wobble = 0.8 + 0.2 * Math.abs(Math.sin(i * 2.17 + 0.6));
        pts.push({ x: lead + i * S, y: mid + (up ? -1 : 1) * A * wobble, side: up ? 'above' : 'below' });
      }
      labelW = n > 1 ? Math.min(2 * S - 44, 250) : 250;
      start = { x: lead - 116, y: mid + A * 0.5 };
      finish = { x: width - lead + 116, y: mid + (n % 2 === 0 ? -1 : 1) * A * 0.5 };
    } else {
      r = 24;
      const Sv = W < 380 ? 150 : 158;
      const top = 96;
      width = W;
      for (let i = 0; i < n; i += 1) {
        const left = i % 2 === 0;
        pts.push({ x: W * (left ? 0.23 : 0.77), y: top + i * Sv, side: left ? 'right' : 'left' });
      }
      labelW = Math.max(140, W * 0.77 - r - 34);
      start = { x: W * 0.5, y: 24 };
      finish = { x: W * 0.5, y: pts[n - 1].y + 110 };
      height = finish.y + 64;
    }
    return { vertical, W, H, width, height, r, pts, labelW, start, finish };
  }

  function curve(a, b, vertical) {
    if (vertical) {
      const dy = (b.y - a.y) * 0.55;
      return `C${fx(a.x)} ${fx(a.y + dy)} ${fx(b.x)} ${fx(b.y - dy)} ${fx(b.x)} ${fx(b.y)}`;
    }
    const dx = (b.x - a.x) * 0.55;
    return `C${fx(a.x + dx)} ${fx(a.y)} ${fx(b.x - dx)} ${fx(b.y)} ${fx(b.x)} ${fx(b.y)}`;
  }

  /** Build the route, measure every segment once and sample it into a lookup table. */
  function measure(geo) {
    const all = [geo.start, ...geo.pts, geo.finish];
    const segs = [];
    for (let j = 0; j < all.length - 1; j += 1) segs.push({ a: all[j], c: curve(all[j], all[j + 1], geo.vertical) });
    const d = `M${fx(geo.start.x)} ${fx(geo.start.y)} ${segs.map((s) => s.c).join(' ')}`;
    const probe = svgEl('path', { class: 'map__probe' });
    svg.append(probe);
    const lens = [];
    const luts = [];
    for (const seg of segs) {
      probe.setAttribute('d', `M${fx(seg.a.x)} ${fx(seg.a.y)} ${seg.c}`);
      const len = probe.getTotalLength();
      const lut = new Float32Array((SAMPLES + 1) * 2);
      for (let k = 0; k <= SAMPLES; k += 1) {
        const p = probe.getPointAtLength((len * k) / SAMPLES);
        lut[k * 2] = p.x;
        lut[k * 2 + 1] = p.y;
      }
      lens.push(len);
      luts.push(lut);
    }
    probe.remove();
    const cum = [0];
    for (const len of lens) cum.push(cum[cum.length - 1] + len);
    return { d, lens, luts, cum, L: cum[cum.length - 1] };
  }

  // Units along the route: 0 = Start, 1 = station 1, ..., n = station n, n + 1 = Finish.
  function lengthAt(u) {
    if (!layout) return 0;
    const j = clamp(Math.floor(u), 0, n);
    const f = clamp(u - j, 0, 1);
    return u >= n + 1 ? layout.L : layout.cum[j] + f * layout.lens[j];
  }

  function unitAtLength(len) {
    for (let j = 0; j < layout.lens.length; j += 1) {
      if (len <= layout.cum[j + 1]) return j + (len - layout.cum[j]) / (layout.lens[j] || 1);
    }
    return n + 1;
  }

  const point = { x: 0, y: 0 };
  function pointAt(u) {
    const j = clamp(Math.floor(u), 0, n);
    const f = u >= n + 1 ? 1 : clamp(u - j, 0, 1);
    const lut = layout.luts[j];
    const t = f * SAMPLES;
    const k = Math.min(SAMPLES - 1, Math.floor(t));
    const w = t - k;
    point.x = lut[k * 2] + (lut[k * 2 + 2] - lut[k * 2]) * w;
    point.y = lut[k * 2 + 1] + (lut[k * 2 + 3] - lut[k * 2 + 1]) * w;
    return point;
  }

  const unitOf = (index) => index + 1;

  function litTarget(list) {
    const c = currentIndex(list);
    if (c >= 0) return unitOf(c);
    return allDone(list) ? n + 1 : 1;
  }

  // ---------- drawing (per frame: numbers in, transforms and dash offsets out)

  let setTravX = null;
  let setTravY = null;

  function apply() {
    if (!layout) return;
    const L = layout.L;
    const base = lengthAt(draw.base);
    const lit = lengthAt(draw.lit);
    maskPath.style.strokeDashoffset = String(L - base);
    const off = String(L - lit);
    litPath.style.strokeDashoffset = off;
    glowPath.style.strokeDashoffset = off;
    const show = lit > 0.5 ? 'visible' : 'hidden';
    litPath.style.visibility = show;
    glowPath.style.visibility = show;
    const p = pointAt(draw.lit);
    setTravX(p.x);
    setTravY(p.y);
    if (follow && !layout.vertical) {
      cam.x = clampCam(layout.W / 2 - p.x);
      setTrackX(cam.x);
    }
  }

  function clampCam(x) {
    if (!layout || layout.vertical) return 0;
    if (layout.width <= layout.W) return (layout.W - layout.width) / 2;
    return clamp(x, layout.W - layout.width, 0);
  }

  const pannable = () => Boolean(layout && !layout.vertical && layout.width > layout.W);

  /** Move the camera so station i is in the middle (wide screens only). */
  function center(i, { duration = 1, ease = EASE.inOut } = {}) {
    if (!layout || layout.vertical || !layout.pts[i]) return Promise.resolve();
    return centerX(layout.pts[i].x, { duration, ease });
  }

  function centerX(x, { duration = 1, ease = EASE.inOut } = {}) {
    if (!layout || layout.vertical) return Promise.resolve();
    const target = clampCam(layout.W / 2 - x);
    gsap.killTweensOf(cam);
    if (!motionOK || duration === 0 || Math.abs(target - cam.x) < 1) {
      cam.x = target;
      setTrackX(cam.x);
      return Promise.resolve();
    }
    return gsap.to(cam, { x: target, duration, ease, onUpdate: () => setTrackX(cam.x) }).then(() => {});
  }

  /** Phones: bring station i into view by scrolling the page (measured once, now). */
  function scrollToStation(i, { smooth = motionOK, onlyIfHidden = false } = {}) {
    if (!layout || !layout.vertical || !layout.pts[i]) return;
    const box = viewport.getBoundingClientRect();
    const at = box.top + layout.pts[i].y;
    if (onlyIfHidden && at > 90 && at < window.innerHeight * 0.72) return;
    const y = window.scrollY + box.top + layout.pts[i].y - window.innerHeight * 0.42;
    window.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
  }

  function placeAll(geo) {
    track.style.width = `${geo.width}px`;
    track.style.height = `${geo.height}px`;
    viewport.style.height = geo.vertical ? `${geo.height}px` : '';
    viewport.dataset.mode = geo.vertical ? 'vertical' : 'horizontal';
    viewport.classList.toggle('is-pannable', !geo.vertical && geo.width > geo.W);
    viewport.style.setProperty('--r', `${geo.r}px`);
    viewport.style.setProperty('--lw', `${Math.round(geo.labelW)}px`);
    svg.setAttribute('width', String(geo.width));
    svg.setAttribute('height', String(geo.height));
    svg.setAttribute('viewBox', `0 0 ${fx(geo.width)} ${fx(geo.height)}`);
    mask.setAttribute('x', '-80');
    mask.setAttribute('y', '-80');
    mask.setAttribute('width', String(geo.width + 160));
    mask.setAttribute('height', String(geo.height + 160));
    if (geo.vertical) {
      grad.setAttribute('x1', '0');
      grad.setAttribute('x2', '0');
      grad.setAttribute('y1', String(fx(geo.start.y)));
      grad.setAttribute('y2', String(fx(geo.finish.y)));
    } else {
      grad.setAttribute('y1', '0');
      grad.setAttribute('y2', '0');
      grad.setAttribute('x1', String(fx(geo.start.x)));
      grad.setAttribute('x2', String(fx(geo.finish.x)));
    }
    for (const path of [routePath, maskPath, glowPath, litPath, cometPath]) path.setAttribute('d', geo.d);
    const L = String(geo.L);
    for (const path of [maskPath, glowPath, litPath]) path.style.strokeDasharray = `${L} ${L}`;
    items.forEach((item, i) => {
      const p = geo.pts[i];
      item.li.style.transform = `translate(${fx(p.x)}px, ${fx(p.y)}px)`;
      item.li.dataset.side = p.side;
      item.button.setAttribute('aria-haspopup', geo.vertical ? 'dialog' : 'false');
    });
    flagStart.style.transform = `translate(${fx(geo.start.x)}px, ${fx(geo.start.y)}px)`;
    flagFinish.style.transform = `translate(${fx(geo.finish.x)}px, ${fx(geo.finish.y)}px)`;
    setTravX = gsap ? gsap.quickSetter(traveller, 'x', 'px') : (x) => { traveller.style.left = `${x}px`; };
    setTravY = gsap ? gsap.quickSetter(traveller, 'y', 'px') : (y) => { traveller.style.top = `${y}px`; };
  }

  function relayout(W, H) {
    const vertical = query.matches;
    const geo = computeLayout(W, H, vertical);
    layout = geo; // measure() needs the path element in the DOM, not the layout object
    Object.assign(geo, measure(geo));
    layout = geo;
    placeAll(geo);
    viewport.classList.toggle('is-complete', allDone(steps));
    updateBig(false);
  }

  // ---------- the big step number in the background

  function updateBig(animate, list = steps) {
    const c = currentIndex(list);
    const done = allDone(list);
    const text = done ? pad2(n) : pad2(c >= 0 ? c + 1 : 1);
    const kicker = done ? 'Complete' : `Step ${c >= 0 ? c + 1 : 1} of ${n}`;
    if (!animate || !motionOK || bigNum.textContent === '') {
      bigNum.textContent = text;
      bigKicker.textContent = kicker;
      return;
    }
    gsap.to(bigNum, {
      yPercent: -40, opacity: 0, duration: 0.35, ease: EASE.in,
      onComplete: () => {
        bigNum.textContent = text;
        bigKicker.textContent = kicker;
        gsap.fromTo(bigNum, { yPercent: 40, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.9, ease: EASE.out, clearProps: 'transform,opacity' });
      },
    });
  }

  // ---------- the "alive" pulse on the current station (a GSAP loop, only while visible)

  function wantAlive() {
    return motionOK && entered && visible && currentIndex(steps) >= 0;
  }

  function startAlive() {
    stopAlive();
    if (!wantAlive()) return;
    aliveTl = gsap.timeline({ repeat: -1, repeatDelay: 0.7 })
      .fromTo(halo1, { scale: 0.62, opacity: 0.75 }, { scale: 1.75, opacity: 0, duration: 1.9, ease: 'power2.out' }, 0)
      .fromTo(halo2, { scale: 0.62, opacity: 0.5 }, { scale: 1.75, opacity: 0, duration: 1.9, ease: 'power2.out' }, 0.55);
  }

  function stopAlive() {
    if (aliveTl) aliveTl.kill();
    aliveTl = null;
    if (gsap) gsap.set([halo1, halo2], { opacity: 0, scale: 0.62 });
  }

  const io = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) {
        if (!aliveTl) startAlive();
      } else stopAlive();
    }, { threshold: 0.05 })
    : null;
  if (io) io.observe(viewport);

  // ---------- entrance: the route draws itself and the view travels to where you are

  function enter() {
    entered = true;
    const target = litTarget(steps);
    const destination = selected >= 0 ? selected : Math.max(0, currentIndex(steps));
    if (!motionOK) {
      draw.base = n + 1;
      draw.lit = target;
      apply();
      center(destination, { duration: 0 });
      if (layout.vertical) requestAnimationFrame(() => scrollToStation(destination, { smooth: false, onlyIfHidden: true }));
      viewport.classList.add('is-entered');
      return;
    }
    draw.base = 0;
    draw.lit = 0;
    centerX(layout.start.x, { duration: 0 });
    apply();
    const baseDur = Math.min(2.4, 1 + n * 0.11);
    const litDur = Math.min(2.6, 0.7 + target * 0.2);
    const tl = gsap.timeline({ defaults: { ease: EASE.out } });
    tl.fromTo([flagStart, flagFinish], { opacity: 0 }, { opacity: 1, duration: 0.8 }, 0);
    tl.to(draw, { base: n + 1, duration: baseDur, ease: 'power2.inOut', onUpdate: apply }, 0.05);
    tl.fromTo(items.map((item) => item.li), { opacity: 0 }, { opacity: 1, duration: 0.6, stagger: baseDur / (n + 1) }, 0.12);
    tl.fromTo(items.map((item) => item.node), { scale: 0.3 }, { scale: 1, duration: 0.9, ease: 'back.out(2.4)', stagger: baseDur / (n + 1), clearProps: 'transform' }, 0.12);
    tl.fromTo(items.map((item) => item.label), { opacity: 0, y: (i) => (layout.pts[i].side === 'above' ? 10 : -10) }, { opacity: 1, y: 0, duration: 0.8, stagger: baseDur / (n + 1), clearProps: 'transform,opacity' }, 0.2);
    tl.fromTo(traveller, { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0.3);
    tl.add(() => {
      follow = pannable();
    }, 0.35);
    tl.to(draw, { lit: target, duration: litDur, ease: 'power3.inOut', onUpdate: apply }, 0.35);
    tl.fromTo(big, { opacity: 0 }, { opacity: 1, duration: 1.6, ease: 'power2.out', clearProps: 'opacity' }, 0.4);
    tl.add(() => {
      follow = false;
      viewport.classList.add('is-entered');
      if (destination !== target - 1) center(destination, { duration: 0.9 });
      if (layout.vertical) scrollToStation(destination, { onlyIfHidden: true });
      startAlive();
    });
  }

  // ---------- size: measure once, then again only when the box changes

  let lastW = 0;
  let lastH = 0;
  let lastMode = null;
  const ro = new ResizeObserver((entries) => {
    if (destroyed) return;
    const box = entries[entries.length - 1].contentRect;
    const W = Math.round(box.width);
    const H = Math.round(box.height);
    const mode = query.matches;
    if (!W) return;
    if (W === lastW && mode === lastMode && (mode || H === lastH)) return;
    lastW = W;
    lastH = H;
    lastMode = mode;
    relayout(W, mode ? 0 : H || 400);
    if (!entered) {
      enter();
      resolveReady();
    } else {
      gsap.killTweensOf(draw);
      follow = false;
      draw.base = n + 1;
      draw.lit = litTarget(steps);
      apply();
      center(selected >= 0 ? selected : Math.max(0, currentIndex(steps)), { duration: 0 });
    }
  });
  ro.observe(viewport);

  // ---------- panning by drag and horizontal wheel (wide screens)

  let drag = null;
  let suppressClick = false;
  viewport.addEventListener('pointerdown', (event) => {
    if (!pannable() || event.button !== 0) return;
    drag = { x0: event.clientX, cam0: cam.x, moved: false, id: event.pointerId };
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x0;
    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      drag.moved = true;
      viewport.setPointerCapture(drag.id);
      viewport.classList.add('is-dragging');
      gsap.killTweensOf(cam);
      follow = false;
    }
    cam.x = clampCam(drag.cam0 + dx);
    setTrackX(cam.x);
  });
  const endDrag = (event) => {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    if (drag.moved) {
      suppressClick = true;
      setTimeout(() => {
        suppressClick = false;
      }, 0);
      viewport.classList.remove('is-dragging');
    }
    drag = null;
  };
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);
  viewport.addEventListener('wheel', (event) => {
    if (!pannable()) return;
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    gsap.killTweensOf(cam);
    follow = false;
    cam.x = clampCam(cam.x - event.deltaX);
    setTrackX(cam.x);
  }, { passive: false });

  // ---------- state changes

  function setStatuses(next, { pop = [] } = {}) {
    steps = next.slice();
    viewport.classList.toggle('is-complete', allDone(steps));
    steps.forEach((step, i) => {
      const item = items[i];
      if (!item) return;
      const before = item.li.dataset.status;
      paintStation(item, step, i);
      if (pop.includes(i) && before !== item.li.dataset.status && motionOK) {
        gsap.fromTo(item.node, { scale: 0.72 }, { scale: 1, duration: 1.1, ease: 'elastic.out(1.1, 0.45)', clearProps: 'transform' });
      }
    });
  }

  function select(i) {
    selected = i;
    items.forEach((item, k) => {
      const on = k === i;
      item.li.classList.toggle('is-selected', on);
      if (layout && !layout.vertical) item.button.setAttribute('aria-expanded', String(on));
      else item.button.removeAttribute('aria-expanded');
    });
  }

  /**
   * The celebration after the current step was completed: a burst at the finished station, the lit
   * route runs on to the next one with the traveller (and the camera) along it, the next station
   * wakes up. Resolves when it is over. With reduced motion the states simply change.
   */
  async function advance(nextSteps, completedIndex) {
    const fromUnit = unitOf(completedIndex);
    const toUnit = litTarget(nextSteps);
    const next = currentIndex(nextSteps);
    stopAlive();
    if (!motionOK || !layout) {
      setStatuses(nextSteps);
      draw.base = n + 1;
      draw.lit = toUnit;
      apply();
      if (next >= 0) center(next, { duration: 0 });
      updateBig(false);
      return;
    }
    const p = layout.pts[completedIndex];
    await centerX(p.x, { duration: 0.5, ease: EASE.soft });
    // 1. the finished station flips to done in a burst of light
    setStatuses(nextSteps.map((s, i) => (i === completedIndex ? s : { ...s, status: steps[i] ? steps[i].status : s.status })), { pop: [completedIndex] });
    items[completedIndex].face.querySelector('.st__check').classList.add('icon--draw');
    shockwave(effects, p.x, p.y, { size: layout.r * 2 + 8, scale: 3.6 });
    burst(effects, p.x, p.y, { count: 84, power: layout.vertical ? 0.75 : 1 });
    updateBig(true, nextSteps);
    await new Promise((resolve) => setTimeout(resolve, 380));
    // 2. the path lights up to the next station and the traveller moves along it
    if (layout.vertical && next >= 0) scrollToStation(next);
    follow = pannable();
    const distance = Math.max(1, toUnit - fromUnit);
    await gsap.to(draw, { lit: toUnit, duration: 1.05 + 0.25 * Math.sqrt(distance), ease: 'power2.inOut', onUpdate: apply });
    follow = false;
    // 3. the next station wakes up
    setStatuses(nextSteps, { pop: next >= 0 ? [next] : [] });
    if (next >= 0) {
      const q = layout.pts[next];
      shockwave(effects, q.x, q.y, { size: layout.r * 2 + 8, scale: 2.6, tone: 'good', duration: 1.2 });
      startAlive();
    }
  }

  /** The end of the journey: a comet runs the whole route, every station flashes, the finish bursts. */
  async function finale() {
    stopAlive();
    if (!motionOK || !layout) return;
    const L = layout.L;
    const comet = Math.min(220, L * 0.25);
    cometPath.style.strokeDasharray = `${comet} ${L + comet}`;
    cometPath.style.visibility = 'visible';
    const sweep = { o: comet };
    const fin = layout.finish;
    centerX(layout.start.x, { duration: 0.6, ease: EASE.soft });
    await new Promise((resolve) => setTimeout(resolve, 450));
    follow = false;
    const dur = Math.min(3.2, 1.4 + n * 0.12);
    const flashes = items.map((item, i) => {
      const at = (lengthAt(unitOf(i)) / L) * dur;
      return gsap.fromTo(item.node, { scale: 1 }, { scale: 1.22, duration: 0.22, yoyo: true, repeat: 1, ease: 'power2.out', delay: at, clearProps: 'transform' });
    });
    await gsap.to(sweep, {
      o: -L,
      duration: dur,
      ease: 'power1.inOut',
      onUpdate: () => {
        cometPath.style.strokeDashoffset = String(sweep.o);
        if (pannable()) {
          const head = pointAt(unitAtLength(clamp(-sweep.o + comet, 0, L)));
          cam.x = clampCam(layout.W / 2 - head.x);
          setTrackX(cam.x);
        }
      },
    });
    flashes.forEach((t) => t.kill());
    cometPath.style.visibility = 'hidden';
    gsap.fromTo(flagFinish, { scale: 1 }, { scale: 1.35, duration: 0.3, yoyo: true, repeat: 1, ease: 'power2.out', clearProps: 'transform' });
    shockwave(effects, fin.x, fin.y, { size: 70, scale: 5, duration: 1.4 });
    shockwave(effects, fin.x, fin.y, { size: 70, scale: 3, duration: 1.1, tone: 'good' });
    await Promise.all([
      burst(effects, fin.x, fin.y, { count: 140, power: 1.35, size: 760, kind: 'finale', duration: 2.2 }),
      new Promise((resolve) => setTimeout(resolve, 260)).then(() => burst(effects, fin.x, fin.y - 30, { count: 70, power: 0.8, kind: 'finale' })),
    ]);
  }

  function destroy() {
    destroyed = true;
    stopAlive();
    ro.disconnect();
    if (io) io.disconnect();
    if (gsap) {
      gsap.killTweensOf(draw);
      gsap.killTweensOf(cam);
    }
  }

  return {
    node: viewport,
    ready,
    get vertical() {
      return Boolean(layout && layout.vertical);
    },
    button: (i) => (items[i] ? items[i].button : null),
    select,
    center,
    scrollToStation,
    setStatuses,
    advance,
    finale,
    destroy,
  };
}
