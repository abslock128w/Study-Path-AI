// "Give this journey to students": a drawer with three ways to choose who gets it.
//   (a) hand-picked students, (b) a rule: everyone weak in an area / everyone at high risk,
//   (c) everyone: the whole class, or for a mentor all of their mentees.
// Before anything is sent, the drawer shows exactly who will get it and who already has it.
// API: POST /api/journeys/:jid/assign {student_ids | weak_area | everyone}.

import { el, drawer, segmented, toast, formAlert, describeError, riskChip } from '../app/ui.js';
import { api, areaName, AREAS, studentsWord, announce } from './journey-common.js';
import { studentPicker } from './journey-picker.js';

/**
 * openAssign({ ctx, journey, preselect: [studentId], onDone(result) })
 * `journey` is the staff detail (GET /api/journeys/:jid) with `assignments`.
 * Resolves when the drawer closes, with the API result or undefined.
 */
export async function openAssign({ ctx, journey, preselect = [], onDone }) {
  let students = [];
  try {
    students = await ctx.students();
  } catch (error) {
    toast(describeError(error, 'The student list did not load. Try again.'), { kind: 'error' });
    return undefined;
  }
  const mentor = !ctx.isClassTeacher;
  const hasIt = new Map((journey.assignments || []).map((a) => [a.student_id, 'Has it']));
  const byId = new Map(students.map((s) => [s.id, s]));
  const weakCount = (area) => students.filter((s) => (s.weak_areas || []).includes(area)).length;

  let mode = 'pick';
  let ruleKind = 'weak';
  const areasWithWeak = AREAS.filter((a) => weakCount(a) > 0);
  let ruleArea = journey.area && AREAS.includes(journey.area) ? journey.area : areasWithWeak[0] || 'mathematics';

  const alert = formAlert();
  const live = el('p', { class: 'sr-only', 'aria-live': 'polite' });
  const summary = el('p', { class: 'jb-assign__summary', 'aria-live': 'polite' });
  const panel = el('div', { class: 'jb-assign__panel' });

  // (a) hand-picked
  const picker = studentPicker({
    students, selected: preselect, locked: hasIt, area: journey.area, label: 'Students', onChange: update,
  });

  // (b) rules
  const areaSelect = el('select', { class: 'jb-select', id: 'jb-rule-area', 'aria-label': 'Area' },
    AREAS.map((a) => el('option', { value: a, text: `${areaName(a)} (${weakCount(a)} weak)` })));
  areaSelect.value = ruleArea;
  areaSelect.addEventListener('change', () => {
    ruleArea = areaSelect.value;
    ruleRadios[0].checked = true;
    ruleKind = 'weak';
    update();
  });
  const ruleRadio = (value, text, extra) => {
    const input = el('input', { type: 'radio', name: 'jb-rule', value, id: `jb-rule-${value}` });
    input.checked = value === ruleKind;
    input.addEventListener('change', () => {
      ruleKind = value;
      update();
    });
    return el('div', { class: 'jb-radio-card' }, [
      input,
      el('label', { for: input.id, class: 'jb-radio-card__label' }, [el('span', { class: 'jb-radio-card__dot', 'aria-hidden': 'true' }), el('span', { text })]),
      extra || null,
    ]);
  };
  const ruleWeak = ruleRadio('weak', 'Everyone weak in an area', el('div', { class: 'jb-radio-card__extra' }, areaSelect));
  const ruleHigh = ruleRadio('high', `Everyone at high risk (${students.filter((s) => s.risk === 'high').length})`);
  const ruleRadios = [ruleWeak.querySelector('input'), ruleHigh.querySelector('input')];
  const ruleList = el('ul', { class: 'jb-who', 'aria-label': 'Who this rule picks' });
  const rulePanel = el('fieldset', { class: 'jb-assign__rules' }, [
    el('legend', { class: 'mono jb-legend', text: 'Rule' }),
    ruleWeak,
    ruleHigh,
    el('p', { class: 'mono jb-legend', text: 'Who that is today' }),
    ruleList,
  ]);

  // (c) everyone
  const allList = el('ul', { class: 'jb-who', 'aria-label': mentor ? 'All your mentees' : 'The whole class' });
  const allPanel = el('div', { class: 'jb-assign__all' }, [
    el('p', { class: 'jb-assign__note', text: mentor
      ? 'Every one of your mentees gets this journey.'
      : 'Every student in the class gets this journey. Students added to the roster later need it given again.' }),
    allList,
  ]);

  function whoList(list, target) {
    const items = target.map((s) => el('li', { class: 'jb-who__item', data: { has: String(hasIt.has(s.id)) } }, [
      el('span', { class: 'jb-who__name', text: s.name }),
      el('span', { class: 'jb-who__usn mono', text: s.usn }),
      hasIt.has(s.id) ? el('span', { class: 'jb-who__has mono', text: 'Has it' }) : riskChip(s.risk),
    ]));
    list.replaceChildren(...(items.length ? items : [el('li', { class: 'jb-who__none', text: 'Nobody, today.' })]));
  }

  /** The students the current choice would reach: { target, fresh, body }. */
  function current() {
    if (mode === 'pick') {
      const target = picker.selected.map((sid) => byId.get(sid)).filter(Boolean);
      const fresh = target.filter((s) => !hasIt.has(s.id));
      return { target, fresh, body: { student_ids: fresh.map((s) => s.id) } };
    }
    if (mode === 'rule') {
      if (ruleKind === 'weak') {
        const target = students.filter((s) => (s.weak_areas || []).includes(ruleArea));
        const fresh = target.filter((s) => !hasIt.has(s.id));
        return { target, fresh, body: { weak_area: ruleArea } };
      }
      const target = students.filter((s) => s.risk === 'high');
      const fresh = target.filter((s) => !hasIt.has(s.id));
      return { target, fresh, body: { student_ids: fresh.map((s) => s.id) } };
    }
    const fresh = students.filter((s) => !hasIt.has(s.id));
    return { target: students, fresh, body: { everyone: true } };
  }

  let primary = null;
  function update() {
    const { target, fresh } = current();
    if (mode === 'rule') whoList(ruleList, target);
    if (mode === 'all') whoList(allList, target);
    const already = target.length - fresh.length;
    summary.textContent = fresh.length
      ? `${studentsWord(fresh.length)} will get it.${already ? ` ${already} already ${already === 1 ? 'has' : 'have'} it.` : ''}`
      : target.length
        ? 'Everyone you chose already has it.'
        : 'Nobody chosen yet.';
    if (primary) {
      const label = primary.querySelector('[data-label]');
      label.textContent = fresh.length ? `Give to ${studentsWord(fresh.length)}` : 'Give the journey';
      primary.setAttribute('aria-disabled', String(!fresh.length));
    }
  }

  function showMode() {
    panel.replaceChildren(mode === 'pick' ? picker.node : mode === 'rule' ? rulePanel : allPanel);
    update();
  }

  const modes = segmented({
    label: 'How to choose', name: 'jb-assign-mode', value: mode,
    options: [
      { value: 'pick', label: 'Choose students' },
      { value: 'rule', label: 'By rule' },
      { value: 'all', label: mentor ? 'All my mentees' : 'Whole class' },
    ],
    onChange: (value) => {
      mode = value;
      alert.clear();
      showMode();
    },
  });

  const progressNote = el('p', { class: 'jb-assign__note', text: 'Students start at step 1. A student who had this journey before carries on where they stopped.' });

  let result;
  const dialog = drawer({
    kicker: 'Give a journey',
    title: journey.title,
    content: [alert.node, modes.node, summary, panel, progressNote, live],
    actions: [
      { label: 'Cancel', value: undefined, kind: 'ghost' },
      {
        label: 'Give the journey',
        kind: 'primary',
        onClick: async (close) => {
          alert.clear();
          const { fresh, target, body } = current();
          if (!fresh.length) {
            alert.show(target.length ? 'Everyone you chose already has this journey.' : 'Choose at least one student first.', { kind: 'info' });
            return;
          }
          try {
            result = await api.assign(journey.id, body);
            const extra = result.already ? ` ${result.already} already had it.` : '';
            toast(`Journey given to ${studentsWord(result.assigned)}.${extra}`, { kind: 'ok' });
            ctx.emit('journeys:changed', { journeyId: journey.id, reason: 'assigned' });
            if (ctx.refreshStudents) ctx.refreshStudents().catch(() => {});
            if (onDone) onDone(result);
            close(result);
          } catch (error) {
            const message = error.status === 404
              ? 'One of those students is not in your list any more. Reload the page and try again.'
              : error.status === 403
                ? describeError(error, 'You cannot give this journey to these students.')
                : describeError(error, 'The journey was not given. Try again.');
            alert.show(message);
            announce(live, message);
          }
        },
      },
    ],
  });
  primary = dialog.node.querySelector('.dlg__foot .btn--primary');
  dialog.node.classList.add('jb-dialog');
  showMode();
  if (preselect.length) announce(live, `${picker.selected.length} students are already chosen for you.`);
  await dialog.closed;
  return result;
}
