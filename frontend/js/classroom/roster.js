// Students (roster). A table of every student (a mentor's mentees for a mentor) with filters,
// sorting, multi-select and bulk actions. Rows are built once per student and updated in place:
// filtering hides rows, sorting moves the existing nodes, a changed student replaces only its row.
//
// Endpoints: GET /api/classrooms/:id/students (ctx.students()), POST /api/classrooms/:id/students,
// POST /api/classrooms/:id/students/import, GET /api/classrooms/:id/mentors.

import { el, gsap } from '../core/env.js';
import { call } from '../core/session.js';
import {
  riskChip, tag, emptyState, errorState, skeleton, modal, toast, field, input, formAlert, setFieldErrors,
  describeError, dropZone, dataTable, stat, formatPercent, swap,
} from '../app/ui.js';
import { motionOK, EASE, staggerIn } from '../app/motion.js';
import {
  icon, btn, sectionHead, selectControl, setOptions, areaName, count, announce, saveBlob, RISK_ORDER,
} from './util.js';
import { assignMentorDialog } from './assign.js';

const RISK_OPTIONS = [
  { value: '', label: 'Any risk' },
  { value: 'high', label: 'High risk' },
  { value: 'medium', label: 'Medium risk' },
  { value: 'low', label: 'Low risk' },
  { value: 'none', label: 'No marks yet' },
];

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function mountRoster(host, ctx, params = {}) {
  const room = ctx.classroom;
  const teacher = ctx.isClassTeacher;
  const off = [];

  const filters = {
    q: params.q || '',
    risk: params.risk || '',
    area: params.area || '',
    mentor: params.mentor !== undefined && params.mentor !== null ? String(params.mentor) : '',
    joined: params.notJoined ? 'no' : (params.joined || ''),
  };
  let sortKey = 'usn';
  let sortDir = 'asc';
  const selected = new Set();
  const rows = new Map(); // id -> { tr, key, data, box }
  let order = [];
  let mentors = [];

  // ----- head
  const actions = [];
  if (teacher) {
    actions.push(btn('Import roster', { icon: 'upload', onClick: () => importDialog(ctx) }));
    actions.push(btn('Add student', { icon: 'plus', kind: 'primary', onClick: () => addDialog(ctx) }));
  }
  const head = sectionHead({
    kicker: `${room.name} · ${ctx.isMentor ? 'Mentees' : 'Roster'}`,
    title: ctx.isMentor ? 'Your mentees' : 'Students',
    text: teacher
      ? 'Select a student to see their marks, areas and forecast, or to edit, reset access or remove them.'
      : 'The students you mentor. Select one to see their marks, areas and forecast.',
    actions,
  });

  // ----- filters
  const search = el('input', {
    type: 'search', class: 'tbl__filter-input', placeholder: 'Name or USN', autocomplete: 'off', spellcheck: 'false',
    maxlength: '80', 'aria-label': 'Filter by name or USN', value: filters.q,
  });
  const riskSel = selectControl({ label: 'Risk', options: RISK_OPTIONS, value: filters.risk });
  const areaSel = selectControl({ label: 'Weak area', options: [{ value: '', label: 'Any area' }], value: filters.area });
  const mentorSel = selectControl({ label: 'Mentor', options: [{ value: '', label: 'Any mentor' }], value: filters.mentor });
  const joinedSel = selectControl({
    label: 'Joined', value: filters.joined,
    options: [{ value: '', label: 'Joined or not' }, { value: 'yes', label: 'Joined' }, { value: 'no', label: 'Not joined yet' }],
  });
  const clear = btn('Clear filters', { icon: 'close' });
  const shown = el('p', { class: 'mono cr-roster__count', 'aria-live': 'polite' });
  const toolbar = el('div', { class: 'cr-filters', role: 'search', 'aria-label': 'Filter students' }, [
    el('label', { class: 'tbl__filter cr-filters__search' }, [icon('search'), search]),
    riskSel.node, areaSel.node, teacher ? mentorSel.node : null, joinedSel.node, clear,
  ]);

  // ----- table
  const allBox = el('input', { type: 'checkbox', class: 'cr-check', 'aria-label': 'Select every student shown' });
  const columns = [
    { key: 'select', label: '', head: () => allBox, cls: 'cr-col-check' },
    { key: 'usn', label: 'USN', sort: (s) => s.usn, cls: 'is-mono' },
    { key: 'name', label: 'Name', sort: (s) => s.name },
    teacher ? { key: 'mentor', label: 'Mentor', sort: (s) => (s.mentor ? s.mentor.name : null) } : null,
    { key: 'average', label: 'Average', sort: (s) => s.average, cls: 'is-end' },
    { key: 'backlogs', label: 'Backlogs', sort: (s) => s.backlogs, cls: 'is-end' },
    { key: 'weak', label: 'Weak areas', sort: (s) => (s.weak_areas || []).length || null },
    { key: 'risk', label: 'Risk', sort: (s) => RISK_ORDER[s.risk || 'none'] },
    { key: 'joined', label: 'Joined', sort: (s) => (s.joined ? 0 : s.needs_invite ? 1 : 2) },
    { key: 'journeys', label: 'Journeys', sort: (s) => (s.journeys && s.journeys.steps_total ? s.journeys.steps_done / s.journeys.steps_total : null) },
  ].filter(Boolean);

  const ths = columns.map((col) => {
    const th = el('th', { scope: 'col', class: col.cls || '' });
    if (col.head) th.append(col.head());
    else if (col.sort) {
      const b = el('button', { type: 'button', class: 'tbl__sort' }, [el('span', { text: col.label }), icon('sort', { className: 'tbl__sort-icon' })]);
      b.addEventListener('click', () => {
        if (sortKey === col.key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else {
          sortKey = col.key;
          sortDir = 'asc';
        }
        apply({ animate: true });
      });
      th.append(b);
    } else th.textContent = col.label;
    return th;
  });
  const tbody = el('tbody');
  const table = el('table', { class: 'tbl__table cr-roster__table' }, [
    el('caption', { class: 'sr-only', text: ctx.isMentor ? 'Your mentees' : 'Students in the class' }),
    el('thead', {}, el('tr', {}, ths)),
    tbody,
  ]);
  const scroller = el('div', { class: 'tbl__scroll cr-scroll', tabindex: '0', role: 'region', 'aria-label': 'Student table' }, table);
  const noMatch = el('div', { hidden: '' }, emptyState({
    icon: 'search', title: 'Nothing matches', text: 'No student fits these filters. Try fewer letters, or clear the filters.',
    action: { label: 'Clear filters', onClick: () => resetFilters() },
  }));

  // ----- bulk bar
  const bulkCount = el('span', { class: 'cr-bulk__count', 'aria-live': 'polite' });
  const bulkButtons = [
    teacher ? btn('Assign mentor', { icon: 'key', onClick: () => assignMentorDialog(ctx, [...selected], { onDone: clearSelection }) }) : null,
    btn('Give a journey', { icon: 'path', onClick: () => ctx.navigate('journeys', { assignTo: [...selected] }) }),
    btn('Set an assignment', { icon: 'clipboard', onClick: () => ctx.navigate('assignments', { assignTo: [...selected] }) }),
    btn('Clear', { icon: 'close', onClick: () => clearSelection() }),
  ].filter(Boolean);
  const bulk = el('div', { class: 'cr-bulk', role: 'region', 'aria-label': 'Bulk actions', hidden: '' }, [bulkCount, el('div', { class: 'cr-bulk__actions' }, bulkButtons)]);

  const tableWrap = el('div', { class: 'tbl cr-roster' }, [el('div', { class: 'tbl__bar' }, [shown]), scroller, noMatch]);
  const body = el('div', { class: 'cr-roster__body' }, skeleton({ kind: 'table', rows: 8, label: 'Loading students' }));
  host.append(head, body, bulk);

  // ----- rows
  function chipsFor(s) {
    const areas = s.weak_areas || [];
    if (!areas.length) return el('span', { class: 'cr-dim', text: 'None' });
    const wrap = el('span', { class: 'cr-chips', title: areas.map((a) => areaName(a)).join(', ') });
    areas.slice(0, 2).forEach((a) => wrap.append(tag(areaName(a), { tone: 'low' })));
    if (areas.length > 2) {
      wrap.append(el('span', { class: 'mono cr-chips__more', text: `+${areas.length - 2}` }));
      wrap.append(el('span', { class: 'sr-only', text: `, also ${areas.slice(2).map((a) => areaName(a)).join(', ')}` }));
    }
    return wrap;
  }

  function journeyCell(s) {
    const j = s.journeys || {};
    if (!j.assigned) return el('span', { class: 'cr-dim', text: 'None' });
    const ratio = j.steps_total ? j.steps_done / j.steps_total : 0;
    return el('span', { class: 'cr-jcell' }, [
      el('span', { class: 'cr-jcell__track', 'aria-hidden': 'true' }, el('span', { class: 'cr-jcell__fill', vars: { '--r': String(ratio) } })),
      el('span', { class: 'mono', text: `${j.steps_done}/${j.steps_total}` }),
      el('span', { class: 'sr-only', text: ` steps done in ${count(j.assigned, 'journey')}` }),
    ]);
  }

  function cell(col, s, box) {
    switch (col.key) {
      case 'select': return el('label', { class: 'cr-check-wrap' }, box);
      case 'usn': return s.usn;
      case 'name': {
        const open = el('button', { type: 'button', class: 'tbl__open' }, [el('span', { text: s.name }), icon('chevron', { className: 'tbl__chev' })]);
        open.addEventListener('click', (event) => {
          event.stopPropagation();
          ctx.openStudent(s.id);
        });
        return open;
      }
      case 'mentor': return s.mentor && s.mentor.name ? s.mentor.name : el('span', { class: 'cr-dim', text: 'None' });
      case 'average': return formatPercent(s.average, { decimals: 1 });
      case 'backlogs': return s.backlogs ? el('span', { class: 'cr-backlogs' }, [el('span', { class: 'cr-fail-mark', 'aria-hidden': 'true', text: '✕' }), String(s.backlogs)]) : '0';
      case 'weak': return chipsFor(s);
      case 'risk': return riskChip(s.risk);
      case 'joined':
        if (s.joined) return el('span', { class: 'cr-joined' }, [icon('check'), 'Joined']);
        if (s.needs_invite) return tag('Personal code pending', { tone: 'average' });
        return el('span', { class: 'cr-dim' }, 'Not yet');
      case 'journeys': return journeyCell(s);
      default: return '';
    }
  }

  function buildRow(s) {
    const box = el('input', { type: 'checkbox', class: 'cr-check', 'aria-label': `Select ${s.name}` });
    box.checked = selected.has(s.id);
    box.addEventListener('change', () => {
      if (box.checked) selected.add(s.id);
      else selected.delete(s.id);
      tr.classList.toggle('is-selected', box.checked);
      paintSelection();
    });
    box.addEventListener('click', (event) => event.stopPropagation());
    const tr = el('tr', { class: 'is-clickable', data: { id: String(s.id) } }, columns.map((col) => {
      const content = cell(col, s, box);
      return el('td', { class: col.cls || undefined }, typeof content === 'object' ? content : String(content));
    }));
    tr.classList.toggle('is-selected', box.checked);
    tr.addEventListener('click', (event) => {
      if (event.target.closest('.cr-check-wrap')) return;
      ctx.openStudent(s.id);
    });
    return { tr, box, data: s, key: JSON.stringify(s) };
  }

  function setData(list) {
    const seen = new Set();
    for (const s of list) {
      seen.add(s.id);
      const key = JSON.stringify(s);
      const existing = rows.get(s.id);
      if (existing && existing.key === key) continue;
      const fresh = buildRow(s);
      if (existing) existing.tr.replaceWith(fresh.tr);
      else tbody.append(fresh.tr);
      rows.set(s.id, fresh);
    }
    for (const [id, row] of rows) {
      if (seen.has(id)) continue;
      row.tr.remove();
      rows.delete(id);
      selected.delete(id);
    }
    refreshFilterOptions(list);
    order = []; // force a re-order check
  }

  function refreshFilterOptions(list) {
    const areas = new Set();
    const ms = new Map();
    list.forEach((s) => {
      (s.weak_areas || []).forEach((a) => areas.add(a));
      if (s.mentor) ms.set(String(s.mentor.id), s.mentor.name);
    });
    mentors.forEach((m) => ms.set(String(m.id), m.name));
    if (filters.area) areas.add(filters.area);
    const areaOpts = [{ value: '', label: 'Any area' }, ...[...areas].map((a) => ({ value: a, label: areaName(a) })).sort((a, b) => a.label.localeCompare(b.label))];
    setOptions(areaSel.select, areaOpts, filters.area);
    const mentorOpts = [{ value: '', label: 'Any mentor' }, ...[...ms].map(([value, label]) => ({ value, label: label || 'Mentor' })).sort((a, b) => a.label.localeCompare(b.label)), { value: 'none', label: 'No mentor' }];
    setOptions(mentorSel.select, mentorOpts, filters.mentor);
  }

  function matches(s) {
    if (filters.q) {
      const q = filters.q.toLowerCase();
      if (!s.name.toLowerCase().includes(q) && !s.usn.toLowerCase().includes(q)) return false;
    }
    if (filters.risk && (s.risk || 'none') !== filters.risk) return false;
    if (filters.area && !(s.weak_areas || []).includes(filters.area)) return false;
    if (filters.mentor === 'none' && s.mentor) return false;
    if (filters.mentor && filters.mentor !== 'none' && (!s.mentor || String(s.mentor.id) !== filters.mentor)) return false;
    if (filters.joined === 'yes' && !s.joined) return false;
    if (filters.joined === 'no' && s.joined) return false;
    return true;
  }

  function compare(a, b) {
    const col = columns.find((c) => c.key === sortKey);
    const av = col.sort(a.data);
    const bv = col.sort(b.data);
    const an = av === null || av === undefined || av === '';
    const bn = bv === null || bv === undefined || bv === '';
    if (an || bn) return an && bn ? 0 : an ? 1 : -1; // empty values always last
    const d = typeof av === 'number' && typeof bv === 'number' ? av - bv : collator.compare(String(av), String(bv));
    return (d || collator.compare(a.data.usn, b.data.usn)) * (sortDir === 'asc' ? 1 : -1);
  }

  function apply({ animate = false } = {}) {
    const all = [...rows.values()];
    const sorted = all.slice().sort(compare);
    const ids = sorted.map((r) => r.data.id);
    if (ids.join() !== order.join()) {
      tbody.append(...sorted.map((r) => r.tr)); // moves the existing nodes
      order = ids;
    }
    let visible = 0;
    const shownRows = [];
    for (const row of sorted) {
      const on = matches(row.data);
      row.tr.hidden = !on;
      if (on) {
        visible += 1;
        if (shownRows.length < 20) shownRows.push(row.tr);
      }
    }
    ths.forEach((th, i) => {
      const col = columns[i];
      if (!col.sort) return;
      if (col.key === sortKey) th.setAttribute('aria-sort', sortDir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    const total = rows.size;
    const active = Object.values(filters).some(Boolean);
    shown.textContent = active ? `${visible} of ${total} shown` : count(total, ctx.isMentor ? 'mentee' : 'student');
    clear.hidden = !active;
    scroller.hidden = visible === 0;
    noMatch.hidden = visible !== 0;
    if (animate && motionOK) staggerIn(shownRows, { y: 8, stagger: 0.015, duration: 0.5 });
    paintSelection();
  }

  function paintSelection() {
    const visibleIds = [...rows.values()].filter((r) => !r.tr.hidden).map((r) => r.data.id);
    const chosenVisible = visibleIds.filter((id) => selected.has(id)).length;
    allBox.checked = visibleIds.length > 0 && chosenVisible === visibleIds.length;
    allBox.indeterminate = chosenVisible > 0 && chosenVisible < visibleIds.length;
    const n = selected.size;
    const wasHidden = bulk.hidden;
    bulk.hidden = n === 0;
    bulkCount.textContent = n ? `${count(n, 'student')} selected` : '';
    if (wasHidden && n && motionOK) gsap.fromTo(bulk, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.6, ease: EASE.out, clearProps: 'transform,opacity' });
  }

  function clearSelection() {
    selected.clear();
    for (const row of rows.values()) {
      row.box.checked = false;
      row.tr.classList.remove('is-selected');
    }
    paintSelection();
  }

  allBox.addEventListener('change', () => {
    const on = allBox.checked;
    for (const row of rows.values()) {
      if (row.tr.hidden) continue;
      row.box.checked = on;
      row.tr.classList.toggle('is-selected', on);
      if (on) selected.add(row.data.id);
      else selected.delete(row.data.id);
    }
    paintSelection();
  });

  function resetFilters() {
    filters.q = '';
    filters.risk = '';
    filters.area = '';
    filters.mentor = '';
    filters.joined = '';
    search.value = '';
    riskSel.select.value = '';
    areaSel.select.value = '';
    mentorSel.select.value = '';
    joinedSel.select.value = '';
    apply({ animate: true });
    announce('Filters cleared.');
  }

  let timer = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      filters.q = search.value.trim();
      apply();
    }, 120);
  });
  riskSel.select.addEventListener('change', () => { filters.risk = riskSel.select.value; apply({ animate: true }); });
  areaSel.select.addEventListener('change', () => { filters.area = areaSel.select.value; apply({ animate: true }); });
  mentorSel.select.addEventListener('change', () => { filters.mentor = mentorSel.select.value; apply({ animate: true }); });
  joinedSel.select.addEventListener('change', () => { filters.joined = joinedSel.select.value; apply({ animate: true }); });
  clear.addEventListener('click', resetFilters);

  // ----- load
  function emptyRoster() {
    return emptyState({
      icon: 'users',
      title: ctx.isMentor ? 'No mentees yet' : 'No students yet',
      text: ctx.isMentor
        ? 'The class teacher has not given you any students yet. They will appear here when they do.'
        : 'Import the roster as a CSV with USN and name, or add students one by one. Then share the join code.',
      action: teacher ? { label: 'Import roster', onClick: () => importDialog(ctx) } : null,
    });
  }

  async function load({ fresh = false } = {}) {
    try {
      const list = fresh ? await ctx.refreshStudents() : await ctx.students();
      show(list);
    } catch (error) {
      await swap(body, errorState(error, () => load({ fresh: true })));
    }
  }

  async function show(list) {
    setData(list);
    if (!list.length) {
      if (!body.querySelector('.empty-state') || body.contains(tableWrap)) await swap(body, emptyRoster());
      bulk.hidden = true;
      return;
    }
    const first = !body.contains(tableWrap);
    if (first) {
      apply();
      await swap(body, [toolbar, tableWrap]);
    } else apply();
  }

  if (teacher) {
    call(`/api/classrooms/${room.id}/mentors`).then((data) => {
      mentors = data.mentors || [];
      refreshFilterOptions([...rows.values()].map((r) => r.data));
    }).catch(() => null);
  }

  off.push(ctx.on('students:changed', (list) => show(list)));
  load();

  return {
    refresh: () => load({ fresh: true }),
    destroy() {
      off.forEach((fn) => fn());
      clearTimeout(timer);
    },
  };
}

