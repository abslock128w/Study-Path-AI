// Kitchen sink for the app UI kit (js/app/ui.js). Every component, in the real shell, with fake data.
// Served only with STUDYPATH_DEV_PAGES=1. ?user=student|teacher picks the signed-in person.

import {
  el, mountShell, lines, toast, modal, drawer, confirmDialog, field, input, passwordInput, setFieldErrors,
  clearFieldErrors, formAlert, busy, buttonDone, card, stat, progressBar, progressRing, tag, levelChip, riskChip,
  avatar, emptyState, errorState, skeleton, when, tabs, segmented, dropZone, dataTable, formatDate, formatDue,
  formatPercent, formatBytes, formatTrend, areaLabel, icon, staggerIn, swap, shake, bootPage,
} from '../js/app/ui.js';

const who = new URLSearchParams(window.location.search).get('user') === 'teacher'
  ? { username: 'demo.teacher', role: 'teacher', display_name: 'Prof. Meera N', home: '/classroom' }
  : { username: '1SP23CS001', role: 'student', display_name: 'Asha Rao', home: '/me' };

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STUDENTS = [
  ['1SP23CS001', 'Asha Rao', 61.4, 'high', 1], ['1SP23CS002', 'Bharath Kumar', 72.9, 'low', 0],
  ['1SP23CS003', 'Chitra Nayak', 55.2, 'medium', 0], ['1SP23CS004', 'Deepak Shetty', null, null, 0],
  ['1SP23CS005', 'Esha Patil', 81.6, 'low', 0], ['1SP23CS006', 'Farhan Ali', 47.8, 'high', 2],
  ['1SP23CS007', 'Gauri Joshi', 66.1, 'low', 0], ['1SP23CS008', 'Harsha V', 58.4, 'medium', 1],
  ['1SP23CS009', 'Ishaan Rao', 69.9, 'low', 0], ['1SP23CS010', 'Jyothi M', 52.7, 'medium', 0],
  ['1SP23CS011', 'Kiran B', 44.1, 'high', 3], ['1SP23CS012', 'Lavanya S', 77.3, 'low', 0],
].map(([usn, name, average, risk, backlogs], i) => ({ id: i + 1, usn, name, average, risk, backlogs, joined: i % 3 !== 0 }));

const RISK_ORDER = { high: 0, medium: 1, low: 2 };

function head(kicker, titleParts, text) {
  const h1 = el('h1', { class: 'display page-head__title' }, lines(titleParts));
  return el('header', { class: 'page-head' }, [
    el('p', { class: 'mono page-head__kicker', text: kicker }), h1, text ? el('p', { class: 'page-head__text', text }) : null,
  ]);
}

const block = (title, ...children) => el('section', { class: 'kit-block' }, [el('h2', { class: 'mono kit-block__title', text: title }), ...children]);

// ---------- Sections ----------

function overview() {
  return el('div', { 'data-stagger': '' }, [
    head('Overview · kit', ['Every piece,', el('em', { class: 'serif', text: 'in motion.' })], 'Stats count up, bars and rings fill once when they come into view.'),
    block('Stat tiles', el('div', { class: 'grid', vars: { '--min': '220px' } }, [
      stat({ label: 'Average', value: 61.4, decimals: 1, suffix: '%', hint: 'Across 38 subjects' }),
      stat({ label: 'Backlogs', value: 1, hint: 'Mathematics-I', tone: 'low' }),
      stat({ label: 'Steps done', value: 3, suffix: '/9', hint: 'Rebuild your mathematics' }),
      stat({ label: 'No data', value: null, hint: 'Shows a dash' }),
    ])),
    block('Progress', el('div', { class: 'grid', vars: { '--min': '260px' } }, [
      card({ kicker: 'Journey', title: 'Rebuild your mathematics', body: [progressBar({ value: 3, max: 9, label: 'Steps done' }), progressBar({ value: 43, label: 'Mathematics average', tone: 'low' })] }),
      card({ kicker: 'Rings', title: 'Progress rings', body: el('div', { class: 'kit-row' }, [
        progressRing({ value: 33, label: 'Journey', center: '3/9' }),
        progressRing({ value: 61, label: 'Average', tone: 'average', size: 84 }),
        progressRing({ value: 88, label: 'Attendance', tone: 'good', size: 72, stroke: 6 }),
      ]) }),
    ])),
    block('Levels and risk (word plus colour plus shape)', el('div', { class: 'kit-row' }, [
      levelChip('weak'), levelChip('watch'), levelChip('steady'), levelChip('strong'),
      riskChip('high'), riskChip('medium'), riskChip('low'), riskChip(null),
      tag('Elective', { tone: 'accent' }), tag(areaLabel('ai_data')),
    ])),
    block('Cards', el('div', { class: 'grid' }, [
      card({ kicker: 'Forecast · semester 6', title: 'Machine Learning', tone: 'low', body: [el('p', { text: 'It leans on mathematics (your 43%) and AI and data (no marks yet).' }), el('div', { class: 'kit-row' }, [riskChip('high'), tag('Expected 44%')])] }),
      card({ kicker: 'Assignment', title: 'Unit 2 problem sheet', body: el('p', { text: `${formatDue('2026-12-20')} · ${formatDate('2026-12-20')}` }), foot: [tag('Machine Learning'), el('span', { class: 'mono', text: formatBytes(88211) })] }),
      card({ kicker: 'Area', title: 'Mathematics', tone: 'average', body: el('p', { text: formatTrend(-3.5) }) }),
    ])),
    block('Avatars', el('div', { class: 'kit-row' }, STUDENTS.slice(0, 6).map((s) => avatar(s.name, { size: 40 })))),
  ]);
}

