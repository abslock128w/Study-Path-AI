// Marks: pick a semester, download its template, upload the filled file, read the report; then the
// marks grid (students x subjects) and the catalogue subjects of that semester.
// Mentors see the grid and the catalogue for their mentees; the upload is hidden for them.
//
// Endpoints: GET /api/classrooms/:id/marks/template?semester=, POST /api/classrooms/:id/marks/import,
// GET /api/classrooms/:id/marks?semester=, GET /api/catalogue/subjects?scheme=&branch=&semester=.

import { el } from '../core/env.js';
import { call } from '../core/session.js';
import {
  segmented, when, skeleton, emptyState, tag, toast, dropZone, formAlert, describeError, formatPercent,
} from '../app/ui.js';
import { icon, btn, sectionHead, block, downloadFrom, announce, areaName, count, whenAttached } from './util.js';
import { importReport } from './roster.js';

const ERROR_KIND = {
  unknown_student: 'USN not on the roster',
  unknown_subject: 'Subject not in this class',
  invalid_mark: 'Mark not allowed',
  see_not_expected: 'SEE for a CIE-only subject',
};

const TYPE_LABEL = { theory: 'Theory', lab: 'Lab', integrated: 'Integrated', project: 'Project', practical: 'Practical' };

export function mountMarks(host, ctx, params = {}) {
  const room = ctx.classroom;
  const teacher = ctx.isClassTeacher;
  const off = [];
  const cache = new Map();
  const known = (ctx.summary && ctx.summary.marks_semesters) || [];
  let semester = Number(params.semester) || (known.length ? known[known.length - 1] : Math.max(1, room.semester - 1));

  const head = sectionHead({
    kicker: `${room.name} · Scheme ${room.scheme} · ${room.branch}`,
    title: 'Marks',
    text: teacher
      ? 'VTU marks, CIE and SEE, for any semester. Subject codes are checked against this class\'s scheme and branch.'
      : 'Your mentees\' VTU marks, semester by semester.',
  });

  // The kit's segmented control measures itself when built: build it once the section is on the page.
  const pickerSlot = el('div', { class: 'cr-sem-pick__slot' });
  const makePicker = () => segmented({
    label: 'Semester',
    name: 'marks-semester',
    value: String(semester),
    options: Array.from({ length: 8 }, (_, i) => ({ value: String(i + 1), label: `Sem ${i + 1}` })),
    onChange: (value) => {
      if (Number(value) === semester) return;
      semester = Number(value);
      paintSemester();
      loadAll();
    },
  });
  whenAttached(pickerSlot, () => pickerSlot.replaceChildren(makePicker().node));
  const pickerRow = el('div', { class: 'cr-sem-pick' }, [
    el('p', { class: 'mono cr-sem-pick__label', id: 'sem-pick-label', text: 'Semester' }),
    pickerSlot,
    el('p', { class: 'cr-sem-pick__hint', text: known.length ? `Marks so far for semester ${known.join(', ')}.` : 'No marks uploaded yet.' }),
  ]);

  // ----- upload, class teacher only
  let flow = null;
  const reportBox = el('div', { class: 'cr-marks__report', 'aria-live': 'polite' });
  const templateBtn = btn('Download template', { icon: 'download', kind: 'primary' });
  if (teacher) {
    const alert = formAlert();
    const upload = btn('Upload marks', { icon: 'upload', kind: 'primary', attrs: { disabled: '' } });
    const drop = dropZone({
      accept: ['.csv'], maxBytes: 4 * 1024 * 1024, title: 'Drop the filled CSV here, or click to choose',
      onFile: () => {
        upload.disabled = false;
        alert.clear();
      },
    });
    drop.input.setAttribute('aria-label', 'Marks CSV file');

    templateBtn.addEventListener('click', async () => {
      templateBtn.disabled = true;
      templateBtn.classList.add('is-working');
      try {
        const name = await downloadFrom(`/api/classrooms/${room.id}/marks/template?semester=${semester}`, `marks-sem${semester}.csv`);
        announce(`Template downloaded as ${name}.`);
      } catch (error) {
        toast(error.status === 403 ? 'Only the class teacher can download the template.' : `The template did not download. ${describeError(error)}`, { kind: 'error' });
      } finally {
        templateBtn.disabled = false;
        templateBtn.classList.remove('is-working');
      }
    });

    upload.addEventListener('click', async () => {
      if (!drop.file) return;
      alert.clear();
      upload.disabled = true;
      upload.classList.add('is-working');
      const form = new FormData();
      form.append('file', drop.file);
      try {
        const data = await call(`/api/classrooms/${room.id}/marks/import`, { method: 'POST', form });
        drop.reset();
        reportBox.replaceChildren(marksReport(data, room));
        const text = `Marks uploaded: ${data.imported} new, ${data.updated} updated, ${data.skipped} skipped, ${data.error_count} with problems.`;
        announce(text);
        toast(text, { kind: data.error_count ? 'info' : 'ok' });
        cache.clear();
        ctx.emit('marks:changed', { semester });
        ctx.refreshStudents().catch(() => null);
        loadGrid();
      } catch (error) {
        alert.show(error.status === 403 ? 'Only the class teacher can upload marks.' : `The file was not imported. ${describeError(error)}`);
      } finally {
        upload.classList.remove('is-working');
        upload.disabled = !drop.file;
      }
    });

    flow = el('ol', { class: 'cr-steps3', 'aria-label': 'Upload marks in three steps' }, [
      el('li', { class: 'cr-steps3__item' }, [
        el('span', { class: 'mono cr-steps3__no', text: '01' }),
        el('h3', { class: 'cr-steps3__title', text: 'Pick the semester' }),
        el('p', { class: 'cr-steps3__text', id: 'step1-text' }),
      ]),
      el('li', { class: 'cr-steps3__item' }, [
        el('span', { class: 'mono cr-steps3__no', text: '02' }),
        el('h3', { class: 'cr-steps3__title', text: 'Download the template' }),
        el('p', { class: 'cr-steps3__text', text: 'One row per student and subject of that semester, with any marks already uploaded filled in.' }),
        templateBtn,
      ]),
      el('li', { class: 'cr-steps3__item cr-steps3__item--wide' }, [
        el('span', { class: 'mono cr-steps3__no', text: '03' }),
        el('h3', { class: 'cr-steps3__title', text: 'Fill in CIE and SEE, then upload' }),
        el('p', { class: 'cr-steps3__text', text: 'Keep the columns usn, subject_code, cie and see, with plain numbers such as 42 or 42.5. Leave both marks blank to skip a row, for example an elective the student did not take. Up to 4 MB.' }),
        el('p', { class: 'cr-steps3__text', text: 'Leave SEE empty until the result is out. The app treats those marks as provisional. CIE-only subjects never take a SEE mark.' }),
        alert.node,
        drop.node,
        el('div', { class: 'cr-import__row cr-import__row--end' }, upload),
      ]),
    ]);
  }

  const gridBox = el('div', { class: 'cr-grid-box' });
  const catBox = el('div', { class: 'cr-cat-box' });
  const gridBlock = block({ kicker: 'Grid', title: 'Marks by student', text: '', body: gridBox, id: 'grid-title' });
  const catBlock = block({ kicker: 'Catalogue', title: 'Subjects this semester', text: `What the VTU ${room.scheme} catalogue lists for ${room.branch}. Only these codes are accepted.`, body: catBox, id: 'cat-title' });

  host.append(
    head,
    pickerRow,
    teacher
      ? block({ kicker: 'Upload', title: 'Upload marks in three steps', body: el('div', {}, [flow, reportBox]), id: 'upload-title' })
      : el('div', { class: 'cr-callout' }, [icon('lock'), el('p', { text: 'Only the class teacher uploads marks. You can see your mentees\' marks below, and they update as soon as new marks are uploaded.' })]),
    gridBlock,
    catBlock,
  );

  function paintSemester() {
    const label = templateBtn.querySelector('[data-label]');
    if (label) label.textContent = `Download semester ${semester} template`;
    const step1 = host.querySelector('#step1-text');
    if (step1) step1.textContent = `Semester ${semester} is selected above. Change it there to upload another semester.`;
    gridBlock.querySelector('.cr-block__title').textContent = `Semester ${semester} marks`;
    catBlock.querySelector('.cr-block__title').textContent = `Semester ${semester} subjects`;
  }

  function loadGrid() {
    const sem = semester;
    return when(async () => {
      if (!cache.has(sem)) cache.set(sem, call(`/api/classrooms/${room.id}/marks?semester=${sem}`).catch((e) => { cache.delete(sem); throw e; }));
      return cache.get(sem);
    }, {
      into: gridBox,
      loading: () => skeleton({ kind: 'table', rows: 8, label: 'Loading marks' }),
      isEmpty: (data) => !data || !data.rows.length || !data.rows.some((r) => Object.keys(r.marks || {}).length),
      empty: (data) => emptyState({
        icon: 'chart',
        title: `No marks for semester ${sem} yet`,
        text: data && !data.rows.length
          ? (ctx.isMentor ? 'You have no mentees yet.' : 'Add students to the roster first.')
          : (teacher ? 'Download the template above, fill in CIE and SEE, and upload it.' : 'The class teacher has not uploaded them yet.'),
      }),
      render: (data) => (semester === sem ? marksGrid(data, ctx) : el('div')),
    });
  }

  function loadCatalogue() {
    const sem = semester;
    return when(() => call(`/api/catalogue/subjects?scheme=${encodeURIComponent(room.scheme)}&branch=${encodeURIComponent(room.branch)}&semester=${sem}`), {
      into: catBox,
      loading: () => skeleton({ kind: 'table', rows: 5, label: 'Loading subjects' }),
      isEmpty: (data) => !data.subjects.length,
      empty: () => emptyState({ icon: 'book', title: 'No subjects listed', text: `The catalogue has no semester ${sem} subjects for ${room.scheme} ${room.branch}.` }),
      render: (data) => catalogueTable(data.subjects),
    });
  }

  function loadAll() {
    loadGrid();
    loadCatalogue();
  }

  paintSemester();
  loadAll();
  off.push(ctx.on('marks:changed', () => {
    cache.clear();
    loadGrid();
  }));
  off.push(ctx.on('students:changed', () => {
    cache.clear();
    loadGrid();
  }));

  return {
    refresh: () => {
      cache.clear();
      loadAll();
    },
    destroy() {
      off.forEach((fn) => fn());
    },
  };
}