// ---------- Add one student ----------

function addDialog(ctx) {
  const form = el('form', { class: 'cr-form', novalidate: '' });
  const alert = formAlert();
  const usn = input({ name: 'usn', maxlength: 30, autocomplete: 'off', autocapitalize: 'characters', placeholder: '1AB23CS001' });
  const name = input({ name: 'name', maxlength: 120, autocomplete: 'off' });
  form.append(alert.node, field('USN', usn, { hint: 'As printed on the VTU hall ticket. The student joins with it.' }), field('Name', name), el('button', { type: 'submit', hidden: '' }));
  const save = async (close) => {
    alert.clear();
    const json = { usn: usn.value.replace(/\s/g, '').toUpperCase(), name: name.value.trim() };
    const problems = {};
    if (!json.usn) problems.usn = 'Enter the student\'s USN.';
    if (!json.name) problems.name = 'Enter the student\'s name.';
    if (Object.keys(problems).length) {
      setFieldErrors(form, problems);
      return;
    }
    try {
      const data = await call(`/api/classrooms/${ctx.classroom.id}/students`, { method: 'POST', json });
      close();
      toast(`${data.student.name} was added. They can join with the class code and ${data.student.usn}.`, { kind: 'ok' });
      await ctx.refreshStudents().catch(() => null);
      ctx.refreshClassroom().catch(() => null);
    } catch (error) {
      if (error.code === 'duplicate_usn') setFieldErrors(form, { usn: 'This USN is already on the roster.' });
      else if (error.status === 400 && error.fields) {
        const { unmatched } = setFieldErrors(form, error.fields);
        if (Object.keys(unmatched).length) alert.show(Object.values(unmatched).join(' '));
      } else alert.show(error.status === 403 ? 'Only the class teacher can add students.' : describeError(error));
    }
  };
  const dlg = modal({ title: 'Add a student', kicker: ctx.classroom.name, size: 'sm', content: form, actions: [{ label: 'Cancel' }, { label: 'Add student', kind: 'primary', onClick: save }] });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save(dlg.close);
  });
}

