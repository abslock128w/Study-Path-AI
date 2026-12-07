// The stage: owns the WebGL cohort field and decides, from the scroll
// position alone, what the field should look like. Because the look is a pure
// function of scroll, it is always correct after a refresh, a resize or a
// fast scroll in either direction.

import { gsap, ScrollTrigger, reducedMotion, finePointer, token, clamp, $ } from './env.js';

/** A field with the same API that does nothing, used if WebGL is missing. */
function nullField() {
  const noop = () => {};
  return {
    mode: 'none',
    formations: ['nebula', 'scatter', 'clusters', 'columns', 'orbit'],
    setProgress: noop, setColorMix: noop, setHighlight: noop, setFocus: noop,
    setPointer: noop, setIntensity: noop, setOffset: noop, resize: noop,
    start: noop, stop: noop, destroy: noop,
    setFormation: () => Promise.resolve(),
    getAnchors: () => null,
  };
}

async function loadCohort() {
  const [meta, buffer] = await Promise.all([
    fetch('assets/data/cohort.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('cohort.json')))),
    fetch('assets/data/cohort.bin').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('cohort.bin')))),
  ]);
  return { meta, data: new Uint8Array(buffer) };
}

/** Piecewise interpolation with smoothstep between keyframes: [[y, value], ...] */
function sample(points, y) {
  if (!points || !points.length) return 0;
  if (y <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    const [y1, v1] = points[i];
    if (y <= y1) {
      const [y0, v0] = points[i - 1];
      const t = y1 === y0 ? 1 : (y - y0) / (y1 - y0);
      return v0 + (v1 - v0) * (t * t * (3 - 2 * t));
    }
  }
  return points[points.length - 1][1];
}

export async function initStage() {
  const canvas = $('#field');
  let cohort = { meta: { count: 0, class_counts: {} }, data: new Uint8Array(0) };
  let field = nullField();

  try {
    cohort = await loadCohort();
    const module = await import('../gl/cohort-field.js');
    field = module.createCohortField(canvas, {
      data: cohort.data,
      stride: cohort.meta.stride || 7,
      count: cohort.meta.count,
      colors: {
        low: token('--low'),
        average: token('--average'),
        good: token('--good'),
        excellent: token('--excellent'),
        neutral: token('--neutral'),
        focus: '#ffffff',
      },
      maxDpr: 2,
      reducedMotion,
    });
  } catch (error) {
    console.warn('[stage] particle field unavailable, continuing without it:', error);
  }

  const stage = {
    field,
    meta: cohort.meta,
    intro: reducedMotion ? 1 : 0, // 0 -> 1 fade when the preloader lifts
    story: 0, // progress through the story section, 0..1
    formation: 0, // current formation index as a float
    listeners: new Set(),
    tracks: {},
    focusStudent: null, // the student from the instrument, marked inside the cohort
  };

  const story = $('#story');
  const predict = $('#predict');
  const simulate = $('#simulate');
  const teachers = $('#teachers');
  let storyTop = 0;
  let storyLength = 1;

  function measure() {
    const vh = window.innerHeight;
    const top = (node) => node.getBoundingClientRect().top + window.scrollY;
    // Same query as the stacked story layout in site.css.
    const wide = !window.matchMedia('(max-width: 720px), (max-aspect-ratio: 1/1)').matches;
    // Medium windows give the text a narrower column, so the scene sits a little further right.
    const ox = wide ? (window.innerWidth <= 1180 ? 0.37 : 0.34) : 0;
    const oy = wide ? 0 : 0.32;
    storyTop = top(story);
    storyLength = Math.max(1, story.offsetHeight - vh);
    const s = (f) => storyTop + f * storyLength;
    const pTop = top(predict);
    const simTop = top(simulate);
    const tTop = top(teachers);
    const end = document.documentElement.scrollHeight - vh;

    stage.tracks = {
      progress: [[s(0.12), 0], [s(0.3), 1], [s(0.4), 1], [s(0.58), 2], [s(0.68), 2], [s(0.84), 3], [pTop - vh, 3], [pTop - vh * 0.25, 4]],
      // Outcome colours arrive once the cube has formed: that is when the lean shows.
      colorMix: [[s(0.29), 0], [s(0.4), 1]],
      intensity: [[0, 1], [pTop - vh, 1], [pTop - vh * 0.2, 0.55], [simTop - vh * 0.7, 0.55], [simTop - vh * 0.1, 0.2], [tTop - vh, 0.16], [tTop - vh * 0.2, 0.5], [end, 0.75]],
      ox: [[0, ox], [pTop - vh, ox], [pTop - vh * 0.25, 0]],
      oy: [[0, oy], [pTop - vh, oy], [pTop - vh * 0.25, 0]],
      // Dim every class except "Low" at the very end of the story.
      lowOnly: [[s(0.9), 0], [s(0.93), 1], [pTop - vh * 0.9, 1], [pTop - vh * 0.7, 0]],
      // "Your student" is only marked while the instrument is on screen.
      focus: [[pTop - vh * 0.6, 0], [pTop - vh * 0.5, 1], [simTop - vh * 0.5, 1], [simTop - vh * 0.4, 0]],
    };
  }

  let highlighted = null;
  let focused = null;
  function update() {
    const y = window.scrollY;
    const t = stage.tracks;
    stage.formation = sample(t.progress, y);
    stage.story = clamp((y - storyTop) / storyLength);
    field.setProgress(stage.formation);
    field.setColorMix(sample(t.colorMix, y));
    field.setIntensity(sample(t.intensity, y) * stage.intro);
    field.setOffset(sample(t.ox, y), sample(t.oy, y));
    const wantLow = sample(t.lowOnly, y) > 0.5 ? 0 : null;
    if (wantLow !== highlighted) {
      highlighted = wantLow;
      field.setHighlight(wantLow);
    }
    const wantFocus = sample(t.focus, y) > 0.5 ? stage.focusStudent : null;
    if (wantFocus !== focused) {
      focused = wantFocus;
      field.setFocus(wantFocus);
    }
    for (const listener of stage.listeners) listener(stage, y);
  }

  measure();
  update();
  ScrollTrigger.addEventListener('refresh', measure);
  window.addEventListener('resize', measure);
  gsap.ticker.add(update);

  if (finePointer && !reducedMotion) {
    window.addEventListener(
      'pointermove',
      (event) => {
        field.setPointer((event.clientX / window.innerWidth) * 2 - 1, -((event.clientY / window.innerHeight) * 2 - 1));
      },
      { passive: true },
    );
    document.addEventListener('pointerleave', () => field.setPointer(null));
  }

  stage.onFrame = (listener) => stage.listeners.add(listener);
  /** Mark one student in the cohort. A new object each call, so update() notices the change. */
  stage.setFocus = (student) => {
    stage.focusStudent = student ? { ...student } : null;
  };
  stage.reveal = () => {
    if (reducedMotion) return;
    gsap.to(stage, { intro: 1, duration: 2.6, ease: 'power2.out' });
  };
  field.start();
  return stage;
}
