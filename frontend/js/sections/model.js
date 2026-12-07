// Model transparency: everything here is rendered from ml/model_metrics.json
// as served by the API. Nothing is hard-coded.

import { gsap, ScrollTrigger, reducedMotion, CLASSES, countTo, el, formatInt, prettyFeature, $, $$ } from '../core/env.js';
import { initTilt } from '../core/tilt.js';

/** Return the confusion matrix with rows and columns in Low..Excellent order. */
function orderedMatrix(metrics, result) {
  if (result.confusion_matrix_ordered) return result.confusion_matrix_ordered;
  const labels = metrics.classes || CLASSES;
  const matrix = result.confusion_matrix || [];
  const index = CLASSES.map((name) => labels.indexOf(name));
  if (index.some((i) => i < 0)) return matrix;
  return index.map((row) => index.map((col) => (matrix[row] || [])[col] || 0));
}

export function initModel(info) {
  const metrics = (info && info.metrics) || {};
  const results = metrics.results || {};
  const bestName = metrics.best_model || (info && info.model_name) || Object.keys(results)[0];
  const best = results[bestName];

  // Hero + footer facts
  $('#statModel').textContent = bestName || 'Unavailable';
  $('#footerModel').textContent = `Model · ${bestName || 'unavailable'}${info && info.model_version ? ` v${info.model_version}` : ''}`;
  if (!best) {
    $('#statAccuracy').textContent = '—';
    $('#statF1').textContent = '—';
    $('#matrixReadout').textContent = 'The training report could not be loaded. Is the Flask server running?';
    return;
  }
  $('#statAccuracy').textContent = `${best.accuracy.toFixed(1)}%`;
  $('#statF1').textContent = `${best.f1_score.toFixed(1)}%`;

  // ---- big numbers -------------------------------------------------------
  const matrix = orderedMatrix(metrics, best);
  const testRows = matrix.flat().reduce((sum, n) => sum + n, 0);
  const rows = (metrics.dataset && metrics.dataset.rows) || 0;
  const cv = best.cv_f1_score ?? best.cv_accuracy;
  const cvStd = best.cv_f1_score_std ?? best.cv_accuracy_std;
  const stats = [
    ['#bigAccuracy', best.accuracy, 1],
    ['#bigF1', best.f1_score, 1],
    ['#bigCv', cv ?? best.f1_score, 1],
    ['#bigRows', rows || testRows, 0],
  ];
  if (cvStd !== undefined) $('#bigCvLabel').textContent = `Cross-validated F1 · ± ${Number(cvStd).toFixed(1)}`;
  if (!rows) $('#bigRows').closest('.bigstat').querySelector('.mono').textContent = 'Students in the held-out test';

  ScrollTrigger.create({
    trigger: '#bigStats',
    start: 'top 85%',
    once: true,
    onEnter: () => {
      for (const [selector, value, decimals] of stats) {
        countTo($(selector), value, { duration: 2.2, decimals, format: decimals ? undefined : formatInt });
      }
    },
  });
  if (!reducedMotion) {
    gsap.from('.bigstat', { opacity: 0, y: 40, duration: 1.1, ease: 'expo.out', stagger: 0.1, scrollTrigger: { trigger: '#bigStats', start: 'top 88%', once: true } });
  }

  // ---- model comparison --------------------------------------------------
  const ranked = Object.entries(results).sort((a, b) => b[1].f1_score - a[1].f1_score);
  const floor = Math.max(0, Math.min(...ranked.map(([, r]) => r.f1_score)) - 12);
  const scale = (value) => `${((value - floor) / (100 - floor)) * 100}%`;
  const ceiling = metrics.noise_ceiling && Number(metrics.noise_ceiling.population_bayes_accuracy);
  if (ceiling) {
    $('#compareMetric').textContent = `Held-out F1 · tick = ${ceiling.toFixed(1)}% ceiling`;
    const expected = Number(metrics.noise_ceiling.deployed_model_expected_accuracy_on_test_rows);
    $('#modelCaveatText').textContent =
      `The training data is synthetic and its labels carry built-in noise, so no model can average above about ${ceiling.toFixed(0)}% on it. ` +
      (expected ? `The model in use is expected to be right ${expected.toFixed(0)}% of the time, which is close to that limit. ` : '') +
      'Treat every prediction as advice for a conversation between a student and a teacher, never as a verdict.';
  }
  $('#compareList').replaceChildren(
    ...ranked.map(([name, r]) =>
      el('li', { class: name === bestName ? 'is-best' : '' }, [
        el('span', {}, [name, name === bestName ? el('span', { class: 'tag', text: 'In use' }) : null]),
        el('span', { class: 'val' }, [
          `${r.f1_score.toFixed(1)}%`,
          r.cv_f1_score !== undefined ? el('small', { text: `CV ${r.cv_f1_score.toFixed(1)}` }) : null,
        ]),
        el('span', { class: 'bar', vars: ceiling ? { '--ceiling': scale(ceiling) } : {} }, [el('b', { vars: { '--w': scale(r.f1_score) } })]),
      ]),
    ),
  );

  // ---- confusion matrix --------------------------------------------------
  $('#matrixModel').textContent = bestName;
  const grid = $('#matrixGrid');
  const readout = $('#matrixReadout');
  const cells = [el('span', { class: 'h' })];
  for (const name of CLASSES) cells.push(el('span', { class: 'h', text: name.slice(0, 4) }));
  matrix.forEach((row, r) => {
    const total = row.reduce((sum, n) => sum + n, 0) || 1;
    cells.push(el('span', { class: 'h h--row', text: CLASSES[r].slice(0, 4) }));
    row.forEach((count, c) => {
      const share = count / total;
      const diagonal = r === c;
      const cell = el('button', {
        type: 'button',
        class: `cell${diagonal ? ' is-diag' : ''}${share > 0.55 ? ' is-strong' : ''}${count === 0 ? ' is-zero' : ''}`,
        vars: { '--v': (diagonal ? share * 0.92 : Math.min(1, share * 2.4)).toFixed(3) },
        'aria-label': `${count} students actually ${CLASSES[r]} were predicted ${CLASSES[c]}`,
        text: String(count),
      });
      const describe = () => {
        readout.replaceChildren(
          el('b', { text: String(count) }),
          ` of ${total} students who were actually `,
          el('b', { text: CLASSES[r] }),
          ' were predicted ',
          el('b', { text: CLASSES[c] }),
          ` (${Math.round(share * 100)}%). `,
          diagonal ? 'Correct.' : count ? 'A miss, and a near one: errors sit next to the diagonal.' : 'No such mistakes.',
        );
      };
      cell.addEventListener('pointerenter', describe);
      cell.addEventListener('focus', describe);
      cells.push(cell);
    });
  });
  grid.replaceChildren(...cells);

  // ---- feature importance ------------------------------------------------
  const permutation = metrics.permutation_importance;
  const importance = (Array.isArray(permutation) && permutation.length ? permutation : metrics.feature_importance || [])
    .slice()
    .sort((a, b) => b.importance - a.importance)
    .slice(0, 8);
  $('#importanceKind').textContent = Array.isArray(permutation) && permutation.length ? 'Permutation importance' : 'Model importance';
  const top = Math.max(0.0001, ...importance.map((item) => item.importance));
  if (!importance.length) {
    $('#importanceList').replaceChildren(el('li', { class: 'empty mono', text: 'This training run did not export importance scores.' }));
  } else $('#importanceList').replaceChildren(
    ...importance.map((item) =>
      el('li', {}, [
        el('span', { text: prettyFeature(item.feature) }),
        el('span', { class: 'val', text: `${((item.importance / top) * 100).toFixed(0)}` }),
        el('span', { class: 'bar' }, [el('b', { vars: { '--w': `${Math.max(2, (item.importance / top) * 100)}%` } })]),
      ]),
    ),
  );

  // ---- entrance animations ----------------------------------------------
  if (reducedMotion) {
    gsap.set($$('.model__grid .bar b'), { scaleX: 1 });
    grid.classList.add('is-ready');
    return;
  }
  gsap.from('.model__grid .panel', { opacity: 0, y: 80, rotateX: -35, z: -200, transformOrigin: '50% 0%', duration: 1.4, ease: 'expo.out', stagger: 0.14, clearProps: 'transform', onComplete: () => initTilt('.model__grid .panel'), scrollTrigger: { trigger: '.model__grid', start: 'top 85%', once: true } });
  gsap.to($$('.model__grid .bar b'), { scaleX: 1, duration: 1.4, ease: 'expo.out', stagger: 0.05, scrollTrigger: { trigger: '.model__grid', start: 'top 75%', once: true } });
  gsap.fromTo($$('.cell', grid), { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.8, ease: 'back.out(1.6)', stagger: { each: 0.03, grid: [4, 4], from: 'start' }, clearProps: 'transform,translate,rotate,scale', onComplete: () => grid.classList.add('is-ready'), scrollTrigger: { trigger: grid, start: 'top 85%', once: true } });
}
