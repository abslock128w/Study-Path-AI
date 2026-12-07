// "Preview as student": the journey, read-only, the way a student gets it on /me. Steps are done,
// current or locked; only the current step is open, with its resource and a (disabled here)
// "Mark as done" button. The teacher can move the imaginary student along the route.

import { el, progressRing, icon } from '../app/ui.js';
import { KIND_LABEL, kindIcon, externalLink, fileLink, safeUrl, jbIcon, areaName } from './journey-common.js';

/**
 * journeyPreview({ title, description, area, by, steps: [{title, description, kind, resource_url, resource_label, file}] })
 * Returns a node. Steps are taken as they are in the draft, saved or not.
 */
export function journeyPreview({ title, description, area, by, steps }) {
  let at = 0; // index of the current step; steps.length = finished
  const ringBox = el('div', { class: 'jb-pv__ring' });
  const route = el('ol', { class: 'jb-pv__route', 'aria-label': 'Steps' });
  const status = el('p', { class: 'sr-only', 'aria-live': 'polite' });

  const select = el('select', { class: 'jb-select', id: 'jb-pv-at' }, [
    ...steps.map((s, i) => el('option', { value: String(i), text: `Step ${i + 1}${i === 0 ? ' (just started)' : ''}` })),
    el('option', { value: String(steps.length), text: 'Finished every step' }),
  ]);
  select.addEventListener('change', () => {
    at = Number(select.value);
    render();
    status.textContent = at >= steps.length ? 'Showing a student who finished.' : `Showing a student on step ${at + 1}.`;
  });

  function stepNode(step, i) {
    const state = i < at ? 'done' : i === at ? 'current' : 'locked';
    const marker = el('span', { class: 'jb-pv__marker', 'aria-hidden': 'true' },
      state === 'done' ? icon('check') : state === 'locked' ? icon('lock') : el('span', { text: String(i + 1) }));
    const stateText = state === 'done' ? 'Done' : state === 'current' ? 'Your next step' : 'Opens after the step before';
    const head = el('div', { class: 'jb-pv__head' }, [
      el('p', { class: 'mono jb-pv__kind' }, [kindIcon(step.kind), el('span', { text: `Step ${i + 1} · ${KIND_LABEL[step.kind] || step.kind}` })]),
      el('h3', { class: 'jb-pv__title', text: step.title || 'Untitled step' }),
      el('p', { class: 'mono jb-pv__state', text: stateText }),
    ]);
    const body = [];
    if (state === 'current') {
      if (step.description) body.push(el('p', { class: 'jb-pv__text', text: step.description }));
      const actions = el('div', { class: 'jb-pv__actions' });
      const url = safeUrl(step.resource_url);
      if (url) {
        const link = externalLink(url, step.resource_label || 'Open the resource', { className: 'btn btn--sm btn--ghost jb-pv__open' });
        actions.append(link);
      }
      if (step.file) {
        const f = fileLink(step.file, { className: 'btn btn--sm btn--ghost jb-pv__open' });
        if (f) actions.append(f);
      }
      if (!url && !step.file && step.kind === 'meet') actions.append(el('p', { class: 'jb-pv__meet', text: 'Meet your teacher for this step.' }));
      const done = el('button', { type: 'button', class: 'btn btn--sm btn--primary', disabled: '', 'aria-describedby': 'jb-pv-note' }, [icon('check'), el('span', { text: 'Mark as done' })]);
      actions.append(done);
      body.push(actions);
    }
    return el('li', { class: 'jb-pv__step', data: { state } }, [marker, el('div', { class: 'jb-pv__card' }, [head, ...body])]);
  }

  function render() {
    const done = Math.min(at, steps.length);
    ringBox.replaceChildren(progressRing({ value: done, max: steps.length || 1, size: 84, label: 'Journey progress', center: `${done}/${steps.length}` }));
    route.replaceChildren(...steps.map(stepNode), el('li', { class: 'jb-pv__step jb-pv__step--finish', data: { state: at >= steps.length ? 'done' : 'locked' } }, [
      el('span', { class: 'jb-pv__marker', 'aria-hidden': 'true' }, jbIcon('flag')),
      el('div', { class: 'jb-pv__card' }, el('p', { class: 'jb-pv__finish', text: at >= steps.length ? 'Journey finished. Well done.' : 'Finish' })),
    ]));
  }
  render();

  return el('div', { class: 'jb-pv' }, [
    el('div', { class: 'jb-pv__controls' }, [
      el('label', { for: select.id, class: 'mono jb-legend', text: 'Show it as a student on' }),
      select,
      el('p', { class: 'jb-pv__note', id: 'jb-pv-note', text: 'Students press "Mark as done" when they finish a step. Here it does nothing.' }),
    ]),
    el('article', { class: 'jb-pv__frame', 'aria-label': 'What a student sees' }, [
      el('header', { class: 'jb-pv__top' }, [
        el('div', {}, [
          el('p', { class: 'mono jb-pv__by', text: `${area ? `${areaName(area)} · ` : ''}Given by ${by || 'your teacher'}` }),
          el('h2', { class: 'jb-pv__name', text: title || 'Untitled journey' }),
          description ? el('p', { class: 'jb-pv__desc', text: description }) : null,
        ]),
        ringBox,
      ]),
      route,
    ]),
    status,
  ]);
}
