// Staff workspace, section "Assignments": what was set, for whom, when it is due and how many
// have marked it done; post a new one (with a link and/or a file), edit, delete.
//
//   const section = mount(host, ctx);   section.refresh();   section.destroy();
// ctx.params.assignTo = [studentId, ...] opens "new assignment" for those students.
//
// API: GET /api/classrooms/:id/assignments, POST (multipart) the same path,
//      PATCH / DELETE /api/assignments/:aid, GET /api/files/:fid (download links).

import { gsap } from '../core/env.js';
import {
  el, icon, tag, toast, drawer, confirmDialog, when, skeleton, errorState, describeError, progressBar,
  progressRing, formatDate, daysFromToday, formatBytes, motionOK, staggerIn, busy,
} from '../app/ui.js';
import { api, sectionHead, button, externalLink, fileLink, studentsWord, liveRegion, announce, jbIcon, attachedSegmented } from './journey-common.js';
import { openAssignmentForm, audienceWords } from './assignment-form.js';

const SOURCE = 'assignments';

function dueInfo(a) {
  if (!a.due_date) return { words: 'No due date', tone: 'neutral', state: 'none', days: null };
  const days = daysFromToday(a.due_date);
  const allDone = a.target_count > 0 && a.done_count >= a.target_count;
  if (days === null) return { words: 'No due date', tone: 'neutral', state: 'none', days };
  if (days < 0) {
    const ago = -days;
    return { words: ago === 1 ? 'Was due yesterday' : `Was due ${ago} days ago`, tone: allDone ? 'good' : 'low', state: 'past', days };
  }
  if (days === 0) return { words: 'Due today', tone: allDone ? 'good' : 'average', state: 'soon', days };
  if (days === 1) return { words: 'Due tomorrow', tone: allDone ? 'good' : 'average', state: 'soon', days };
  return { words: `Due in ${days} days`, tone: days <= 3 && !allDone ? 'average' : 'neutral', state: 'upcoming', days };
}