function forms() {
  const alert = formAlert();
  const submit = el('button', { class: 'btn btn--primary', type: 'submit' }, [el('span', { 'data-label': '', text: 'Save journey' }), icon('arrow')]);
  const form = el('form', { class: 'kit-form', novalidate: '' }, [
    alert.node,
    field('Journey title', input({ name: 'title', maxlength: 160 }), { hint: 'Up to 160 characters.' }),
    field('Resource link', input({ name: 'steps[0].resource_url', type: 'url', placeholder: 'https://' }), { optional: true }),
    field('Password', passwordInput({ name: 'password', autocomplete: 'new-password' }), { hint: 'Show and hide keeps the caret.' }),
    field('Area', el('select', { name: 'area' }, ['mathematics', 'programming', 'ai_data'].map((a) => el('option', { value: a, text: areaLabel(a) })))),
    el('div', { class: 'kit-row' }, [submit]),
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearFieldErrors(form);
    alert.clear();
    const done = busy(submit, 'Saving');
    await wait(1400);
    done();
    if (!form.elements.title.value.trim()) {
      // The shape of an API 400: { fields: { name: message } }. Unknown keys land in the alert.
      const { unmatched } = setFieldErrors(form, { title: 'Title is required.', 'steps[0].resource_url': 'Links must start with http:// or https://.', note: 'This message matched no field.' });
      alert.show(Object.values(unmatched).join(' ') || 'Please correct the highlighted fields.');
      shake(form);
      return;
    }
    buttonDone(submit, 'Saved');
    toast('Journey saved.', { kind: 'ok' });
  });

  const seg = segmented({ label: 'Show students', name: 'risk', value: 'all', options: [{ value: 'all', label: 'All' }, { value: 'high', label: 'High risk' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }], onChange: (v) => toast(`Filter: ${v}`) });
  const drop = dropZone({ accept: ['.csv'], maxBytes: 4 * 1024 * 1024, title: 'Drop the marks CSV here, or click to choose', onFile: (file) => toast(`${file.name} is ready to upload.`, { kind: 'ok' }) });
  const t = tabs({
    label: 'Semesters', active: 's2',
    items: [1, 2, 3, 4, 5].map((n) => ({ id: `s${n}`, label: `Semester ${n}`, count: n + 5 })),
    onChange: (id, panel) => swap(panel, el('p', { class: 'kit-muted', text: `Marks of ${id.replace('s', 'semester ')} would be here.` })),
  });

  return el('div', { 'data-stagger': '' }, [
    head('Forms · kit', ['Fields that', el('em', { class: 'serif', text: 'answer back.' })], 'Submit with an empty title to see API field errors mapped onto the inputs.'),
    block('Form with field errors, busy and done states', form),
    block('Segmented control', seg.node),
    block('Tabs', t.node),
    block('File drop zone (.csv, 4 MB)', drop.node),
  ]);
}

function data() {
  const table = dataTable({
    caption: 'Roster',
    columns: [
      { key: 'usn', label: 'USN', sortable: true, mono: true },
      { key: 'name', label: 'Name', sortable: true },
      { key: 'average', label: 'Average', sortable: true, align: 'end', render: (r) => formatPercent(r.average, { decimals: 1 }) },
      { key: 'backlogs', label: 'Backlogs', sortable: true, align: 'end' },
      { key: 'risk', label: 'Risk', sortable: true, value: (r) => RISK_ORDER[r.risk], render: (r) => riskChip(r.risk) },
      { key: 'joined', label: 'Joined', render: (r) => (r.joined ? 'Yes' : 'Not yet') },
    ],
    rows: STUDENTS,
    filter: { placeholder: 'Name or USN', keys: ['name', 'usn'] },
    onRowClick: (row) => openStudent(row),
    maxHeight: '420px',
  });

  const loaderBox = el('div', { class: 'kit-load' });
  const run = (mode) => when(async () => {
    await wait(1200);
    if (mode === 'error') throw Object.assign(new Error('The server answered with an error (500).'), { status: 500 });
    return mode === 'empty' ? [] : STUDENTS.slice(0, 3);
  }, {
    into: loaderBox,
    loading: () => skeleton({ kind: 'cards', count: 3 }),
    render: (rows) => el('div', { class: 'grid', 'data-stagger': '' }, rows.map((s) => card({ kicker: s.usn, title: s.name, body: riskChip(s.risk) }))),
    empty: () => emptyState({ icon: 'path', title: 'No journeys yet', text: 'When your teacher assigns one, it shows up here.' }),
  });
  const buttons = el('div', { class: 'kit-row' }, ['data', 'empty', 'error'].map((mode) => {
    const b = el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: `Load: ${mode}` });
    b.addEventListener('click', () => run(mode));
    return b;
  }));
  run('data');

  return el('div', { 'data-stagger': '' }, [
    head('Data · kit', ['Tables that', el('em', { class: 'serif', text: 'sort.' })], 'Sticky header, sortable columns, a text filter. Rows open a drawer.'),
    block('Data table', table.node),
    block('when(): loading, data, empty and error', buttons, loaderBox),
    block('Skeletons (shimmer runs five times, then rests)', el('div', { class: 'grid', vars: { '--min': '300px' } }, [skeleton({ kind: 'text', lines: 4 }), skeleton({ kind: 'table', rows: 4 })])),
    block('Empty and error states', el('div', { class: 'grid', vars: { '--min': '300px' } }, [
      emptyState({ title: 'No assignments', text: 'Nothing is due. Enjoy it.', action: { label: 'Open journeys', onClick: () => toast('Would open journeys') } }),
      errorState(Object.assign(new Error('x'), { status: 0 }), () => toast('Retrying')),
    ])),
  ]);
}

