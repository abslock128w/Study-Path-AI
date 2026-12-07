// The students on one journey and how far each has got: a compact row of step dots per student
// (done / current / locked, with the same sentence for screen readers), filters, a way to give
// it to more students, and "take it back" (unassign).
// API: the journey detail's `assignments` [{student_id, usn, name, done, total}],
//      DELETE /api/journeys/:jid/assign/:sid.

import { el, avatar, riskChip, toast, confirmDialog, describeError, emptyState, icon, stat } from '../app/ui.js';
import { api, stepDots, progressWords, areaName, studentsWord, liveRegion, announce, jbIcon, button, attachedSegmented } from './journey-common.js';

/**
 * mountProgress(root, { ctx, detail, onAssign(), onChanged(newDetail) })
 * Returns { setDetail(detail), destroy() }.
 */
export function mountProgress(root, { ctx, detail, onAssign, onChanged }) {
  let journey = detail;
  let filter = 'all';
  let query = '';
  let roster = new Map();
  let destroyed = false;
  const live = liveRegion();

  ctx.students().then((list) => {
    roster = new Map(list.map((s) => [s.id, s]));
    if (!destroyed) render();
  }).catch(() => {});

  const statsBox = el('div', { class: 'jb-prog__stats' });
  const search = el('input', { type: 'search', class: 'jb-prog__search', placeholder: 'Name or USN', 'aria-label': 'Search students on this journey', autocomplete: 'off', spellcheck: 'false', maxlength: '80' });
  const filters = attachedSegmented({
    label: 'Show', name: `jb-prog-${journey.id}`, value: 'all',
    options: [
      { value: 'all', label: 'All' },
      { value: 'none', label: 'Not started' },
      { value: 'going', label: 'On the way' },
      { value: 'done', label: 'Finished' },
    ],
    onChange: (value) => {
      filter = value;
      renderList();
    },
  });
  const giveMore = button('Give to more students', { kind: 'primary', iconName: 'plus' });
  giveMore.addEventListener('click', () => onAssign && onAssign());
  const count = el('p', { class: 'jb-prog__count mono', 'aria-live': 'polite' });
  const list = el('ul', { class: 'jb-prog__list', 'aria-label': 'Students on this journey' });
  const body = el('div', { class: 'jb-prog__body' });
  let timer = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      query = search.value.trim().toLowerCase();
      renderList();
    }, 100);
  });

  const stateOf = (a) => (a.total && a.done >= a.total ? 'done' : a.done === 0 ? 'none' : 'going');

  function renderStats() {
    const rows = journey.assignments || [];
    const finished = rows.filter((a) => stateOf(a) === 'done').length;
    const none = rows.filter((a) => stateOf(a) === 'none').length;
    const doneSteps = rows.reduce((sum, a) => sum + Math.min(a.done, a.total), 0);
    const allSteps = rows.reduce((sum, a) => sum + a.total, 0);
    statsBox.replaceChildren(
      stat({ label: ctx.isClassTeacher ? 'Students on it' : 'Your mentees on it', value: rows.length }),
      stat({ label: 'Finished', value: finished, hint: rows.length ? `${Math.round((finished / rows.length) * 100)}% of them` : undefined, tone: 'excellent' }),
      stat({ label: 'Not started', value: none, tone: none ? 'average' : undefined, hint: none ? 'Still on step 1' : undefined }),
      stat({ label: 'Steps done', value: allSteps ? (doneSteps / allSteps) * 100 : null, suffix: '%', hint: allSteps ? `${doneSteps} of ${allSteps} across everyone` : 'No progress yet' }),
    );
  }

  function row(a) {
    const student = roster.get(a.student_id);
    const open = el('button', { type: 'button', class: 'jb-prog__open' }, [
      el('span', { class: 'jb-prog__name', text: a.name }),
      el('span', { class: 'jb-prog__usn mono', text: a.usn }),
    ]);
    open.addEventListener('click', () => ctx.openStudent(a.student_id));
    const take = el('button', { type: 'button', class: 'jb-icon-btn', 'aria-label': `Take this journey back from ${a.name}`, title: 'Take it back' }, jbIcon('trash'));
    take.addEventListener('click', () => unassign(a, take));
    const state = stateOf(a);
    return el('li', { class: 'jb-prog__row', data: { state } }, [
      avatar(a.name, { size: 34 }),
      open,
      el('span', { class: 'jb-prog__risk' }, student ? riskChip(student.risk) : null),
      el('span', { class: 'jb-prog__dots' }, stepDots({ done: a.done, total: a.total, name: a.name })),
      el('span', { class: 'jb-prog__words mono', data: { state }, 'aria-hidden': 'true', text: progressWords(a.done, a.total) }),
      take,
    ]);
  }

  function renderList() {
    const rows = (journey.assignments || [])
      .filter((a) => filter === 'all' || stateOf(a) === filter)
      .filter((a) => !query || `${a.name} ${a.usn}`.toLowerCase().includes(query))
      .slice()
      .sort((a, b) => (a.done / (a.total || 1)) - (b.done / (b.total || 1)) || a.usn.localeCompare(b.usn));
    list.replaceChildren(...rows.map(row));
    const total = (journey.assignments || []).length;
    count.textContent = rows.length === total ? studentsWord(total) : `${rows.length} of ${total} shown`;
    if (!rows.length) list.append(el('li', { class: 'jb-prog__none', text: query ? 'Nobody matches. Try fewer letters.' : 'Nobody in this group.' }));
  }

  function render() {
    const rows = journey.assignments || [];
    if (!rows.length) {
      body.replaceChildren(emptyState({
        icon: 'users',
        title: 'Nobody is on this journey yet',
        text: ctx.isClassTeacher
          ? 'Give it to one student, to everyone weak in an area, or to the whole class.'
          : 'Give it to one of your mentees, or to all of them.',
        action: { label: 'Give it to students', onClick: () => onAssign && onAssign() },
      }));
      statsBox.replaceChildren();
      return;
    }
    renderStats();
    body.replaceChildren(
      el('div', { class: 'jb-prog__bar' }, [
        el('label', { class: 'jb-prog__find' }, [icon('search'), search]),
        filters.node,
        count,
      ]),
      list,
      el('p', { class: 'jb-prog__legend' }, [
        el('span', { class: 'jb-dot', data: { state: 'done' }, 'aria-hidden': 'true' }), el('span', { text: 'Done' }),
        el('span', { class: 'jb-dot', data: { state: 'current' }, 'aria-hidden': 'true' }), el('span', { text: 'On it now' }),
        el('span', { class: 'jb-dot', data: { state: 'locked' }, 'aria-hidden': 'true' }), el('span', { text: 'Not open yet' }),
      ]),
    );
    renderList();
  }

  async function unassign(a, trigger) {
    const student = roster.get(a.student_id);
    const stillWeak = journey.source === 'auto' && student && (student.weak_areas || []).includes(journey.area);
    const where = a.done >= a.total && a.total ? 'with every step done' : a.done ? `from step ${a.done + 1}` : 'from step 1';
    const text = [
      `${a.name} stops seeing "${journey.title}".`,
      `Their progress is kept: if you give it back later, they carry on ${where}.`,
      stillWeak ? `${a.name} is still weak in ${areaName(journey.area).toLowerCase()}, so StudyPath gives this built-in journey back the next time they open their page, unless they have another ${areaName(journey.area).toLowerCase()} journey.` : '',
    ].filter(Boolean).join(' ');
    const ok = await confirmDialog({ title: `Take the journey back from ${a.name}?`, text, confirmLabel: 'Take it back', danger: true });
    if (!ok || destroyed) return;
    trigger.disabled = true;
    try {
      await api.unassign(journey.id, a.student_id);
      journey = { ...journey, assignments: journey.assignments.filter((x) => x.student_id !== a.student_id) };
      toast(`${a.name} no longer has this journey.`, { kind: 'ok' });
      announce(live, `${a.name} removed. ${studentsWord(journey.assignments.length)} left on this journey.`);
      ctx.emit('journeys:changed', { journeyId: journey.id, reason: 'unassigned', source: 'journeys' });
      if (ctx.refreshStudents) ctx.refreshStudents().catch(() => {});
      render();
      if (onChanged) onChanged(journey);
      const next = list.querySelector('.jb-prog__open');
      (next || giveMore).focus();
    } catch (error) {
      trigger.disabled = false;
      toast(error.status === 404
        ? `${a.name} did not have this journey any more.`
        : describeError(error, 'The journey was not taken back. Try again.'), { kind: 'error' });
    }
  }

  root.replaceChildren(el('div', { class: 'jb-prog' }, [
    el('div', { class: 'jb-prog__head' }, [
      el('p', { class: 'jb-prog__intro', text: 'Each row is one student. Dots are the steps: filled ones are done, the ringed one is where they are now.' }),
      giveMore,
    ]),
    statsBox,
    body,
    live,
  ]));
  render();

  return {
    shown() {
      filters.refresh();
    },
    setDetail(next) {
      journey = next;
      render();
    },
    destroy() {
      destroyed = true;
      clearTimeout(timer);
    },
  };
}