// ---------- Report after an upload ----------

function marksReport(data, room) {
  const columns = [
    { key: 'row', label: 'Row', sortable: true, align: 'end', width: '5em' },
    { key: 'usn', label: 'USN', sortable: true, mono: true },
    { key: 'subject_code', label: 'Subject', sortable: true, mono: true },
    { key: 'kind', label: 'Problem', sortable: true },
    { key: 'error', label: 'Details' },
  ];
  const rows = (data.errors || []).map((e) => ({ ...e, kind: ERROR_KIND[e.code] || 'Problem' }));
  const node = importReport({ ...data, errors: rows }, columns, 'marks');
  const tips = [];
  const codes = new Set(rows.map((r) => r.code));
  if ((data.unknown_subjects || []).length) {
    tips.push(el('div', { class: 'cr-callout cr-callout--warn' }, [
      icon('alert'),
      el('div', {}, [
        el('p', { class: 'cr-callout__title', text: `${count(data.unknown_subjects.length, 'subject code')} not in this class` }),
        el('p', { text: `These codes are not in the VTU ${room.scheme} catalogue for ${room.branch}: ` }),
        el('p', { class: 'mono cr-callout__codes', text: data.unknown_subjects.join(', ') }),
        el('p', { text: 'Check for typing mistakes, and that the file is for this class\'s scheme and branch. The accepted codes are listed under the subjects below. Rows with these codes were skipped; fix them and upload the file again.' }),
      ]),
    ]));
  }
  if (codes.has('unknown_student')) tips.push(el('p', { class: 'cr-note', text: 'USN not on the roster: add the student in Students first, or correct the USN in the file.' }));
  if (codes.has('invalid_mark')) tips.push(el('p', { class: 'cr-note', text: 'Mark not allowed: use plain numbers such as 42 or 42.5, between 0 and the subject\'s maximum.' }));
  if (codes.has('see_not_expected')) tips.push(el('p', { class: 'cr-note', text: 'SEE for a CIE-only subject: these subjects have no semester-end exam. Leave SEE empty for them and upload again.' }));
  // Guidance first, then the table of rows.
  if (tips.length) node.firstElementChild.after(...tips);
  return node;
}

