// The instrument: eight inputs in, a live model prediction out.

import { gsap, reducedMotion, CLASSES, RISK_LABEL, countTo, el, token, $, $$ } from '../core/env.js';
import { api } from '../core/api.js';

const PRESETS = {
  risk: { attendance: 52, previous_marks: 41, study_hours: 1, assignment_score: 48, internal_score: 44, backlogs: 3, weak_subject: 'mathematics', learning_style: 'practice' },
  coasting: { attendance: 68, previous_marks: 60, study_hours: 2.5, assignment_score: 62, internal_score: 58, backlogs: 1, weak_subject: 'programming', learning_style: 'mixed' },
  track: { attendance: 82, previous_marks: 74, study_hours: 3.5, assignment_score: 78, internal_score: 72, backlogs: 0, weak_subject: 'database', learning_style: 'visual' },
  topper: { attendance: 95, previous_marks: 91, study_hours: 5.5, assignment_score: 93, internal_score: 90, backlogs: 0, weak_subject: 'theory', learning_style: 'reading' },
};

const RANGE_FIELDS = ['attendance', 'previous_marks', 'study_hours', 'assignment_score', 'internal_score'];
const MAX_BACKLOGS = 10;

export function initPredict(stage) {
  const form = $('#predictForm');
  const button = $('#predictBtn');
  const errorBox = $('#predictError');
  const readout = $('#readout');
  const main = $('.readout__main', readout);
  const classWord = $('#resultClass');
  const riskBadge = $('#resultRisk');
  const idTag = $('#resultId');
  const ringArc = $('#ringArc');
  const ringValue = $('#ringValue');
  const note = $('#resultNote');
  const whyBars = $('#whyBars');
  const whyReasons = $('#whyReasons');
  const whyEmpty = $('#whyEmpty');
  const planSteps = $('#planSteps');
  const planEmpty = $('#planEmpty');
  const backlogInput = $('#backlogs');
  const backlogOut = $('#backlogsOut');
  const pips = $('#backlogPips');
  const listeners = new Set();
  let lastClassIndex = 2;

  // The 3D signal orb is an enhancement: if WebGL or the module is missing
  // the SVG confidence ring simply stays full size.
  let orb = null;
  import('../gl/signal-orb.js')
    .then((module) => {
      orb = module.createSignalOrb($('#orb'), {
        colors: { low: token('--low'), average: token('--average'), good: token('--good'), excellent: token('--excellent'), idle: '#8792a8' },
        maxDpr: 2,
        reducedMotion,
      });
      orb.setState('idle');
      orb.start();
      $('#orbWrap').classList.add('has-orb');
    })
    .catch((error) => console.warn('[predict] signal orb unavailable:', error));

  // ---- inputs ----------------------------------------------------------

  for (let i = 0; i < MAX_BACKLOGS; i += 1) pips.append(el('i'));

  // `shown` lets a preset animate the visible value while the real input
  // already holds the final number (so a prediction never reads a mid-tween value).
  function paintRange(input, shown = Number(input.value)) {
    const min = Number(input.min);
    const max = Number(input.max);
    const step = Number(input.step) || 1;
    const value = Math.round(shown / step) * step;
    input.style.setProperty('--p', `${((shown - min) / (max - min)) * 100}%`);
    if (input.dataset.mark) input.style.setProperty('--mark', `${input.dataset.mark}%`);
    const output = $(`output[for="${input.id}"]`, form);
    output.replaceChildren(String(Number(value.toFixed(1))), el('small', { text: input.dataset.unit || '' }));
  }

  function paintBacklogs() {
    const value = Number(backlogInput.value);
    backlogOut.textContent = String(value);
    $$('i', pips).forEach((pip, i) => pip.classList.toggle('is-on', i < value));
  }

  function read() {
    const data = new FormData(form);
    const student = {};
    for (const name of RANGE_FIELDS) student[name] = Number(data.get(name));
    student.backlogs = Number(data.get('backlogs'));
    student.weak_subject = data.get('weak_subject');
    student.learning_style = data.get('learning_style');
    return student;
  }

  function write(student) {
    for (const name of RANGE_FIELDS) {
      const input = form.elements[name];
      const state = { v: Number(input.value) };
      input.value = String(student[name]);
      if (reducedMotion) paintRange(input);
      else gsap.to(state, { v: student[name], duration: 0.9, ease: 'expo.out', onUpdate: () => paintRange(input, state.v), onComplete: () => paintRange(input) });
    }
    backlogInput.value = String(student.backlogs);
    paintBacklogs();
    for (const name of ['weak_subject', 'learning_style']) {
      for (const radio of form.elements[name]) radio.checked = radio.value === student[name];
    }
  }

  function markStale() {
    if (readout.dataset.state === 'done') readout.dataset.state = 'stale';
    $$('.chip', form).forEach((chip) => chip.classList.remove('is-active'));
    clearErrors();
    focusParticle();
  }

  function focusParticle() {
    stage.setFocus({ ...read(), classIndex: lastClassIndex });
  }

  function clearErrors() {
    errorBox.hidden = true;
    $$('.dial.is-invalid', form).forEach((dial) => dial.classList.remove('is-invalid'));
  }

  for (const name of RANGE_FIELDS) {
    const input = form.elements[name];
    paintRange(input);
    input.addEventListener('input', () => {
      paintRange(input);
      markStale();
    });
  }
  paintBacklogs();

  $$('.stepper__btn', form).forEach((stepper) => {
    stepper.addEventListener('click', () => {
      const next = Math.min(MAX_BACKLOGS, Math.max(0, Number(backlogInput.value) + Number(stepper.dataset.step)));
      backlogInput.value = String(next);
      paintBacklogs();
      markStale();
    });
  });

  $$('input[type="radio"]', form).forEach((radio) => radio.addEventListener('change', markStale));

  $$('[data-preset]', form).forEach((chip) => {
    chip.addEventListener('click', () => {
      write(PRESETS[chip.dataset.preset]);
      markStale();
      chip.classList.add('is-active');
      run();
    });
  });

  // ---- rendering -------------------------------------------------------

  function renderProbabilities(probabilities, predicted) {
    for (const row of $$('#probs li')) {
      const name = row.dataset.class;
      const value = Number(probabilities[name] || 0);
      row.classList.toggle('is-top', name === predicted);
      gsap.to($('b', row), { scaleX: value, duration: reducedMotion ? 0 : 1.2, ease: 'expo.out' });
      countTo($('em', row), value * 100, { duration: 1.2, format: (v) => `${Math.round(v)}%` });
    }
  }

  function renderWhy(result) {
    const contributions = (result.contributions || []).filter((c) => Number.isFinite(Number(c.contribution))).slice(0, 6);
    const largest = Math.max(0.0001, ...contributions.map((c) => Math.abs(c.contribution)));

    whyBars.replaceChildren(
      ...contributions.map((c) => {
        const positive = c.contribution >= 0;
        const points = Math.abs(c.contribution * 100);
        return el('li', {}, [
          el('span', { class: 'name' }, [c.label || c.feature, el('small', { text: String(c.value) })]),
          el('span', { class: 'amt', text: `${positive ? '+' : '−'}${points.toFixed(1)} pts` }),
          el('span', { class: 'track' }, [
            el('b', { class: positive ? 'pos' : 'neg', vars: { '--w': `${(Math.abs(c.contribution) / largest) * 50}%` } }),
          ]),
        ]);
      }),
    );

    whyReasons.replaceChildren(
      ...(result.reasons || []).map((reason) =>
        el('li', { data: { impact: reason.impact || '' } }, [
          el('span', { text: reason.impact === 'positive' ? 'Strength' : `${reason.impact || 'note'} impact` }),
          el('p', { text: reason.reason }),
        ]),
      ),
    );
    whyEmpty.hidden = true;

    if (!reducedMotion) {
      gsap.fromTo($$('b', whyBars), { scaleX: 0 }, { scaleX: 1, duration: 1.1, ease: 'expo.out', stagger: 0.06, delay: 0.2 });
      gsap.fromTo($$('li', whyReasons), { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.8, ease: 'expo.out', stagger: 0.07, delay: 0.35 });
    } else {
      gsap.set($$('b', whyBars), { scaleX: 1 });
    }
  }

  function renderPlan(result) {
    // Prefer the structured plan; fall back to the plain list of sentences.
    const plan = Array.isArray(result.learning_plan) && result.learning_plan.length
      ? result.learning_plan
      : (result.learning_path || []).map((sentence, index) => {
          const cut = sentence.indexOf(':');
          const hasTitle = cut > 0 && cut < 28;
          return {
            horizon: `Step ${index + 1}`,
            title: hasTitle ? sentence.slice(0, cut) : '',
            detail: hasTitle ? sentence.slice(cut + 1).trim() : sentence,
          };
        });

    planSteps.replaceChildren(
      ...plan.map((step) =>
        el('li', {}, [
          el('span', { class: 'when mono', text: step.horizon || '' }),
          step.title ? el('span', { class: 'title', text: step.title }) : null,
          el('span', { class: 'detail', text: step.detail || '' }),
        ]),
      ),
    );
    planEmpty.hidden = true;
    if (!reducedMotion) {
      gsap.fromTo($$('li', planSteps), { opacity: 0, x: -14 }, { opacity: 1, x: 0, duration: 0.9, ease: 'expo.out', stagger: 0.08, delay: 0.3 });
    }
  }

  function render(result) {
    const predicted = result.prediction;
    const confidence = Number(result.confidence) || 0;
    lastClassIndex = Math.max(0, CLASSES.indexOf(predicted));

    readout.dataset.state = 'done';
    main.dataset.tone = predicted;
    riskBadge.dataset.tone = predicted;
    riskBadge.textContent = result.risk_level || RISK_LABEL[predicted] || '';
    idTag.textContent = result.prediction_id ? `Saved · #${result.prediction_id}` : '';

    classWord.style.setProperty('--len', String(Math.max(3, predicted.length))); // CSS sizes the word to fit one line
    if (reducedMotion) classWord.textContent = predicted;
    else {
      gsap.to(classWord, { duration: 1.1, scrambleText: { text: predicted, chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', speed: 0.45 } });
      gsap.fromTo(classWord, { rotateX: -80, y: 30, opacity: 0, transformPerspective: 900, transformOrigin: '50% 100%' }, { rotateX: 0, y: 0, opacity: 1, duration: 1.3, ease: 'expo.out' });
    }

    // When an academic rule overrides the model, a probability would be
    // misleading: the ring says "Rule" instead of a percentage.
    const adjustments = result.prediction_adjustments || [];
    const overridden = adjustments.length > 0 && result.model_prediction && result.model_prediction !== predicted;
    $('#ring').classList.toggle('is-rule', overridden);
    gsap.to(ringArc, { strokeDashoffset: overridden ? 0 : 100 - confidence, duration: reducedMotion ? 0 : 1.6, ease: 'expo.out' });
    if (overridden) {
      gsap.killTweensOf(ringValue);
      ringValue.textContent = 'Rule';
      ringValue.dataset.value = '0';
    } else {
      countTo(ringValue, confidence, { duration: 1.6 });
    }
    $('#ringUnit').textContent = overridden ? 'applied' : '% sure';
    renderProbabilities(result.class_probabilities || {}, predicted);
    if (orb) {
      const probabilities = result.class_probabilities || {};
      orb.setOverride(Boolean(overridden));
      orb.setPrediction({
        classIndex: lastClassIndex,
        confidence: overridden ? 1 : confidence / 100,
        probabilities: CLASSES.map((name) => Number(probabilities[name] || 0)),
      });
    }

    const ranked = Object.entries(result.class_probabilities || {}).sort((a, b) => b[1] - a[1]);
    const runnerUp = ranked.find(([name]) => name !== predicted);
    note.textContent = adjustments.length
      ? `${adjustments.join(' ')} The model on its own said ${result.model_prediction}${ranked[0] ? ` (${Math.round(ranked[0][1] * 100)}%)` : ''}.`
      : `${result.model_name || 'The model'} is ${Math.round(confidence)}% sure of this outcome.` +
        (runnerUp ? ` Next most likely: ${runnerUp[0]} at ${Math.round(runnerUp[1] * 100)}%.` : '');

    const labels = { critical: 'Act now', warning: 'Watch', info: 'Strength' };
    $('#advisories').replaceChildren(
      ...(result.advisories || []).map((item) =>
        el('li', { data: { severity: item.severity || 'warning' } }, [
          el('span', { text: labels[item.severity] || 'Note' }),
          el('p', { text: item.message }),
        ]),
      ),
    );

    renderWhy(result);
    renderPlan(result);
    focusParticle();
    for (const listener of listeners) listener(result);
  }

  function showError(error) {
    errorBox.hidden = false;
    errorBox.textContent = error.message || 'Something went wrong. Is the Flask server running?';
    for (const field of Object.keys(error.fields || {})) {
      const dial = $(`.dial[data-field="${field}"]`, form);
      if (dial) dial.classList.add('is-invalid');
    }
  }

  let busy = false;
  async function run() {
    if (busy) return;
    busy = true;
    clearErrors();
    button.classList.add('is-busy');
    readout.dataset.state = readout.dataset.state === 'idle' ? 'idle' : 'stale';
    const hadResult = readout.dataset.state !== 'idle';
    if (orb) orb.setState('thinking');
    try {
      render(await api.predict(read()));
    } catch (error) {
      if (orb) orb.setState(hadResult ? 'result' : 'idle');
      showError(error);
    } finally {
      busy = false;
      button.classList.remove('is-busy');
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run();
  });

  focusParticle();
  return { read, run, onResult: (listener) => listeners.add(listener) };
}