function openStudent(row) {
  drawer({
    kicker: row.usn,
    title: row.name,
    content: [
      el('div', { class: 'kit-row' }, [avatar(row.name, { size: 48 }), riskChip(row.risk), tag(row.joined ? 'Joined' : 'Not joined yet')]),
      el('div', { class: 'grid', vars: { '--min': '160px' } }, [stat({ label: 'Average', value: row.average, decimals: 1, suffix: '%' }), stat({ label: 'Backlogs', value: row.backlogs })]),
      progressBar({ value: row.average || 0, label: 'Average across all subjects', tone: row.risk === 'high' ? 'low' : 'good' }),
      field('Note for the mentor', el('textarea', { name: 'note', maxlength: 2000 }), { optional: true }),
    ],
    actions: [
      { label: 'Close', kind: 'ghost' },
      { label: 'Save note', kind: 'primary', onClick: async (close) => { await wait(900); toast('Note saved.', { kind: 'ok' }); close(true); } },
    ],
  });
}

function overlays() {
  const button = (label, onClick, kind = 'ghost') => {
    const b = el('button', { class: `btn btn--sm btn--${kind}`, type: 'button' }, el('span', { text: label }));
    b.addEventListener('click', onClick);
    return b;
  };
  return el('div', { 'data-stagger': '' }, [
    head('Overlays · kit', ['Toasts and', el('em', { class: 'serif', text: 'dialogs.' })], 'Esc closes, Tab stays inside, focus returns to the button that opened it.'),
    block('Toasts', el('div', { class: 'kit-row' }, [
      button('Info toast', () => toast('Marks for semester 5 are in.')),
      button('Success toast', () => toast('Journey assigned to 14 students.', { kind: 'ok' })),
      button('Error toast', () => toast('Could not save the journey. Check your connection and try again.', { kind: 'error' })),
    ])),
    block('Dialogs', el('div', { class: 'kit-row' }, [
      button('Confirm', async () => toast((await confirmDialog({ title: 'Assign this journey?', text: 'It goes to the 14 students weak in mathematics.', confirmLabel: 'Assign' })) ? 'Confirmed.' : 'Cancelled.')),
      button('Danger confirm', async () => toast((await confirmDialog({ title: 'Remove Asha Rao?', text: 'Her login is deleted. Marks and progress are kept.', confirmLabel: 'Remove', danger: true })) ? 'Removed.' : 'Kept.')),
      button('Modal with a form', () => modal({
        title: 'Add a mentor', kicker: 'CSE 6A',
        content: [field('Username', input({ name: 'username', autocomplete: 'off' }), { hint: 'A new account is made if it does not exist.' }), field('Name', input({ name: 'name' }), { optional: true })],
        actions: [{ label: 'Cancel' }, { label: 'Add mentor', kind: 'primary', onClick: async (close) => { await wait(800); close(true); toast('Mentor added.', { kind: 'ok' }); } }],
      })),
      button('Drawer', () => openStudent(STUDENTS[0]), 'primary'),
    ])),
  ]);
}

const SECTIONS = { overview, forms, data, overlays };

bootPage(() => {
  const shell = mountShell({
    user: who,
    nav: [
      { id: 'overview', label: 'Overview', icon: 'home' },
      { id: 'forms', label: 'Forms', icon: 'clipboard' },
      { id: 'data', label: 'Data', icon: 'chart' },
      { id: 'overlays', label: 'Overlays', icon: 'spark' },
    ],
    onNavigate: (id) => SECTIONS[id](),
    backdrop: { formation: 'nebula', intensity: 0.22 },
  });
  shell.setBadge('overlays', 3);
  window.__kit = { shell, staggerIn };
});