// ---------- Import the roster from CSV ----------

const EXAMPLE_ROWS = [
  ['1AB23CS001', 'Asha Rao'],
  ['1AB23CS002', 'Rahul Shetty'],
  ['1AB23CS003', 'Divya Patil'],
];

async function importDialog(ctx) {
  let mentorName = '';
  try {
    const list = (await call(`/api/classrooms/${ctx.classroom.id}/mentors`)).mentors || [];
    mentorName = list[0] ? list[0].username : '';
  } catch {
    mentorName = '';
  }
  const alert = formAlert();
  const result = el('div', { class: 'cr-import__result', 'aria-live': 'polite' });
  const upload = btn('Upload roster', { icon: 'upload', kind: 'primary', attrs: { disabled: '' } });
  const drop = dropZone({
    accept: ['.csv'], maxBytes: 4 * 1024 * 1024, title: 'Drop the roster CSV here, or click to choose',
    onFile: () => {
      upload.disabled = false;
      alert.clear();
    },
  });
  drop.input.setAttribute('aria-label', 'Roster CSV file');

  const example = btn('Download an example', {
    icon: 'download',
    onClick: () => {
      const lines = ['usn,name,mentor', ...EXAMPLE_ROWS.map(([u, n], i) => `${u},${n},${i === 0 && mentorName ? mentorName : ''}`)];
      saveBlob(new Blob([`${lines.join('\r\n')}\r\n`], { type: 'text/csv' }), 'roster-example.csv');
      announce('Example roster downloaded.');
    },
  });

  const columns = el('table', { class: 'cr-cols' }, [
    el('caption', { class: 'sr-only', text: 'Columns the roster file needs' }),
    el('thead', {}, el('tr', {}, ['Column', 'Needed', 'What goes in it'].map((h) => el('th', { scope: 'col', text: h })))),
    el('tbody', {}, [
      ['usn', 'Yes', 'The student\'s USN, for example 1AB23CS001.'],
      ['name', 'Yes', 'Their name as it should appear.'],
      ['mentor', 'No', 'The username of one of this class\'s mentors.'],
    ].map(([c, n, w]) => el('tr', {}, [el('td', { class: 'is-mono', text: c }), el('td', { text: n }), el('td', { text: w })]))),
  ]);

  upload.addEventListener('click', async () => {
    if (!drop.file) return;
    alert.clear();
    upload.disabled = true;
    upload.classList.add('is-working');
    const form = new FormData();
    form.append('file', drop.file);
    try {
      const data = await call(`/api/classrooms/${ctx.classroom.id}/students/import`, { method: 'POST', form });
      result.replaceChildren(importReport(data, [
        { key: 'row', label: 'Row', sortable: true, align: 'end', width: '5em' },
        { key: 'error', label: 'Problem' },
      ], 'roster'));
      drop.reset();
      const text = `Roster imported: ${data.added} added, ${data.updated} updated, ${data.error_count} with problems.`;
      announce(text); // the report sits in the dialog; a toast would hide behind it
      result.scrollIntoView({ block: 'start', behavior: 'smooth' });
      await ctx.refreshStudents().catch(() => null);
      ctx.refreshClassroom().catch(() => null);
    } catch (error) {
      alert.show(error.status === 403 ? 'Only the class teacher can import the roster.' : `The file was not imported. ${describeError(error)}`);
    } finally {
      upload.classList.remove('is-working');
      upload.disabled = !drop.file;
    }
  });

  modal({
    title: 'Import the roster',
    kicker: ctx.classroom.name,
    size: 'lg',
    content: [
      el('p', { class: 'dlg__text', text: 'A CSV file with a header row. A USN already on the roster is updated, never added twice. Rows with a problem are skipped and listed below.' }),
      columns,
      el('div', { class: 'cr-import__row' }, [example, el('span', { class: 'cr-note', text: 'UTF-8, up to 2,000 students.' })]),
      alert.node,
      drop.node,
      el('div', { class: 'cr-import__row cr-import__row--end' }, upload),
      result,
    ],
    actions: [{ label: 'Done' }],
  });
}

