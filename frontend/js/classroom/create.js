// Create a classroom, in four short steps: name and section, VTU scheme, branch (only that scheme's
// branches), current semester (with the number of catalogue subjects, so the teacher can tell it
// is the right one). Used full-page when a teacher has no classroom, and inside a dialog from the
// classroom switcher.
//
// Endpoints: GET /api/catalogue/schemes, GET /api/catalogue/branches?scheme=,
// GET /api/catalogue/subjects?scheme=&branch=&semester=, POST /api/classrooms.

import { el } from '../core/env.js';
import { call } from '../core/session.js';
import {
  field, input, formAlert, setFieldError, clearFieldErrors, busy, buttonDone, describeError, swap, shake, lines,
  revealLines, skeleton, errorState, toast,
} from '../app/ui.js';
import { motionOK } from '../app/motion.js';
import { icon, btn, announce, count } from './util.js';

const STEPS = ['Name', 'Scheme', 'Branch', 'Semester'];
const FIELD_STEP = { name: 0, section: 0, scheme: 1, branch: 2, semester: 3 };

let uid = 0;

export function renderCreate({ onCreated, compact = false } = {}) {
  uid += 1;
  const id = (name) => `cc${uid}-${name}`;
  const state = { step: 0, name: '', section: '', scheme: '', branch: null, semester: null };
  const cache = { schemes: null, branches: new Map(), subjects: new Map() };

  const alert = formAlert();
  const stepItems = STEPS.map((label, i) => el('li', { class: 'cr-stepper__item' }, [
    el('span', { class: 'mono cr-stepper__no', text: String(i + 1).padStart(2, '0') }),
    el('span', { class: 'cr-stepper__label', text: label }),
  ]));
  const fill = el('i');
  const stepper = el('div', { class: 'cr-stepper' }, [
    el('ol', { class: 'cr-stepper__list', 'aria-label': 'Steps to create a classroom' }, stepItems),
    el('div', { class: 'cr-stepper__track', 'aria-hidden': 'true' }, fill),
  ]);
  const stage = el('div', { class: 'cr-create__stage' });
  const form = el('form', { class: 'cr-create__form', novalidate: '', 'aria-label': 'Create a classroom' }, [stepper, alert.node, stage]);

  // ----- step 1: name and section
  const nameInput = input({ name: 'name', maxlength: 120, autocomplete: 'off', placeholder: 'CSE 6A', id: id('name') });
  const sectionInput = input({ name: 'section', maxlength: 10, autocomplete: 'off', placeholder: 'A', id: id('section') });

  function stepName() {
    nameInput.value = state.name;
    sectionInput.value = state.section;
    return panel('What is the class called?', 'Students see this name when they join.', [
      field('Class name', nameInput, { hint: 'For example CSE 6A or ISE 2024 batch.' }),
      field('Section', sectionInput, { optional: true, hint: 'A letter or short code, for example A.' }),
    ]);
  }

  // ----- step 2: scheme
  function stepScheme() {
    const box = el('div', { class: 'cr-choices' }, skeleton({ kind: 'text', lines: 3, label: 'Loading schemes' }));
    const node = panel('Which VTU scheme?', 'The scheme decides the subjects, their codes and the pass marks.', [box]);
    (cache.schemes ? Promise.resolve(cache.schemes) : call('/api/catalogue/schemes').then((d) => (cache.schemes = d.schemes || [])))
      .then((schemes) => {
        if (!schemes.length) {
          box.replaceChildren(el('p', { class: 'cr-note cr-note--warn', text: 'The subject catalogue is empty, so no scheme can be chosen. Ask the admin to load data/vtu/subjects.csv.' }));
          return;
        }
        box.replaceChildren(radioGroup({
          legend: 'Scheme', name: 'scheme', className: 'cr-choices--cards',
          options: schemes.map((s) => ({ value: s.scheme, label: `${s.scheme} scheme`, meta: count(s.branches, 'branch', 'branches') })),
          value: state.scheme,
          onChange: (value) => {
            if (value !== state.scheme) {
              state.branch = null;
              state.semester = null;
            }
            state.scheme = value;
          },
        }));
      })
      .catch((error) => box.replaceChildren(errorState(error, () => go(1))));
    return node;
  }

  // ----- step 3: branch
  function stepBranch() {
    const box = el('div', { class: 'cr-choices' }, skeleton({ kind: 'text', lines: 4, label: 'Loading branches' }));
    const search = el('input', { type: 'search', class: 'tbl__filter-input', placeholder: 'Find a branch', 'aria-label': 'Find a branch by code or name', autocomplete: 'off', spellcheck: 'false' });
    const node = panel(`Which branch, in the ${state.scheme} scheme?`, 'Only branches of this scheme are listed.', [
      el('label', { class: 'tbl__filter cr-create__find' }, [icon('search'), search]),
      box,
    ]);
    const load = cache.branches.has(state.scheme)
      ? Promise.resolve(cache.branches.get(state.scheme))
      : call(`/api/catalogue/branches?scheme=${encodeURIComponent(state.scheme)}`).then((d) => {
        cache.branches.set(state.scheme, d.branches || []);
        return d.branches || [];
      });
    load.then((branches) => {
      const group = radioGroup({
        legend: 'Branch', name: 'branch', className: 'cr-choices--list',
        options: branches.map((b) => ({ value: b.code, label: b.name, code: b.code })),
        value: state.branch ? state.branch.code : '',
        onChange: (value) => {
          const next = branches.find((b) => b.code === value) || null;
          if (!state.branch || !next || next.code !== state.branch.code) state.semester = null;
          state.branch = next;
        },
      });
      const none = el('p', { class: 'cr-note', hidden: '', text: 'No branch matches. Try the code, for example CSE.' });
      search.addEventListener('input', () => {
        const q = search.value.trim().toLowerCase();
        let shown = 0;
        for (const item of group.querySelectorAll('.cr-choice')) {
          const on = !q || item.dataset.search.includes(q);
          item.hidden = !on;
          if (on) shown += 1;
        }
        none.hidden = shown > 0;
      });
      box.replaceChildren(group, none);
    }).catch((error) => box.replaceChildren(errorState(error, () => go(2))));
    return node;
  }

  // ----- step 4: semester and the subject count
  function stepSemester() {
    const b = state.branch;
    const info = el('div', { class: 'cr-create__subjects', 'aria-live': 'polite' });
    const sems = (b.semesters && b.semesters.length ? b.semesters : [1, 2, 3, 4, 5, 6, 7, 8]);
    const group = radioGroup({
      legend: 'Current semester', name: 'semester', className: 'cr-choices--chips',
      options: sems.map((n) => ({ value: String(n), label: `Semester ${n}` })),
      value: state.semester ? String(state.semester) : '',
      onChange: (value) => {
        state.semester = Number(value);
        showSubjects();
      },
    });
    function showSubjects() {
      if (!state.semester) {
        info.replaceChildren(el('p', { class: 'cr-note', text: 'Pick the semester the class is in now. You can move it on later.' }));
        return;
      }
      const key = `${state.scheme}|${b.code}|${state.semester}`;
      const sem = state.semester;
      info.replaceChildren(skeleton({ kind: 'text', lines: 2, label: 'Counting subjects' }));
      const load = cache.subjects.get(key) || call(`/api/catalogue/subjects?scheme=${encodeURIComponent(state.scheme)}&branch=${encodeURIComponent(b.code)}&semester=${sem}`).then((d) => d.subjects || []);
      cache.subjects.set(key, load);
      load.then((subjects) => {
        if (state.semester !== sem) return;
        const core = subjects.filter((s) => !s.elective).length;
        const electives = subjects.length - core;
        info.replaceChildren(...[
          el('p', { class: 'cr-create__count' }, [
            el('b', { class: 'display', text: String(subjects.length) }),
            el('span', { text: subjects.length === 1 ? 'subject' : 'subjects' }),
          ]),
          el('p', { class: 'cr-note', text: subjects.length
            ? `The VTU ${state.scheme} catalogue lists ${subjects.length} for ${b.code}, semester ${sem}${electives ? `: ${core} core and ${electives} electives` : ''}.`
            : `The catalogue has no subjects for ${b.code}, semester ${sem}. Check the scheme and branch.` }),
          subjects.length ? el('ul', { class: 'cr-create__list' }, subjects.slice(0, 6).map((s) => el('li', {}, [el('span', { class: 'mono', text: s.code }), el('span', { text: s.title })]))) : null,
          subjects.length > 6 ? el('p', { class: 'cr-note', text: `and ${subjects.length - 6} more` }) : null,
        ].filter(Boolean));
      }).catch((error) => {
        cache.subjects.delete(key);
        info.replaceChildren(el('p', { class: 'cr-note cr-note--warn', text: `The subject count did not load. ${describeError(error)}` }));
      });
    }
    showSubjects();
    return panel('Which semester is it in now?', `${b.name} (${b.code}), ${state.scheme} scheme.`, [
      group,
      info,
      el('dl', { class: 'cr-create__review' }, [
        el('div', {}, [el('dt', { class: 'mono', text: 'Class' }), el('dd', { text: state.section ? `${state.name}, section ${state.section}` : state.name })]),
        el('div', {}, [el('dt', { class: 'mono', text: 'Scheme and branch' }), el('dd', { text: `${state.scheme} · ${b.code}` })]),
      ]),
    ]);
  }

  const builders = [stepName, stepScheme, stepBranch, stepSemester];

  // ----- shared parts
  function panel(title, text, children) {
    const back = state.step > 0 ? btn('Back', { icon: 'back', onClick: () => go(state.step - 1, -1) }) : null;
    const last = state.step === STEPS.length - 1;
    const next = btn(last ? 'Create classroom' : 'Next', { icon: last ? 'check' : 'arrow', kind: 'primary', type: 'submit' });
    return el('fieldset', { class: 'cr-create__step' }, [
      el('legend', { class: 'sr-only', text: `Step ${state.step + 1} of ${STEPS.length}: ${STEPS[state.step]}` }),
      el('h2', { class: 'cr-create__title', tabindex: '-1', text: title }),
      el('p', { class: 'cr-create__text', text }),
      ...children,
      el('p', { class: 'fld__error cr-create__error', 'aria-live': 'polite' }),
      el('div', { class: 'cr-create__nav' }, [back, next]),
    ]);
  }

  function radioGroup({ legend, name, options, value, onChange, className }) {
    const group = el('div', { class: `cr-choice-group ${className}`, role: 'radiogroup', 'aria-label': legend });
    options.forEach((o, i) => {
      const radio = el('input', { type: 'radio', name: `${name}-${uid}`, value: o.value, id: id(`${name}-${i}`), class: 'cr-choice__input' });
      if (o.value === value) radio.checked = true;
      radio.addEventListener('change', () => {
        onChange(radio.value);
        stageError('');
      });
      group.append(el('label', { class: 'cr-choice', for: radio.id, data: { search: `${o.code || ''} ${o.label}`.toLowerCase() } }, [
        radio,
        el('span', { class: 'cr-choice__body' }, [
          o.code ? el('span', { class: 'mono cr-choice__code', text: o.code }) : null,
          el('span', { class: 'cr-choice__label', text: o.label }),
          o.meta ? el('span', { class: 'mono cr-choice__meta', text: o.meta }) : null,
        ]),
        icon('check', { className: 'cr-choice__tick' }),
      ]));
    });
    return group;
  }

  function stageError(message) {
    const line = stage.querySelector('.cr-create__error');
    if (line) line.textContent = message;
  }

  function paintStepper() {
    stepItems.forEach((item, i) => {
      item.classList.toggle('is-current', i === state.step);
      item.classList.toggle('is-done', i < state.step);
      if (i === state.step) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
    fill.style.transform = `scaleX(${(state.step + 1) / STEPS.length})`;
  }

  async function go(step, direction = 1, { focus = true } = {}) {
    state.step = step;
    paintStepper();
    const node = builders[step]();
    await swap(stage, node, { axis: 'x', direction });
    if (focus) {
      const target = step === 0 ? nameInput : node.querySelector('.cr-create__title');
      if (target) target.focus({ preventScroll: false });
    }
    announce(`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}.`);
  }

  function checkStep() {
    clearFieldErrors(form);
    if (state.step === 0) {
      state.name = nameInput.value.trim();
      state.section = sectionInput.value.trim();
      if (!state.name) {
        setFieldError(nameInput, 'Enter a name for the class.');
        nameInput.focus();
        return false;
      }
      return true;
    }
    if (state.step === 1 && !state.scheme) return stageError('Pick a scheme to carry on.'), false;
    if (state.step === 2 && !state.branch) return stageError('Pick a branch to carry on.'), false;
    if (state.step === 3 && !state.semester) return stageError('Pick the current semester.'), false;
    return true;
  }

  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    alert.clear();
    if (!checkStep()) {
      shake(stage.firstElementChild);
      return;
    }
    if (state.step < STEPS.length - 1) {
      go(state.step + 1, 1);
      return;
    }
    const button = stage.querySelector('button[type="submit"]');
    sending = true;
    const done = busy(button, 'Creating');
    try {
      const json = { name: state.name, scheme: state.scheme, branch: state.branch.code, semester: state.semester };
      if (state.section) json.section = state.section;
      const data = await call('/api/classrooms', { method: 'POST', json });
      buttonDone(button, 'Created');
      announce(`${data.classroom.name} is ready.`);
      toast(`${data.classroom.name} is ready. Next, add your students.`, { kind: 'ok' });
      setTimeout(() => onCreated && onCreated(data.classroom), motionOK ? 650 : 0);
    } catch (error) {
      sending = false;
      done();
      if (error.status === 400 && error.fields) {
        const names = Object.keys(error.fields);
        const target = Math.min(...names.map((n) => (n in FIELD_STEP ? FIELD_STEP[n] : 3)));
        const message = names.map((n) => error.fields[n]).join(' ');
        if (target !== state.step) await go(target, -1);
        if (target === 0) {
          if (error.fields.name) setFieldError(nameInput, error.fields.name);
          if (error.fields.section) setFieldError(sectionInput, error.fields.section);
        } else stageError(message);
      } else if (error.status === 403) {
        alert.show('Only teachers and admins can create classrooms.');
      } else alert.show(describeError(error));
      shake(stage.firstElementChild);
    }
  });

  const parts = [];
  if (!compact) {
    const title = el('h1', { class: 'display cr-create__headline' }, lines(['Create your', el('em', { class: 'serif', text: 'classroom.' })]));
    parts.push(el('div', { class: 'cr-create__intro' }, [
      el('p', { class: 'mono cr-head__kicker', text: 'Class teacher · first steps' }),
      title,
      el('p', { class: 'cr-create__lede', text: 'Four short steps. Then import your roster, share the join code, and upload marks when you have them.' }),
    ]));
    requestAnimationFrame(() => revealLines(title));
  }
  parts.push(form);
  const root = el('div', { class: `cr-create${compact ? ' cr-create--compact' : ''}` }, parts);
  paintStepper();
  stage.append(builders[0]());
  return root;
}