// ---------- The grid ----------

function marksGrid(data, ctx) {
  // Hide subjects nobody has a mark in (electives not taken), and say so.
  const used = data.subjects.filter((s) => data.rows.some((r) => r.marks && r.marks[s.code]));
  const hidden = data.subjects.length - used.length;

  const thead = el('thead', {}, el('tr', {}, [
    el('th', { scope: 'col', class: 'cr-grid__sticky', text: 'Student' }),
    ...used.map((s) => el('th', { scope: 'col', class: 'is-end cr-grid__subj', title: s.title }, [
      el('span', { class: 'cr-grid__code', text: s.code }),
      el('span', { class: 'cr-grid__title', text: s.see_max === 0 ? `${s.title} · CIE only` : s.title }),
    ])),
    el('th', { scope: 'col', class: 'is-end', text: 'Average' }),
    el('th', { scope: 'col', class: 'is-end', text: 'Fails' }),
  ]));

  let totalFails = 0;
  let totalPending = 0;
  const body = el('tbody', {}, data.rows.map((r) => {
    let sum = 0;
    let n = 0;
    let fails = 0;
    let pendings = 0;
    const cells = used.map((s) => {
      const m = r.marks && r.marks[s.code];
      if (!m) return el('td', { class: 'is-end cr-dim', text: '–' });
      const fail = m.result === 'fail';
      const pending = m.result === 'pending' || m.provisional === true;
      // A provisional (CIE only so far) mark is shown but left out of the average.
      if (!pending) {
        sum += Number(m.total) || 0;
        n += 1;
      } else pendings += 1;
      if (fail) fails += 1;
      const see = s.see_max ? `SEE ${m.see ?? 'pending'} of ${s.see_max}` : 'CIE only';
      const detail = `CIE ${m.cie ?? '–'} of ${s.cie_max}, ${see}`;
      return el('td', { class: `is-end cr-grid__cell${fail ? ' is-fail' : ''}${pending ? ' is-pending' : ''}`, title: detail }, [
        fail ? el('span', { class: 'cr-fail-mark', 'aria-hidden': 'true', text: '✕' }) : null,
        pending ? el('span', { class: 'cr-pending-mark', 'aria-hidden': 'true', text: '○' }) : null,
        formatPercent(m.total),
        fail ? el('span', { class: 'sr-only', text: ', fail' }) : null,
        pending ? el('span', { class: 'sr-only', text: ', SEE pending' }) : null,
      ]);
    });
    totalFails += fails;
    totalPending += pendings;
    const open = el('button', { type: 'button', class: 'tbl__open cr-grid__who' }, [
      el('span', { class: 'cr-grid__name', text: r.name }),
      el('span', { class: 'mono cr-grid__usn', text: r.usn }),
    ]);
    open.addEventListener('click', () => ctx.openStudent(r.student_id));
    return el('tr', {}, [
      el('th', { scope: 'row', class: 'cr-grid__sticky' }, open),
      ...cells,
      el('td', { class: 'is-end cr-grid__avg', text: n ? formatPercent(sum / n, { decimals: 1 }) : '–' }),
      el('td', { class: `is-end${fails ? ' is-fail' : ''}` }, fails ? [el('span', { class: 'cr-fail-mark', 'aria-hidden': 'true', text: '✕' }), String(fails)] : '0'),
    ]);
  }));

  const legend = el('p', { class: 'cr-legend' }, [
    el('span', {}, [el('span', { class: 'cr-fail-mark', 'aria-hidden': 'true', text: '✕' }), ' Fail']),
    totalPending ? el('span', {}, [el('span', { class: 'cr-pending-mark', 'aria-hidden': 'true', text: '○' }), ` SEE pending (${totalPending}): CIE only so far, left out of averages`]) : null,
    el('span', { text: 'Totals are percentages of CIE plus SEE.' }),
    el('span', { text: `${count(data.rows.length, ctx.isMentor ? 'mentee' : 'student')} · ${count(totalFails, 'fail')}` }),
    hidden ? el('span', { text: `${count(hidden, 'subject')} with no marks hidden.` }) : null,
  ]);

  return el('div', { class: 'cr-grid' }, [
    legend,
    el('div', { class: 'tbl__scroll cr-scroll cr-grid__scroll', tabindex: '0', role: 'region', 'aria-label': `Semester ${data.semester} marks, scroll sideways for more subjects` },
      el('table', { class: 'tbl__table cr-grid__table' }, [el('caption', { class: 'sr-only', text: `Semester ${data.semester} marks by student and subject` }), thead, body])),
  ]);
}

