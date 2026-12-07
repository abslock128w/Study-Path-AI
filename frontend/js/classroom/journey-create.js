// "New journey": a drawer with three starts. (a) from a template (one per subject area, with how
// many of this class's students are weak in it and a preview of its steps), (b) blank,
// (c) a copy of a journey that already exists.
// API: POST /api/classrooms/:id/journeys {title, area?, description?, steps?, template?}.

import { el, drawer, segmented, field, input, toast, formAlert, describeError, setFieldErrors, clearFieldErrors, setFieldError } from '../app/ui.js';
import { api, LIMITS, AREAS, areaName, KIND_LABEL, kindIcon, studentsWord, counter } from './journey-common.js';

/**
 * openCreate({ ctx, templates, journeys, mode: 'template' | 'blank' | 'copy', area, copyFrom, onCreated(journey) })
 * Resolves with the created journey (staff detail) or undefined.
 */
export async function openCreate({ ctx, templates = [], journeys = [], mode = 'template', area, copyFrom, onCreated } = {}) {
  let students = [];
  try {
    students = await ctx.students();
  } catch {
    students = [];
  }
  const weakCount = (a) => students.filter((s) => (s.weak_areas || []).includes(a)).length;
  const sorted = templates.slice().sort((a, b) => weakCount(b.area) - weakCount(a.area) || areaName(a.area).localeCompare(areaName(b.area)));
  let chosenArea = area && sorted.some((t) => t.area === area) ? area : sorted[0] && sorted[0].area;
  if (!templates.length && mode === 'template') mode = 'blank';
  if (!journeys.length && mode === 'copy') mode = 'blank';

  const alert = formAlert();
  const form = el('form', { class: 'jb-create', novalidate: '' });
  form.addEventListener('submit', (event) => event.preventDefault());

  // ----- (a) template
  const titleT = input({ name: 'title', maxlength: String(LIMITS.title), autocomplete: 'off', required: '' });
  let titleTouched = false;
  titleT.addEventListener('input', () => {
    titleTouched = true;
  });
  const tplList = el('div', { class: 'jb-tpl-list', role: 'radiogroup', 'aria-label': 'Subject area' });
  const preview = el('div', { class: 'jb-tpl-preview', 'aria-live': 'polite' });
  for (const t of sorted) {
    const n = weakCount(t.area);
    const radio = el('input', { type: 'radio', name: 'jb-template', value: t.area, id: `jb-tpl-${t.area}`, class: 'jb-tpl__input' });
    radio.checked = t.area === chosenArea;
    radio.addEventListener('change', () => {
      chosenArea = t.area;
      showTemplate();
    });
    tplList.append(el('div', { class: 'jb-tpl' }, [
      radio,
      el('label', { for: radio.id, class: 'jb-tpl__label' }, [
        el('span', { class: 'jb-tpl__area', text: areaName(t.area) }),
        el('span', { class: 'jb-tpl__weak mono', data: { has: String(n > 0) }, text: n ? `${n} weak` : 'None weak' }),
      ]),
    ]));
  }
  function showTemplate() {
    const t = sorted.find((x) => x.area === chosenArea);
    if (!t) {
      preview.replaceChildren();
      return;
    }
    if (!titleTouched) titleT.value = t.title;
    const n = weakCount(t.area);
    preview.replaceChildren(
      el('div', { class: 'jb-tpl-preview__head' }, [
        el('p', { class: 'mono jb-tpl-preview__kicker', text: `${areaName(t.area)} · ${t.steps.length} steps` }),
        el('h3', { class: 'jb-tpl-preview__title', text: t.title }),
        el('p', { class: 'jb-tpl-preview__text', text: t.description }),
        el('p', { class: 'jb-tpl-preview__weak', text: n
          ? `${studentsWord(n)} in ${ctx.isClassTeacher ? 'this class' : 'your group'} ${n === 1 ? 'is' : 'are'} weak in ${areaName(t.area).toLowerCase()}.`
          : `Nobody in ${ctx.isClassTeacher ? 'this class' : 'your group'} is weak in ${areaName(t.area).toLowerCase()} right now.` }),
      ]),
      el('ol', { class: 'jb-tpl-steps' }, t.steps.map((s, i) => el('li', { class: 'jb-tpl-step' }, [
        el('span', { class: 'jb-tpl-step__no mono', 'aria-hidden': 'true', text: String(i + 1).padStart(2, '0') }),
        el('span', { class: 'jb-tpl-step__kind', title: KIND_LABEL[s.kind] || s.kind }, kindIcon(s.kind)),
        el('span', { class: 'jb-tpl-step__title' }, [
          el('span', { class: 'sr-only', text: `${KIND_LABEL[s.kind] || s.kind}: ` }),
          s.title,
        ]),
      ]))),
    );
  }
  const titleTCount = counter(titleT, LIMITS.title);
  const tplPanel = el('div', { class: 'jb-create__panel' }, [
    el('p', { class: 'mono jb-legend', id: 'jb-tpl-legend', text: 'Pick a subject area' }),
    tplList,
    preview,
    field('Journey title', titleT, { hint: 'Students see this title. You can change everything after it is made.' }),
  ]);
  titleT.closest('.fld').querySelector('.fld__label').append(titleTCount.node);

  // ----- (b) blank
  const titleB = input({ name: 'title', maxlength: String(LIMITS.title), autocomplete: 'off', required: '' });
  const areaB = el('select', { name: 'area' }, [
    el('option', { value: '', text: 'No area' }),
    ...AREAS.map((a) => el('option', { value: a, text: areaName(a) })),
  ]);
  if (area) areaB.value = area;
  const descB = el('textarea', { name: 'description', maxlength: String(LIMITS.description), rows: '3' });
  const blankPanel = el('div', { class: 'jb-create__panel' }, [
    field('Journey title', titleB, { hint: 'For example: Data structures, back on track' }),
    field('Subject area', areaB, { optional: true }),
    field('What it is for', descB, { optional: true, hint: 'One or two lines that students read first.' }),
    el('p', { class: 'jb-assign__note', text: 'You add the steps next, in the builder.' }),
  ]);

  // ----- (c) copy
  const fromSelect = el('select', { name: 'copy_from' }, journeys.map((j) => el('option', { value: String(j.id), text: `${j.title} (${j.steps} steps)` })));
  if (copyFrom) fromSelect.value = String(copyFrom);
  const titleC = input({ name: 'title', maxlength: String(LIMITS.title), autocomplete: 'off', required: '' });
  let titleCTouched = false;
  titleC.addEventListener('input', () => {
    titleCTouched = true;
  });
  const syncCopyTitle = () => {
    const j = journeys.find((x) => String(x.id) === fromSelect.value);
    if (j && !titleCTouched) titleC.value = `Copy of ${j.title}`.slice(0, LIMITS.title);
  };
  fromSelect.addEventListener('change', syncCopyTitle);
  syncCopyTitle();
  const copyPanel = el('div', { class: 'jb-create__panel' }, [
    field('Copy this journey', fromSelect),
    field('Title of the copy', titleC),
    el('p', { class: 'jb-assign__note', text: 'The copy gets the same steps and links. Nobody is on it until you give it to students.' }),
  ]);

  const panels = { template: tplPanel, blank: blankPanel, copy: copyPanel };
  const holder = el('div', { class: 'jb-create__holder' });
  const options = [
    templates.length ? { value: 'template', label: 'From a template' } : null,
    { value: 'blank', label: 'Blank' },
    journeys.length ? { value: 'copy', label: 'Copy a journey' } : null,
  ].filter(Boolean);
  const modes = segmented({
    label: 'How to start', name: 'jb-create-mode', value: mode, options,
    onChange: (value) => {
      mode = value;
      alert.clear();
      clearFieldErrors(form);
      holder.replaceChildren(panels[mode]);
    },
  });
  holder.replaceChildren(panels[mode]);
  if (mode === 'template') showTemplate();
  else if (templates.length) showTemplate();
  form.append(alert.node, modes.node, holder);

  async function create() {
    alert.clear();
    clearFieldErrors(form);
    const classroomId = ctx.classroom.id;
    let body;
    if (mode === 'template') {
      const title = titleT.value.trim();
      if (!title) {
        setFieldError(titleT, 'Give the journey a title.');
        titleT.focus();
        return null;
      }
      body = { template: chosenArea, title };
    } else if (mode === 'blank') {
      const title = titleB.value.trim();
      if (!title) {
        setFieldError(titleB, 'Give the journey a title.');
        titleB.focus();
        return null;
      }
      body = { title, description: descB.value.trim() };
      if (areaB.value) body.area = areaB.value;
    } else {
      const title = titleC.value.trim();
      if (!title) {
        setFieldError(titleC, 'Give the copy a title.');
        titleC.focus();
        return null;
      }
      const source = await api.journey(fromSelect.value);
      const j = source.journey;
      body = {
        title,
        description: j.description || '',
        steps: j.steps.map((s) => ({
          title: s.title, description: s.description || '', kind: s.kind,
          resource_url: s.resource_url || '', resource_label: s.resource_label || '',
          ...(s.file ? { file_id: s.file.id } : {}),
        })),
      };
      if (j.area) body.area = j.area;
    }
    const answer = await api.createJourney(classroomId, body);
    return answer.journey;
  }

  let created;
  const dialog = drawer({
    kicker: 'New journey',
    title: 'Start a journey',
    content: form,
    actions: [
      { label: 'Cancel', value: undefined, kind: 'ghost' },
      {
        label: 'Create journey',
        kind: 'primary',
        onClick: async (close) => {
          try {
            const journey = await create();
            if (!journey) return;
            created = journey;
            toast('Journey created. Check the steps, then give it to students.', { kind: 'ok' });
            ctx.emit('journeys:changed', { journeyId: journey.id, reason: 'created' });
            close(journey);
          } catch (error) {
            if (error.fields) {
              const { unmatched } = setFieldErrors(form, error.fields);
              const rest = Object.values(unmatched);
              if (rest.length) alert.show(rest.join(' '));
            } else {
              alert.show(describeError(error, 'The journey was not created. Try again.'));
            }
          }
        },
      },
    ],
  });
  dialog.node.classList.add('jb-dialog');
  await dialog.closed;
  if (created && onCreated) onCreated(created);
  return created;
}
