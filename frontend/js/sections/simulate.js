// What-if simulator: the same model re-run on four improved versions of the
// student currently in the instrument.

import { gsap, reducedMotion, CLASSES, el, $, $$ } from '../core/env.js';
import { api } from '../core/api.js';
import { initTilt } from '../core/tilt.js';

const FIELD_NAMES = {
  attendance: 'Attendance',
  study_hours: 'Study hours',
  assignment_score: 'Assignments',
  internal_score: 'Internals',
  previous_marks: 'Previous marks',
  backlogs: 'Backlogs',
};

function miniBars(probabilities) {
  return el(
    'div',
    { class: 'minibars', role: 'img', 'aria-label': CLASSES.map((c) => `${c} ${Math.round((probabilities[c] || 0) * 100)}%`).join(', ') },
    CLASSES.map((name) =>
      el('span', { data: { class: name } }, [el('i', { class: 'fill', vars: { '--v': '0' }, data: { v: String(probabilities[name] || 0) } })]),
    ),
  );
}

function growBars(root) {
  // Set on the next frame so the CSS transition runs.
  requestAnimationFrame(() => {
    for (const bar of $$('.fill', root)) bar.style.setProperty('--v', bar.dataset.v);
  });
}

export function initSimulate(predictor) {
  const button = $('#simulateBtn');
  const errorBox = $('#simulateError');
  const list = $('#scenarioList');
  const baseClass = $('#baseClass');
  const baseMeta = $('#baseMeta');
  const baseProbs = $('#baseProbs');
  const baseCard = $('.scenario--base');

  function renderBaseline(baseline) {
    baseCard.dataset.tone = baseline.prediction;
    baseClass.textContent = baseline.prediction;
    baseMeta.textContent = `${baseline.risk_level} · ${Math.round(baseline.confidence)}% sure`;
    baseProbs.replaceChildren(miniBars(baseline.class_probabilities || {}));
    growBars(baseProbs);
  }

  function scenarioCard(scenario, baseline) {
    const shift = CLASSES.indexOf(scenario.prediction) - CLASSES.indexOf(baseline.prediction);
    const delta =
      shift > 0 ? `Up ${shift} level${shift > 1 ? 's' : ''}` : shift < 0 ? `Down ${-shift} level${shift < -1 ? 's' : ''}` : 'Same outcome';
    const confidenceShift = Math.round(scenario.confidence - baseline.confidence);

    return el('article', { class: 'scenario panel', data: { tone: scenario.prediction } }, [
      el('p', { class: 'mono', text: scenario.name }),
      el('p', { class: 'scenario__flow' }, [
        el('span', { class: 'from', text: baseline.prediction }),
        el('span', { class: 'arrow', text: '→' }),
        el('span', { class: 'to display', text: scenario.prediction }),
      ]),
      el('span', {
        class: 'badge mono scenario__delta',
        data: shift > 0 ? { tone: 'Excellent' } : shift < 0 ? { tone: 'Low' } : {},
        text: shift === 0 && confidenceShift !== 0 ? `${delta} · ${confidenceShift > 0 ? '+' : ''}${confidenceShift}% sure` : delta,
      }),
      el('ul', { class: 'scenario__changes' },
        Object.entries(scenario.changes || {}).map(([field, value]) =>
          el('li', {}, [`${FIELD_NAMES[field] || field} → `, el('b', { text: String(value) })]),
        ),
      ),
      miniBars(scenario.class_probabilities || {}),
    ]);
  }

  let busy = false;
  async function run() {
    if (busy) return;
    busy = true;
    errorBox.hidden = true;
    button.classList.add('is-busy');
    try {
      const data = await api.simulate(predictor.read());
      renderBaseline(data.baseline);
      const cards = data.scenarios.map((scenario) => scenarioCard(scenario, data.baseline));
      list.replaceChildren(...cards);
      growBars(list);
      if (!reducedMotion) {
        gsap.fromTo(cards, { opacity: 0, rotateY: -95, z: -160, transformOrigin: '0% 50%' }, { opacity: 1, rotateY: 0, z: 0, duration: 1.3, ease: 'expo.out', stagger: 0.12, clearProps: 'transform', onComplete: () => initTilt('.scenarios .scenario') });
      } else {
        initTilt('.scenarios .scenario');
      }
    } catch (error) {
      errorBox.hidden = false;
      errorBox.textContent = error.message || 'Could not run the simulation.';
    } finally {
      busy = false;
      button.classList.remove('is-busy');
    }
  }

  button.addEventListener('click', run);

  // Keep the "Today" card in step with the latest prediction.
  predictor.onResult((result) => {
    renderBaseline({
      prediction: result.prediction,
      risk_level: result.risk_level,
      confidence: result.confidence,
      class_probabilities: result.class_probabilities,
    });
  });
}