function catalogueTable(subjects) {
  return el('div', { class: 'tbl__scroll cr-scroll', tabindex: '0', role: 'region', 'aria-label': 'Catalogue subjects' }, el('table', { class: 'tbl__table' }, [
    el('caption', { class: 'sr-only', text: 'Catalogue subjects of this semester' }),
    el('thead', {}, el('tr', {}, ['Code', 'Subject', 'Credits', 'Type', 'CIE max', 'SEE max', 'Areas'].map((h, i) => el('th', { scope: 'col', class: [2, 4, 5].includes(i) ? 'is-end' : '', text: h })))),
    el('tbody', {}, subjects.map((s) => el('tr', {}, [
      el('td', { class: 'is-mono', text: s.code }),
      el('td', {}, [
        el('span', { text: s.title }),
        s.elective ? el('span', { class: 'cr-elective' }, tag('Elective')) : null,
        !s.see_max ? el('span', { class: 'cr-elective' }, tag('CIE only', { tone: 'good' })) : null,
      ]),
      el('td', { class: 'is-end', text: String(s.credits ?? '–') }),
      el('td', { text: TYPE_LABEL[s.type] || s.type || '–' }),
      el('td', { class: 'is-end', text: String(s.cie_max ?? '–') }),
      el('td', { class: 'is-end', text: s.see_max ? String(s.see_max) : '–' }),
      el('td', { text: (s.areas || []).map((a) => areaName(a)).join(', ') || '–' }),
    ]))),
  ]));
}