/** The result of a CSV import: three numbers and a filterable table of row problems. */
export function importReport(data, columns, kind) {
  const nums = kind === 'roster'
    ? [['Added', data.added], ['Updated', data.updated], ['With problems', data.error_count]]
    : [['Imported', data.imported], ['Updated', data.updated], ['Skipped', data.skipped], ['With problems', data.error_count]];
  const tiles = el('div', { class: 'cr-report__tiles' }, nums.map(([label, value]) => stat({ label, value: value || 0, tone: label === 'With problems' && value ? 'low' : undefined })));
  const parts = [tiles];
  const errors = data.errors || [];
  if (errors.length) {
    const table = dataTable({
      caption: 'Rows that were not imported',
      columns,
      rows: errors.map((e, i) => ({ id: i, ...e })),
      filter: { placeholder: 'Filter problems', keys: columns.map((c) => c.key) },
      maxHeight: '320px',
    });
    parts.push(el('h3', { class: 'cr-report__title', text: data.error_count > errors.length ? `First ${errors.length} of ${data.error_count} problems` : 'Rows with a problem' }), table.node);
  } else {
    parts.push(el('p', { class: 'cr-report__ok' }, [icon('check'), 'Every row was read without a problem.']));
  }
  return el('div', { class: 'cr-report', 'data-stagger': '' }, parts);
}
