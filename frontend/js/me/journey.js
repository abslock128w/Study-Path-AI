// Journey: the student's study path, one station per step.
//
// Data: GET /api/me/journeys (via the store). Opening a resource calls POST /api/me/steps/:id/open
// first (the link itself opens at once, so no popup blocker gets in the way); "Mark as done" calls
// POST /api/me/steps/:id/complete and the answer (the whole journey) is what gets drawn next.
// Teachers can change steps at any time, so everything is rendered from the latest answer, and a
// 409 or 404 reloads the journeys.

import { gsap, el, countTo } from '../core/env.js';
import { call } from '../core/session.js';
import {
  icon, tag, when, skeleton, emptyState, swap, motionOK, busy, toast, drawer, formatDate, formatBytes, areaLabel,
  describeError, lines, revealLines,
} from '../app/ui.js';
import { EASE } from '../app/motion.js';
import { store } from './store.js';
import { createMap, currentIndex, allDone, kindLabel } from './map.js';
import { safeHttpUrl, hostOf, fileHref, xicon, announce, pad2, pickJourney } from './util.js';

const NARROW = '(max-width: 700px)';
const KEY = 'studypath.me.journey';

const KIND_HINT = {
  read: 'Read it through and write down anything you did not follow.',
  watch: 'Watch it once, then again with notes.',
  practice: 'Work through the problems and check each answer before the next.',
  paper: 'Solve it in exam conditions, then mark it honestly.',
  assignment: 'Finish it and hand it in.',
  quiz: 'Take the quiz and note the questions you missed.',
  meet: 'Meet your mentor and bring your questions.',
};