export function mount(host, ctx) {
  const cid = ctx.classroom.id;
  const root = el('div', { class: 'as' });
  const live = liveRegion();
  host.replaceChildren(root, live);
  let destroyed = false;
  let rows = null;
  let filter = 'all';
  const offs = [];
  const emit = (event, payload = {}) => ctx.emit(event, { ...payload, source: SOURCE });
  const canEdit = (a) => ctx.isClassTeacher || a.mine;

  const newButton = button('New assignment', { kind: 'primary', iconName: 'plus' });
  newButton.addEventListener('click', () => create());
  const head = sectionHead({
    kicker: ctx.isClassTeacher ? ctx.classroom.name : `${ctx.classroom.name} · your mentees`,
    title: 'Assignments',
    text: 'Work for the whole class, a mentor\'s group or a few students. Add a link or a file, and see how many have done it.',
    actions: [newButton],
  });
  const body = el('div', { class: 'as__body' });
  root.append(head, body);

  async function create(preselect = []) {
    const done = busy(newButton);
    let released = false;
    const release = () => {
      if (!released) done();
      released = true;
    };
    try {
      await openAssignmentForm({
        ctx, preselect, onOpen: release,
        onSaved: (saved) => {
          emit('assignments:changed', { assignmentId: saved.id, reason: 'created' });
          load({ highlight: saved.id });
        },
      });
    } finally {
      release();
    }
  }

  async function edit(a) {
    await openAssignmentForm({
      ctx, assignment: a,
      onSaved: (saved) => {
        emit('assignments:changed', { assignmentId: saved.id, reason: 'edited' });
        load({ highlight: saved.id });
      },
    });
  }

  async function remove(a, trigger) {
    const doneText = a.done_count ? ` ${a.done_count} ${a.done_count === 1 ? 'student has' : 'students have'} already marked it done.` : '';
    const ok = await confirmDialog({
      title: `Delete "${a.title}"?`,
      text: `Students stop seeing it.${doneText}${a.file ? ` The attached file (${a.file.name}) is removed too.` : ''} This cannot be undone.`,
      confirmLabel: 'Delete assignment',
      danger: true,
    });
    if (!ok || destroyed) return;
    if (trigger) trigger.disabled = true;
    try {
      await api.deleteAssignment(a.id);
      toast(`"${a.title}" deleted.`, { kind: 'ok' });
      emit('assignments:changed', { assignmentId: a.id, reason: 'deleted' });
      const item = root.querySelector(`[data-aid="${a.id}"]`);
      if (item && motionOK) await gsap.to(item, { opacity: 0, x: -24, duration: 0.3, ease: 'power2.in' });
      rows = rows.filter((x) => x.id !== a.id);
      paint();
      announce(live, `Deleted. ${rows.length} ${rows.length === 1 ? 'assignment' : 'assignments'} left.`);
      newButton.focus();
    } catch (error) {
      if (trigger) trigger.disabled = false;
      toast(error.status === 404 ? 'It was already deleted.' : describeError(error, 'The assignment was not deleted. Try again.'), { kind: 'error' });
      if (error.status === 404) load();
    }
  }

  function status(a) {
    const info = dueInfo(a);
    const notDone = Math.max(0, a.target_count - a.done_count);
    const lines = [];
    if (a.target_count === 0) lines.push('Nobody in your list gets this one.');
    else if (notDone === 0) lines.push(`Everyone has marked it done (${studentsWord(a.target_count)}).`);
    else {
      lines.push(`${a.done_count} of ${a.target_count} have marked it done. ${notDone} have not${info.state === 'past' ? ', and it is past its due date' : ''}.`);
    }
    const ring = progressRing({ value: a.done_count, max: a.target_count || 1, size: 112, label: 'Marked done', center: `${a.done_count}/${a.target_count}`, tone: info.state === 'past' && notDone ? 'low' : 'excellent' });
    const links = el('div', { class: 'as-detail__links' }, [
      a.file ? fileLink(a.file, { className: 'jb-link' }) : null,
      a.file ? el('span', { class: 'mono as-detail__size', text: formatBytes(a.file.size) }) : null,
      a.link ? externalLink(a.link, null) : null,
    ]);
    const facts = [
      ['Due', a.due_date ? `${formatDate(a.due_date)} · ${info.words}` : 'No due date'],
      ['Who gets it', audienceWords(a, { isClassTeacher: ctx.isClassTeacher })],
      ['Subject', a.subject ? `${a.subject.code} · ${a.subject.title}` : 'None'],
      ['Posted', `${formatDate(a.created_at)} by ${a.created_by || 'staff'}`],
    ];
    const actions = [];
    if (canEdit(a)) {
      actions.push({ label: 'Delete', value: 'delete', kind: 'danger' });
      actions.push({ label: 'Edit', value: 'edit', kind: 'primary' });
    } else actions.push({ label: 'Close', value: undefined, kind: 'primary' });
    const dialog = drawer({
      kicker: 'Assignment',
      title: a.title,
      content: [
        el('div', { class: 'as-detail__top' }, [ring, el('div', {}, lines.map((t) => el('p', { class: 'as-detail__line', text: t })))]),
        a.description ? el('p', { class: 'as-detail__desc', text: a.description }) : null,
        links.childElementCount ? links : null,
        el('dl', { class: 'as-facts' }, facts.flatMap(([k, v]) => [el('dt', { class: 'mono', text: k }), el('dd', { text: v })])),
        el('p', { class: 'jb-assign__note', text: 'Students mark an assignment done on their own page. The count here follows their marks. A list of who has and has not done it is not available yet.' }),
        canEdit(a) ? null : el('p', { class: 'jb-assign__note' }, [icon('lock'), el('span', { text: ` Only ${a.created_by || 'the person who posted it'} and the class teacher can change it.` })]),
      ],
      actions,
    });
    dialog.node.classList.add('jb-dialog', 'as-dialog');
    dialog.closed.then((value) => {
      if (value === 'edit') edit(a);
      if (value === 'delete') remove(a);
    });
  }

  function item(a) {
    const info = dueInfo(a);
    const date = a.due_date ? new Date(`${a.due_date}T00:00:00`) : null;
    const dueBlock = el('div', { class: 'as-card__date', data: { tone: info.tone }, 'aria-hidden': 'true' }, date
      ? [el('span', { class: 'as-card__day display', text: String(date.getDate()) }), el('span', { class: 'as-card__month mono', text: date.toLocaleString('en-IN', { month: 'short' }) })]
      : [jbIcon('calendar')]);
    const open = el('button', { type: 'button', class: 'as-card__open' }, a.title);
    open.addEventListener('click', () => status(a));
    const actions = el('div', { class: 'as-card__actions' });
    if (canEdit(a)) {
      const editB = el('button', { type: 'button', class: 'jb-icon-btn', 'aria-label': `Edit ${a.title}`, title: 'Edit' }, jbIcon('edit'));
      const delB = el('button', { type: 'button', class: 'jb-icon-btn jb-icon-btn--danger', 'aria-label': `Delete ${a.title}`, title: 'Delete' }, jbIcon('trash'));
      editB.addEventListener('click', () => edit(a));
      delB.addEventListener('click', () => remove(a, delB));
      actions.append(editB, delB);
    }
    const attachments = el('p', { class: 'as-card__files' }, [
      a.file ? fileLink(a.file) : null,
      a.link ? externalLink(a.link, null) : null,
    ]);
    const allDone = a.target_count > 0 && a.done_count >= a.target_count;
    return el('li', { class: 'as-item', data: { aid: String(a.id), state: info.state } }, el('article', { class: 'as-card' }, [
      dueBlock,
      el('div', { class: 'as-card__main' }, [
        el('div', { class: 'as-card__tags' }, [
          tag(info.words, { tone: info.tone }),
          tag(audienceWords(a, { isClassTeacher: ctx.isClassTeacher }), { tone: 'neutral' }),
          a.subject ? tag(a.subject.code, { tone: 'neutral', title: a.subject.title }) : null,
          a.mine ? tag('Yours', { tone: 'accent' }) : null,
        ]),
        el('h3', { class: 'as-card__title' }, open),
        a.description ? el('p', { class: 'as-card__desc', text: a.description }) : null,
        attachments.childElementCount ? attachments : null,
        el('p', { class: 'as-card__by mono', text: `${a.due_date ? `Due ${formatDate(a.due_date)} · ` : ''}by ${a.created_by || 'staff'}` }),
      ]),
      el('div', { class: 'as-card__side' }, [
        progressBar({
          value: a.done_count, max: a.target_count || 1, label: allDone ? 'Everyone done' : 'Marked done',
          valueText: `${a.done_count} of ${a.target_count} done`, tone: info.state === 'past' && !allDone ? 'low' : 'excellent',
        }),
        actions,
      ]),
    ]));
  }

  const list = el('ul', { class: 'as-list', 'aria-label': 'Assignments' });
  const count = el('p', { class: 'mono jb-filters__count', 'aria-live': 'polite' });
  // Built inside render(), so the kit can measure its thumb once it is on screen.
  let filters = null;
  const makeFilters = () => (filters = attachedSegmented({
    label: 'Show', name: 'as-filter', value: filter,
    options: [
      { value: 'all', label: 'All' },
      { value: 'mine', label: 'Yours' },
      { value: 'open', label: 'Still open' },
      { value: 'past', label: 'Past due' },
    ],
    onChange: (value) => {
      filter = value;
      paint(true);
    },
  }));

  function paint(animate) {
    const shown = rows.filter((a) => {
      if (filter === 'mine') return a.mine;
      const info = dueInfo(a);
      if (filter === 'past') return info.state === 'past';
      if (filter === 'open') return info.state !== 'past';
      return true;
    });
    list.replaceChildren(...shown.map(item));
    if (!shown.length) list.append(el('li', { class: 'jb-cards__none' }, el('p', { text: rows.length ? 'Nothing matches this filter.' : 'No assignments yet.' })));
    count.textContent = shown.length === rows.length ? `${rows.length} ${rows.length === 1 ? 'assignment' : 'assignments'}` : `${shown.length} of ${rows.length} shown`;
    if (animate) staggerIn(list.children, { y: 12, stagger: 0.035 });
  }

  function emptyView() {
    const first = button('Set the first assignment', { kind: 'primary', iconName: 'plus' });
    first.addEventListener('click', () => create());
    return el('div', { class: 'empty-state jb-empty' }, [
      el('span', { class: 'empty-state__icon' }, icon('clipboard')),
      el('h3', { class: 'empty-state__title', text: 'No assignments yet' }),
      el('p', { class: 'empty-state__text', text: ctx.isClassTeacher
        ? 'Post work to the whole class, to one mentor\'s group or to a few students, with a link or a file.'
        : 'Post work to your mentees, or to a few of them, with a link or a file.' }),
      el('div', { class: 'jb-empty__actions' }, first),
    ]);
  }

  async function load({ highlight } = {}) {
    const data = await when(() => api.assignments(cid).then((d) => d.assignments || []), {
      into: body,
      loading: () => skeleton({ kind: 'table', rows: 4, label: 'Loading assignments' }),
      render: (items) => {
        rows = items;
        paint(false);
        return el('div', { class: 'as__wrap' }, [
          el('h2', { class: 'sr-only', text: 'All assignments' }),
          el('div', { class: 'jb-filters', role: 'group', 'aria-label': 'Filter assignments' }, [makeFilters().node, count]),
          list,
        ]);
      },
      isEmpty: (items) => !items.length,
      empty: (items) => {
        rows = items;
        return emptyView();
      },
      error: (err, retry) => errorState(err, retry),
    });
    // The content may arrive after an animated hand-over: place the filter thumb now.
    if (filters && !destroyed) filters.refresh();
    if (destroyed || !data || !highlight) return;
    const node = root.querySelector(`[data-aid="${highlight}"] .as-card`);
    if (node) {
      node.classList.add('is-new');
      if (motionOK) gsap.fromTo(node, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, ease: 'expo.out', clearProps: 'transform,opacity' });
      const open = node.querySelector('.as-card__open');
      if (open) open.focus({ preventScroll: false });
    }
  }

  function onOutside(payload) {
    if (payload && payload.source === SOURCE) return;
    load();
  }
  for (const event of ['assignments:changed']) {
    const off = ctx.on ? ctx.on(event, onOutside) : null;
    if (typeof off === 'function') offs.push(off);
  }

  const assignTo = ctx.params && Array.isArray(ctx.params.assignTo) ? ctx.params.assignTo.map(Number).filter(Number.isInteger) : [];
  load().then(() => {
    if (assignTo.length && !destroyed) create(assignTo);
  });

  return {
    refresh: () => load(),
    destroy() {
      destroyed = true;
      for (const off of offs) off();
      if (gsap) gsap.killTweensOf(root.querySelectorAll('*'));
    },
  };
}