function remembered() {
  try {
    const value = Number(window.sessionStorage.getItem(KEY));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function remember(id) {
  try {
    window.sessionStorage.setItem(KEY, String(id));
  } catch {
    // Private mode: the choice simply is not kept.
  }
}

const sameShape = (a, b) => a.steps.length === b.steps.length && a.steps.every((s, i) => s.id === b.steps[i].id);

const sourceText = (journey) => (journey.source === 'auto'
  ? 'Made for you by StudyPath, from your marks'
  : `From ${journey.assigned_by || 'your teacher'}`);

// ---------- the section

export function renderJourney(ctx) {
  const body = el('div', { class: 'jr__body' });
  const root = el('section', { class: 'jr', 'aria-labelledby': 'jr-title' }, [
    el('h1', { class: 'sr-only', id: 'jr-title', text: 'Your journey' }),
    body,
  ]);
  let view = null;
  when(() => Promise.all([store.journeys(), store.profile().catch(() => null)]), {
    into: body,
    loading: journeySkeleton,
    isEmpty: ([data]) => !data || !Array.isArray(data.journeys) || !data.journeys.length,
    empty: ([, profile]) => emptyJourneys(profile),
    render: ([data, profile]) => {
      view = createJourneyView(data.journeys, profile, ctx, body);
      return view.node;
    },
  });
  return {
    node: root,
    destroy() {
      if (view) view.destroy();
      view = null;
    },
  };
}

function journeySkeleton() {
  const dots = Array.from({ length: 7 }, (_, i) => el('span', { class: 'jr-skel__dot', vars: { '--i': String(i) } }));
  return el('div', { class: 'jr-skel' }, [
    skeleton({ kind: 'text', lines: 2, label: 'Loading your journey' }),
    el('div', { class: 'jr-skel__map', 'aria-hidden': 'true' }, dots),
  ]);
}

function emptyJourneys(profile) {
  const hasMarks = profile && Array.isArray(profile.semesters) && profile.semesters.length > 0;
  const weak = profile && Array.isArray(profile.areas) && profile.areas.some((a) => a.level === 'weak');
  let title = 'No journey yet';
  let text = 'When your teacher or mentor gives you a journey, it appears here, one step at a time.';
  if (!hasMarks) text = 'Your teacher has not uploaded your marks yet. Once they do, or once they give you a journey, it appears here.';
  else if (!weak) {
    title = 'Nothing to rebuild right now';
    text = 'Your marks show no weak area, so StudyPath has not set a journey for you. If your teacher or mentor gives you one, it appears here.';
  }
  // The section's h1 is for screen readers; this is the same words, drawn.
  return el('div', { class: 'jr__empty' }, [
    el('div', { class: 'me-head', 'aria-hidden': 'true' }, el('div', { class: 'me-head__main' }, [
      el('p', { class: 'mono me-head__kicker', text: 'Journey' }),
      el('p', { class: 'display me-head__title' }, ['Your ', el('em', { class: 'serif', text: 'path.' })]),
    ])),
    emptyState({ icon: 'path', title, text, action: { label: 'See what to focus on', href: '#focus' } }),
  ]);
}

// ---------- picker + stage

function createJourneyView(initial, profile, ctx, container) {
  let list = initial.slice();
  const intent = store.intent;
  store.intent = null;
  let active = pickJourney(list, intent ? intent.journeyId : remembered());
  const mentor = profile && profile.student && profile.student.mentor;

  const stage = el('div', { class: 'jr__stage' });
  const pickerSlot = el('div', { class: 'jr__picker-slot' });
  const node = el('div', { class: 'jr__view' }, [pickerSlot, stage]);
  let picker = null;
  let scene = null;

  function buildPicker() {
    if (list.length < 2) {
      pickerSlot.replaceChildren();
      picker = null;
      return;
    }
    const buttons = new Map();
    const items = list.map((journey) => {
      const fill = el('i');
      const count = el('span', { class: 'jp__count', text: `${journey.done}/${journey.total}` });
      const sr = el('span', { class: 'sr-only', text: `, ${journey.done} of ${journey.total} steps done` });
      const button = el('button', { type: 'button', class: 'jp__item', 'aria-pressed': String(journey.id === active.id), title: journey.title }, [
        el('span', { class: 'jp__title', text: journey.title }),
        sr,
        el('span', { class: 'jp__meta mono', 'aria-hidden': 'true' }, [
          el('span', { text: journey.area ? areaLabel(journey.area) : 'Journey' }),
          count,
        ]),
        el('span', { class: 'jp__bar', 'aria-hidden': 'true' }, fill),
      ]);
      fill.style.transform = `scaleX(${journey.total ? journey.done / journey.total : 0})`;
      button.addEventListener('click', () => switchTo(journey.id));
      buttons.set(journey.id, { button, fill, count, sr });
      return el('li', {}, button);
    });
    const listNode = el('ul', { class: 'jp__list' }, items);
    pickerSlot.replaceChildren(el('nav', { class: 'jp', 'aria-label': 'Your journeys' }, [
      el('p', { class: 'mono jp__label' }, [el('span', { class: 'jp__label-num', text: String(list.length) }), el('span', { text: 'journeys' })]),
      listNode,
    ]));
    picker = {
      setActive(id) {
        for (const [key, item] of buttons) item.button.setAttribute('aria-pressed', String(key === id));
      },
      update(journey) {
        const item = buttons.get(journey.id);
        if (!item) return;
        item.count.textContent = `${journey.done}/${journey.total}`;
        item.sr.textContent = `, ${journey.done} of ${journey.total} steps done`;
        const ratio = journey.total ? journey.done / journey.total : 0;
        if (motionOK) gsap.to(item.fill, { scaleX: ratio, duration: 1.2, ease: EASE.out });
        else item.fill.style.transform = `scaleX(${ratio})`;
      },
      reveal(id) {
        const item = buttons.get(id);
        if (item && typeof item.button.scrollIntoView === 'function') item.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      },
    };
  }

  function mount(journey, { animate = false, direction = 1, stepId = null, openSheet = false } = {}) {
    if (scene) scene.destroy();
    scene = createScene(journey, {
      mentor,
      ctx,
      stepId,
      openSheet,
      onChanged: (next) => {
        list = list.map((j) => (j.id === next.id ? next : j));
        if (picker) picker.update(next);
      },
      onRefresh: refresh,
      nextJourney: () => list.find((j) => j.id !== active.id && currentIndex(j.steps || []) >= 0) || null,
      onSwitch: (id) => switchTo(id),
    });
    if (animate) swap(stage, scene.node, { axis: 'x', direction, distance: 24 });
    else stage.replaceChildren(scene.node);
  }

  function switchTo(id) {
    const next = list.find((j) => j.id === id);
    if (!next || next.id === active.id) return;
    const direction = list.indexOf(next) > list.indexOf(active) ? 1 : -1;
    active = next;
    remember(id);
    if (picker) {
      picker.setActive(id);
      picker.reveal(id);
    }
    mount(active, { animate: true, direction });
    announce(`Showing the journey ${active.title}.`);
  }

  /** Load the journeys again (a teacher may have changed them) and draw the latest. */
  async function refresh(journeyId) {
    let data;
    try {
      data = await store.journeys({ fresh: true });
    } catch (error) {
      toast(describeError(error, 'Could not load your journeys. Try again.'), { kind: 'error' });
      return;
    }
    list = (data && data.journeys) || [];
    if (!list.length) {
      if (scene) scene.destroy();
      scene = null;
      swap(container, emptyJourneys(store.peek('profile')));
      return;
    }
    active = pickJourney(list, journeyId);
    buildPicker();
    mount(active, { animate: true });
  }

  buildPicker();
  mount(active, { stepId: intent ? intent.stepId : null, openSheet: Boolean(intent && intent.open) });

  return {
    node,
    destroy() {
      if (scene) scene.destroy();
      scene = null;
    },
  };
}

// ---------- one journey: header, map, detail

function createScene(journey, { mentor, ctx, stepId, openSheet: openOnArrival, onChanged, onRefresh, nextJourney, onSwitch }) {
  let current = journey;
  const n = current.steps.length;
  const narrow = window.matchMedia(NARROW);
  let destroyed = false;
  let working = false;
  let sheet = null;
  let awaiting = null;
  let left = false;

  const head = buildHead(current);
  const finaleSlot = el('div', { class: 'jr__finale-slot' });
  const detailId = `jr-detail-${current.id}`;
  const detail = el('section', { class: 'jr__detail', id: detailId, 'aria-label': 'Selected step' });
  const instructions = el('p', { class: 'sr-only', id: `jr-help-${current.id}`, text: 'The steps of this journey follow as buttons. Use the arrow keys to move between them and Enter to open one.' });

  let selected = current.steps.findIndex((s) => s.id === stepId);
  if (selected < 0) selected = currentIndex(current.steps);
  if (selected < 0) selected = allDone(current.steps) ? n - 1 : 0;

  const map = createMap(current, { onActivate: activate });
  const node = el('div', { class: 'jr__scene' }, [head.node, finaleSlot, instructions, map.node, detail]);

  map.select(selected);
  renderDetail(false);
  if (allDone(current.steps)) finaleSlot.append(completeBanner(current));

  if (openOnArrival) {
    map.ready.then(() => {
      if (destroyed || !narrow.matches) return;
      setTimeout(() => {
        if (!destroyed && !sheet) openSheet(selected);
      }, motionOK ? 1900 : 0);
    });
  }

  function activate(i) {
    if (narrow.matches) {
      select(i);
      openSheet(i);
      return;
    }
    if (i === selected) {
      focusDetailTitle();
      return;
    }
    select(i, { animate: true, direction: i > selected ? 1 : -1 });
  }

  function select(i, { animate = false, direction = 1 } = {}) {
    selected = i;
    map.select(i);
    if (!narrow.matches) renderDetail(animate, direction);
  }

  function renderDetail(animate, direction = 1) {
    const step = current.steps[selected];
    if (!step) return Promise.resolve();
    const content = stepDetail(step, selected, current, {
      mentor,
      onComplete: complete,
      onResource: resourceOpened,
      onNav: (i) => {
        select(i, { animate: true, direction: i > selected ? 1 : -1 });
        map.center(i, { duration: 0.9 });
      },
    });
    if (animate) return swap(detail, content, { axis: 'x', direction, distance: 18 });
    detail.replaceChildren(content);
    return Promise.resolve();
  }

  function focusDetailTitle() {
    const title = detail.querySelector('.sd__title');
    if (title) title.focus({ preventScroll: false });
  }

  function openSheet(i) {
    const step = current.steps[i];
    if (!step) return;
    if (sheet) sheet.close();
    const content = stepDetail(step, i, current, { mentor, inSheet: true, onComplete: complete, onResource: resourceOpened });
    const dialog = drawer({ kicker: `Step ${pad2(i + 1)} of ${pad2(n)}`, title: step.title || `Step ${i + 1}`, content });
    dialog.node.classList.add('sd-sheet');
    sheet = dialog;
    dialog.closed.then(() => {
      if (sheet === dialog) sheet = null;
    });
  }

  // A resource was opened: tell the server first, then nudge when the student comes back.
  function resourceOpened(step) {
    if (step.status === 'locked') return;
    awaiting = step.id;
    left = false;
    call(`/api/me/steps/${encodeURIComponent(step.id)}/open`, { method: 'POST' })
      .then(() => {
        if (!step.opened_at) step.opened_at = new Date().toISOString();
      })
      .catch((error) => {
        if (error.status === 409 || error.status === 404) {
          toast('This journey has changed. Here is the latest version.', { kind: 'info' });
          onRefresh(current.id);
        } else console.warn('[journey] the visit was not recorded:', error);
      });
  }

  function onAway() {
    if (awaiting && (document.visibilityState === 'hidden' || !document.hasFocus())) left = true;
  }

  function onBack() {
    if (destroyed || !awaiting || !left || document.visibilityState !== 'visible') return;
    const id = awaiting;
    awaiting = null;
    left = false;
    const i = current.steps.findIndex((s) => s.id === id);
    if (i < 0 || current.steps[i].status !== 'current') return;
    const scope = sheet ? sheet.body : detail;
    const hintNode = scope.querySelector('.sd__hint');
    const button = scope.querySelector('.sd__complete');
    if (!button || button.disabled) return;
    if (hintNode) hintNode.textContent = 'Welcome back. When you have finished this step, mark it as done.';
    if (motionOK) gsap.fromTo(button, { scale: 1 }, { scale: 1.06, duration: 0.32, yoyo: true, repeat: 3, ease: 'power2.inOut', clearProps: 'transform' });
  }

  window.addEventListener('blur', onAway);
  window.addEventListener('focus', onBack);
  document.addEventListener('visibilitychange', onAway);
  document.addEventListener('visibilitychange', onBack);

  // ----- the big moment

  async function complete(i, button) {
    if (working) return;
    const step = current.steps[i];
    if (!step || step.status !== 'current') return;
    working = true;
    const release = busy(button, 'Saving');
    let answer;
    try {
      answer = await call(`/api/me/steps/${encodeURIComponent(step.id)}/complete`, { method: 'POST' });
    } catch (error) {
      release();
      working = false;
      if (error.status === 409) {
        toast('This step is not open yet. Finish the step before it first.', { kind: 'error' });
        onRefresh(current.id);
      } else if (error.status === 404) {
        toast('Your teacher changed this journey. Here is the latest version.', { kind: 'info' });
        onRefresh(current.id);
      } else toast(describeError(error, 'Could not save that. Try again.'), { kind: 'error' });
      return;
    }
    const next = answer && answer.journey;
    if (destroyed) return;
    if (!next || !Array.isArray(next.steps) || !next.steps.length) {
      working = false;
      onRefresh(current.id);
      return;
    }
    store.putJourney(next);
    onChanged(next);
    if (!sameShape(current, next)) {
      working = false;
      toast('Saved. Your teacher also changed this journey, so here is the latest version.', { kind: 'info' });
      onRefresh(current.id);
      return;
    }

    if (sheet) {
      const open = sheet;
      sheet = null;
      await open.close();
    }
    current = next;
    if (!narrow.matches) renderDetail(false); // the finished step, now shown as done
    head.update(next, { animate: true });
    const backdrop = ctx.shell && ctx.shell.backdrop;
    const finished = allDone(next.steps);
    if (backdrop && motionOK) backdrop.setIntensity(finished ? 0.6 : 0.36);
    await map.advance(next.steps, i);
    if (destroyed) return;

    const c = currentIndex(next.steps);
    if (c >= 0) {
      if (backdrop) backdrop.setIntensity(0.2);
      announce(`Step ${i + 1} done. Step ${c + 1}, ${next.steps[c].title}, is open now.`);
      selected = c;
      map.select(c);
      if (narrow.matches) {
        const b = map.button(c);
        if (b) b.focus({ preventScroll: true });
        setTimeout(() => {
          if (!destroyed) openSheet(c);
        }, motionOK ? 500 : 0);
      } else {
        await renderDetail(true, 1);
        focusDetailTitle();
      }
    } else if (finished) {
      announce(`Journey complete. You finished all ${n} steps of ${next.title}.`);
      await map.finale();
      if (destroyed) return;
      if (backdrop) setTimeout(() => backdrop.setIntensity(0.2), 1200);
      showFinale(next);
    } else {
      onRefresh(current.id);
    }
    working = false;
  }

  function showFinale(done) {
    const card = finaleCard(done, {
      next: nextJourney(),
      onNext: (id) => onSwitch(id),
    });
    if (narrow.matches) {
      finaleSlot.replaceChildren(card);
      if (motionOK) gsap.fromTo(card, { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 1.1, ease: EASE.out, clearProps: 'transform,opacity' });
      card.scrollIntoView({ behavior: motionOK ? 'smooth' : 'auto', block: 'start' });
    } else {
      finaleSlot.replaceChildren(completeBanner(done));
      swap(detail, card, { axis: 'y', distance: 20 });
    }
    const heading = card.querySelector('.jf__title');
    revealLines(heading, { delay: 0.25 });
    const stamp = card.querySelector('.jf__stamp');
    if (motionOK && stamp) gsap.fromTo(stamp, { scale: 0.4, rotate: -90, opacity: 0 }, { scale: 1, rotate: -8, opacity: 1, duration: 1.4, ease: 'elastic.out(1, 0.55)', delay: 0.35 });
    if (!narrow.matches) {
      setTimeout(() => card.scrollIntoView({ behavior: motionOK ? 'smooth' : 'auto', block: 'nearest' }), motionOK ? 350 : 0);
    }
    if (heading) setTimeout(() => heading.focus({ preventScroll: true }), motionOK ? 400 : 0);
  }

  return {
    node,
    destroy() {
      destroyed = true;
      map.destroy();
      if (sheet) sheet.close();
      window.removeEventListener('blur', onAway);
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onAway);
      document.removeEventListener('visibilitychange', onBack);
    },
  };
}

// ---------- header: title, source, progress

function buildHead(journey) {
  const n = journey.steps.length;
  const title = el('h2', { class: `display jh__title${(journey.title || '').length > 42 ? ' is-long' : ''}`, text: journey.title || 'Your journey' });
  const segs = journey.steps.map((s) => el('i', { data: { status: s.status } }));
  const count = el('span', { class: 'jh__count', text: pad2(journey.done), data: { value: String(journey.done) } });
  const progress = el('div', {
    class: 'jh__progress', role: 'progressbar', 'aria-label': 'Journey progress', 'aria-valuemin': '0', 'aria-valuemax': String(n),
    'aria-valuenow': String(journey.done), 'aria-valuetext': `${journey.done} of ${n} steps done`,
  }, [
    el('p', { class: 'jh__score', 'aria-hidden': 'true' }, [count, el('span', { class: 'jh__of', text: `/${pad2(n)}` })]),
    el('p', { class: 'mono jh__score-label', 'aria-hidden': 'true', text: 'steps done' }),
    el('div', { class: 'jh__segs', 'aria-hidden': 'true', vars: { '--n': String(Math.max(1, n)) } }, segs),
  ]);
  const node = el('header', { class: 'jh' }, [
    el('div', { class: 'jh__main' }, [
      el('div', { class: 'jh__meta' }, [
        journey.area ? tag(areaLabel(journey.area), { tone: 'accent' }) : null,
        el('span', { class: 'mono jh__source', text: sourceText(journey) }),
      ]),
      title,
      journey.description ? el('p', { class: 'jh__desc', text: journey.description }) : null,
    ]),
    progress,
  ]);
  return {
    node,
    update(next, { animate = false } = {}) {
      progress.setAttribute('aria-valuenow', String(next.done));
      progress.setAttribute('aria-valuetext', `${next.done} of ${next.steps.length} steps done`);
      if (animate && motionOK) {
        countTo(count, next.done, { duration: 1.2, format: (v) => pad2(Math.round(v)) });
        gsap.fromTo(count, { scale: 1 }, { scale: 1.12, duration: 0.25, yoyo: true, repeat: 1, ease: 'power2.out', clearProps: 'transform' });
      } else count.textContent = pad2(next.done);
      next.steps.forEach((s, i) => {
        const seg = segs[i];
        if (!seg) return;
        const was = seg.dataset.status;
        seg.dataset.status = s.status;
        if (animate && motionOK && was !== s.status && s.status === 'done') {
          gsap.fromTo(seg, { scaleY: 1 }, { scaleY: 2.4, duration: 0.3, yoyo: true, repeat: 1, ease: 'power2.out', clearProps: 'transform' });
        }
      });
    },
  };
}

// ---------- the detail of one step

function statusTag(status) {
  if (status === 'done') return tag('Done', { tone: 'excellent' });
  if (status === 'current') return tag('Open now', { tone: 'good' });
  return el('span', { class: 'tag mono sd__locked-tag', data: { tone: 'neutral' } }, [icon('lock'), el('span', { text: 'Locked' })]);
}

export function stepDetail(step, index, journey, { mentor, inSheet = false, onComplete, onResource, onNav } = {}) {
  const n = journey.steps.length;
  const status = step.status === 'done' || step.status === 'current' ? step.status : 'locked';
  const parts = [];

  parts.push(el('div', { class: 'sd__top' }, [
    inSheet ? null : el('span', { class: 'mono sd__step', text: `Step ${pad2(index + 1)} of ${pad2(n)}` }),
    tag(kindLabel(step.kind), { tone: 'neutral' }),
    statusTag(status),
  ]));
  if (!inSheet) {
    parts.push(el('h3', { class: `sd__title${(step.title || '').length > 60 ? ' is-long' : ''}`, tabindex: '-1', text: step.title || `Step ${index + 1}` }));
  }
  parts.push(el('p', { class: 'sd__desc', text: step.description || KIND_HINT[step.kind] || 'Work through this step, then mark it as done.' }));

  // Resources: a link, a file, or (for a meeting) who to meet.
  const resources = [];
  const url = safeHttpUrl(step.resource_url);
  const fileUrl = fileHref(step.file);
  if (status === 'locked') {
    resources.push(el('p', { class: 'sd__lock' }, [icon('lock'), el('span', {
      text: index > 0 ? `This step opens when you finish step ${index}.` : 'This step opens when the one before it is done.',
    })]));
  } else {
    if (url) {
      const label = (step.resource_label || '').trim() || `Open ${hostOf(url) || 'the resource'}`;
      const link = el('a', { class: 'btn btn--ghost sd__resource', href: url, target: '_blank', rel: 'noopener noreferrer' }, [
        el('span', { class: 'sd__resource-text' }, [
          el('span', { class: 'sd__resource-label', text: label }),
          el('span', { class: 'mono sd__resource-host', text: hostOf(url) }),
        ]),
        xicon('external'),
        el('span', { class: 'sr-only', text: ' (opens in a new tab)' }),
      ]);
      link.addEventListener('click', () => {
        if (onResource) onResource(step);
      });
      resources.push(link);
    }
    if (fileUrl) {
      const name = (step.file && step.file.name) || 'Attached file';
      resources.push(el('a', { class: 'btn btn--ghost sd__resource sd__resource--file', href: fileUrl, download: '' }, [
        el('span', { class: 'sd__resource-text' }, [
          el('span', { class: 'sd__resource-label', text: name }),
          el('span', { class: 'mono sd__resource-host', text: step.file && step.file.size ? formatBytes(step.file.size) : 'Download' }),
        ]),
        xicon('download'),
      ]));
    }
    if (!url && !fileUrl && step.kind === 'meet') {
      resources.push(el('p', { class: 'sd__meet' }, [xicon('user'), el('span', {
        text: mentor && mentor.name ? `Meet ${mentor.name}, your mentor. Bring your notes and one question you are stuck on.` : 'Meet your mentor. Bring your notes and one question you are stuck on.',
      })]));
    }
  }

  // Mark as done: only the current step can be completed (the server answers 409 otherwise).
  const hintId = `sd-hint-${step.id}-${inSheet ? 's' : 'i'}`;
  const hint = el('p', { class: 'sd__hint', id: hintId, 'aria-live': 'polite' });
  let action = null;
  if (status === 'current') {
    action = el('button', { type: 'button', class: 'btn btn--primary sd__complete', 'aria-describedby': hintId }, [
      el('span', { 'data-label': '', text: 'Mark as done' }), icon('check'),
    ]);
    action.addEventListener('click', () => onComplete && onComplete(index, action));
    hint.textContent = url && !step.opened_at
      ? 'Open the resource, do the work, then come back and mark this step as done.'
      : index === n - 1
        ? 'When you have finished, mark it as done. That completes this journey.'
        : 'When you have finished, mark it as done. The next step opens straight away.';
  } else if (status === 'done') {
    action = el('p', { class: 'sd__done' }, [
      el('span', { class: 'sd__done-icon' }, icon('check')),
      el('span', { text: step.completed_at ? `Done on ${formatDate(step.completed_at)}` : 'Done' }),
    ]);
    hint.textContent = url ? 'You can open the resource again any time.' : '';
  } else {
    action = el('button', { type: 'button', class: 'btn btn--primary sd__complete', disabled: '', 'aria-describedby': hintId }, [
      el('span', { 'data-label': '', text: 'Mark as done' }), icon('lock'),
    ]);
    hint.textContent = 'Locked steps cannot be marked as done yet.';
  }
  parts.push(el('div', { class: 'sd__act' }, [
    resources.length ? el('div', { class: 'sd__resources' }, resources) : null,
    action,
    hint,
  ]));

  if (!inSheet && onNav && n > 1) {
    const prev = el('button', { type: 'button', class: 'sd__nav-btn' }, [icon('back'), el('span', { text: 'Previous step' })]);
    const next = el('button', { type: 'button', class: 'sd__nav-btn' }, [el('span', { text: 'Next step' }), icon('arrow')]);
    if (index === 0) prev.disabled = true;
    if (index === n - 1) next.disabled = true;
    prev.addEventListener('click', () => onNav(index - 1));
    next.addEventListener('click', () => onNav(index + 1));
    parts.push(el('div', { class: 'sd__nav' }, [prev, next]));
  }

  return el('div', { class: `sd${inSheet ? ' sd--sheet' : ''}`, data: { status } }, parts);
}

// ---------- the end of a journey

function dateRange(journey) {
  const times = [];
  for (const s of journey.steps) {
    for (const t of [s.opened_at, s.completed_at]) {
      const d = t ? new Date(t) : null;
      if (d && !Number.isNaN(d.getTime())) times.push(d);
    }
  }
  if (!times.length) return '';
  times.sort((a, b) => a - b);
  const first = formatDate(times[0]);
  const last = formatDate(times[times.length - 1]);
  return first === last ? `, all on ${first}` : `, from ${first} to ${last}`;
}

function completeBanner(journey) {
  return el('div', { class: 'jr__complete' }, [
    el('span', { class: 'jr__complete-icon' }, icon('check')),
    el('p', {}, [
      el('strong', { text: 'Journey complete. ' }),
      `All ${journey.steps.length} steps are done${dateRange(journey)}.`,
    ]),
  ]);
}

function finaleCard(journey, { next, onNext }) {
  const n = journey.steps.length;
  const id = `jf-${journey.id}`;
  const actions = [];
  if (next) {
    const button = el('button', { type: 'button', class: 'btn btn--primary' }, [
      el('span', { text: 'Start your next journey' }), icon('arrow'),
    ]);
    button.addEventListener('click', () => onNext(next.id));
    actions.push(button, el('p', { class: 'jf__next mono', text: `Next: ${next.title}` }));
  } else {
    actions.push(el('a', { class: 'btn btn--primary', href: '#today' }, [el('span', { text: 'Back to today' }), icon('arrow')]));
  }
  return el('section', { class: 'jf', 'aria-labelledby': id }, [
    el('div', { class: 'jf__stamp', 'aria-hidden': 'true' }, [
      el('span', { class: 'jf__stamp-num display', text: `${n}/${n}` }),
      el('span', { class: 'jf__stamp-text mono', text: 'Steps done' }),
    ]),
    el('p', { class: 'mono jf__kicker', text: 'Journey complete' }),
    el('h3', { class: 'display jf__title', id, tabindex: '-1' }, lines(['You walked', el('em', { class: 'serif', text: 'the whole path.' })])),
    el('p', { class: 'jf__text', text: `All ${n} steps of ${journey.title} are done${dateRange(journey)}. Keep the rhythm going: a little every day still counts.` }),
    el('div', { class: 'jf__actions' }, actions),
  ]);
}
