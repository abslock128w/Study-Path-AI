// Overview: the class at a glance. Join code (class teacher), stat tiles, risk distribution,
// weak areas across the class (click to filter the roster) and the students who need attention first.
// Mentors see the same picture for their mentees only.
//
// Endpoints: GET /api/classrooms/:id (summary), GET /api/classrooms/:id/students (via ctx.students()),
// POST /api/classrooms/:id/join-code, PATCH /api/classrooms/:id, DELETE /api/classrooms/:id.

import { el, gsap } from '../core/env.js';
import { call } from '../core/session.js';
import {
  stat, riskChip, avatar, emptyState, errorState, skeleton, toast, modal, confirmDialog, field, input,
  formAlert, setFieldErrors, describeError, formatPercent, swap, RISKS,
} from '../app/ui.js';
import { motionOK, EASE, onFirstView } from '../app/motion.js';
import { icon, btn, bar, sectionHead, block, copyText, announce, areaName, byNeed, count, selectControl } from './util.js';

const RISK_ROWS = [
  { key: 'high', label: 'High risk', rule: 'Any backlog, an average under 50%, or two or more weak areas.' },
  { key: 'medium', label: 'Medium risk', rule: 'One weak area, or an average under 60%.' },
  { key: 'low', label: 'Low risk', rule: 'None of the above.' },
];

const prettyCode = (code) => (code && code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code || '');

export function mountOverview(host, ctx) {
  const room = ctx.classroom;
  const off = [];

  const kicker = [`Scheme ${room.scheme}`, room.branch, `Semester ${room.semester}`, room.section ? `Section ${room.section}` : null].filter(Boolean).join(' · ');
  const headActions = [];
  if (ctx.isClassTeacher) headActions.push(btn('Edit class', { icon: 'edit', onClick: () => editClassDialog(ctx) }));
  const head = sectionHead({
    kicker: ctx.isMentor ? `${room.name} · ${kicker}` : kicker,
    title: ctx.isMentor ? 'Your mentees' : room.name,
    text: ctx.isMentor
      ? `You mentor these students in ${room.name}. Class teacher: ${room.class_teacher || 'not named'}.`
      : `Your class at a glance. Open any student to see the picture they see.`,
    actions: headActions,
  });

  const body = el('div', { class: 'cr-overview' });
  host.append(head);
  if (ctx.isClassTeacher) host.append(joinCard(ctx));
  host.append(body);

  async function render({ animate = false } = {}) {
    let students;
    try {
      students = await ctx.students();
    } catch (error) {
      await swap(body, errorState(error, () => render({ animate: true })));
      return;
    }
    const node = overviewBody(ctx, students);
    if (animate || body.childElementCount) await swap(body, node);
    else body.replaceChildren(node);
  }

  body.append(skeleton({ kind: 'stats', count: 5, label: 'Loading the class' }));
  render();

  const refresh = async () => {
    try {
      await ctx.refreshClassroom();
    } catch (error) {
      console.warn('[overview] summary refresh failed:', error);
    }
    render({ animate: true });
  };
  off.push(ctx.on('students:changed', refresh));
  off.push(ctx.on('marks:changed', refresh));

  return {
    refresh,
    destroy() {
      off.forEach((fn) => fn());
    },
  };
}

// ---------- Join code ----------

function joinCard(ctx) {
  const room = ctx.classroom;
  const chars = el('p', { class: 'cr-join__code', 'aria-label': 'Join code' });
  const status = el('p', { class: 'cr-join__status' });
  const toggleText = el('span', { class: 'cr-switch-btn__text' });
  const toggle = el('button', { type: 'button', role: 'switch', class: 'cr-switch-btn' }, [
    el('span', { class: 'cr-switch-btn__track', 'aria-hidden': 'true' }, el('span', { class: 'cr-switch-btn__thumb' })),
    toggleText,
  ]);
  const origin = window.location.origin;
  const steps = el('ol', { class: 'cr-join__steps' });

  function paintCode(animate) {
    const code = prettyCode(room.join_code);
    chars.setAttribute('aria-label', `Join code ${room.join_code ? room.join_code.split('').join(' ') : 'not set'}`);
    chars.replaceChildren(...code.split('').map((ch) => el('span', { class: ch === '-' ? 'cr-join__dash' : '', 'aria-hidden': 'true', text: ch })));
    if (animate && motionOK) {
      gsap.fromTo(chars.children, { opacity: 0, yPercent: 60 }, { opacity: 1, yPercent: 0, duration: 0.8, ease: EASE.out, stagger: 0.04, clearProps: 'transform,opacity' });
    }
    steps.replaceChildren(
      el('li', {}, [el('span', { class: 'mono cr-join__no', text: '1' }), el('span', {}, ['Students go to ', el('a', { class: 'cr-link', href: '/join', text: `${origin.replace(/^https?:\/\//, '')}/join` }), '.'])]),
      el('li', {}, [el('span', { class: 'mono cr-join__no', text: '2' }), el('span', { text: `They enter ${code} and their USN, then choose a password.` })]),
    );
  }

  function paintState() {
    const open = Boolean(room.joining_open);
    toggle.setAttribute('aria-checked', String(open));
    toggleText.textContent = open ? 'Joining is open' : 'Joining is closed';
    status.textContent = open
      ? `${room.joined_count} of ${room.student_count} students have joined.`
      : 'New students cannot join until you open joining again. Students who joined can still sign in.';
    card.classList.toggle('is-closed', !open);
  }

  const copyBtn = btn('Copy code', {
    icon: 'copy',
    onClick: async () => {
      const ok = await copyText(room.join_code || '');
      const label = copyBtn.querySelector('[data-label]');
      label.textContent = ok ? 'Copied' : 'Copy failed';
      announce(ok ? 'Join code copied.' : 'Could not copy. Select the code and copy it yourself.');
      setTimeout(() => {
        label.textContent = 'Copy code';
      }, 1800);
    },
  });

  const regen = btn('New code', {
    icon: 'refresh',
    onClick: async () => {
      const ok = await confirmDialog({
        title: 'Make a new join code?',
        text: 'The current code stops working at once. Students who already joined are not affected. Share the new code with anyone still to join.',
        confirmLabel: 'Make a new code',
      });
      if (!ok) return;
      regen.disabled = true;
      try {
        const data = await call(`/api/classrooms/${room.id}/join-code`, { method: 'POST' });
        Object.assign(room, data.classroom);
        paintCode(true);
        toast('New join code ready. The old one no longer works.', { kind: 'ok' });
      } catch (error) {
        toast(error.status === 403 ? 'Only the class teacher can change the join code.' : `The code was not changed. ${describeError(error)}`, { kind: 'error' });
      } finally {
        regen.disabled = false;
      }
    },
  });

  toggle.addEventListener('click', async () => {
    const before = Boolean(room.joining_open);
    room.joining_open = !before; // optimistic, rolled back below on failure
    paintState();
    toggle.disabled = true;
    try {
      const data = await call(`/api/classrooms/${room.id}`, { method: 'PATCH', json: { joining_open: !before } });
      Object.assign(room, data.classroom);
      paintState();
      announce(room.joining_open ? 'Joining is open.' : 'Joining is closed.');
    } catch (error) {
      room.joining_open = before;
      paintState();
      toast(`Joining was not changed. ${describeError(error)}`, { kind: 'error' });
    } finally {
      toggle.disabled = false;
    }
  });

  const card = el('section', { class: 'cr-join', 'aria-labelledby': 'join-title' }, [
    el('div', { class: 'cr-join__main' }, [
      el('h2', { class: 'mono cr-join__label', id: 'join-title', text: 'Join code' }),
      chars,
      el('div', { class: 'cr-join__buttons' }, [copyBtn, regen]),
    ]),
    el('div', { class: 'cr-join__side' }, [
      el('p', { class: 'mono cr-join__label', text: 'How students join' }),
      steps,
      el('div', { class: 'cr-join__toggle' }, [toggle, status]),
    ]),
  ]);
  paintCode(false);
  paintState();
  return card;
}

// ---------- Body: stats, risk, weak areas, attention ----------

function overviewBody(ctx, students) {
  const room = ctx.classroom;
  const summary = ctx.summary || {};
  const joined = students.filter((s) => s.joined).length;
  const backlogs = students.reduce((sum, s) => sum + (s.backlogs || 0), 0);
  const withBacklogs = students.filter((s) => s.backlogs > 0).length;
  const total = ctx.isMentor ? students.length : room.student_count;

  if (!total) {
    return el('div', { class: 'cr-overview__inner' }, emptyState({
      icon: 'users',
      title: ctx.isMentor ? 'No mentees yet' : 'No students on the roster yet',
      text: ctx.isMentor
        ? 'The class teacher has not given you any students yet.'
        : 'Add students one by one or import the roster as a CSV. Then share the join code.',
      action: ctx.isMentor ? null : { label: 'Go to students', onClick: () => ctx.navigate('roster') },
    }));
  }

  const tiles = el('div', { class: 'cr-stats', 'data-stagger': '' }, [
    stat({ label: ctx.isMentor ? 'Mentees' : 'Students', value: total, hint: ctx.isMentor ? `In ${room.name}` : 'On the roster' }),
    stat({ label: 'Joined', value: ctx.isMentor ? joined : room.joined_count, hint: `${total - (ctx.isMentor ? joined : room.joined_count)} still to join` }),
    ctx.isMentor
      ? stat({ label: 'With marks', value: summary.with_marks ?? 0, hint: 'Have at least one mark' })
      : stat({ label: 'Mentors', value: room.mentor_count, hint: room.mentor_count ? 'Sharing the roster' : 'None added yet' }),
    stat({ label: 'Average', value: summary.average ?? null, decimals: 1, suffix: '%', hint: 'All marks so far' }),
    stat({ label: 'Backlogs', value: backlogs, hint: withBacklogs ? `Held by ${count(withBacklogs, 'student')}` : 'Nobody has one', tone: backlogs ? 'low' : undefined }),
  ]);

  const grid = el('div', { class: 'cr-overview__grid' }, [riskBlock(ctx, summary, students.length), weakBlock(ctx, summary, students.length)]);
  return el('div', { class: 'cr-overview__inner', 'data-stagger': '' }, [tiles, grid, attentionBlock(ctx, students)]);
}

function riskBlock(ctx, summary, population) {
  const risk = summary.risk || { high: 0, medium: 0, low: 0 };
  const noMarks = Math.max(0, population - (risk.high + risk.medium + risk.low));
  const rows = RISK_ROWS.map((r) => ({ ...r, n: risk[r.key] || 0 }));
  if (noMarks) rows.push({ key: 'none', label: 'No marks yet', rule: 'No marks uploaded for them yet.', n: noMarks });
  const totalN = rows.reduce((sum, r) => sum + r.n, 0) || 1;

  // One stacked strip: each part grows from the left, one after another.
  const strip = el('div', { class: 'cr-strip', role: 'img', 'aria-label': rows.map((r) => `${r.label}: ${r.n}`).join(', ') });
  const parts = rows.filter((r) => r.n).map((r) => el('span', {
    class: 'cr-strip__part', data: { risk: r.key, tone: (RISKS[r.key] || RISKS.none).tone }, vars: { '--share': String(r.n / totalN) },
  }));
  strip.append(...parts);
  if (motionOK && parts.length) {
    gsap.set(parts, { scaleX: 0 });
    onFirstView(strip, () => gsap.to(parts, { scaleX: 1, duration: 0.9, ease: EASE.out, stagger: 0.18 }));
  }

  const list = el('ul', { class: 'cr-risk' }, rows.map((r) => {
    const share = r.n / totalN;
    const row = el('button', { type: 'button', class: 'cr-risk__row', title: `Show ${r.label.toLowerCase()} students` }, [
      riskChip(r.key === 'none' ? null : r.key),
      bar(share, { tone: (RISKS[r.key] || RISKS.none).tone }),
      el('span', { class: 'cr-risk__n' }, [el('b', { text: String(r.n) }), el('span', { class: 'mono', text: formatPercent(share * 100) })]),
      el('span', { class: 'cr-risk__rule', text: r.rule }),
    ]);
    row.setAttribute('aria-label', `${r.label}: ${count(r.n, 'student')}, ${formatPercent(share * 100)}. Show them in the student list.`);
    row.addEventListener('click', () => ctx.navigate('roster', { risk: r.key }));
    return el('li', {}, row);
  }));

  return block({
    kicker: 'Risk',
    title: ctx.isMentor ? 'How your mentees are doing' : 'How the class is doing',
    text: 'Worked out from every mark uploaded so far. Select a row to see those students.',
    body: el('div', { class: 'cr-risk-wrap' }, [strip, list]),
  });
}

function weakBlock(ctx, summary, population) {
  const areas = (summary.weak_areas || []).filter((a) => a.students > 0);
  const note = el('p', { class: 'cr-note', text: 'Weak means an average under 50% across that area\'s subjects, or a subject in it that is not cleared yet.' });
  if (!areas.length) {
    return block({
      kicker: 'Weak areas', title: 'Where students struggle',
      body: el('div', {}, [emptyState({ icon: 'chart', title: 'No weak areas', text: 'Nobody is weak in any area right now, or no marks are uploaded yet.' }), note]),
    });
  }
  const max = Math.max(...areas.map((a) => a.students));
  const list = el('ol', { class: 'cr-rank' }, areas.map((a, i) => {
    const name = areaName(a.area, a.label);
    const row = el('button', { type: 'button', class: 'cr-rank__row' }, [
      el('span', { class: 'mono cr-rank__no', text: String(i + 1).padStart(2, '0') }),
      el('span', { class: 'cr-rank__label', text: name }),
      bar(a.students / max, { tone: i === 0 ? 'low' : i < 3 ? 'average' : 'neutral', delay: i * 0.04 }),
      el('span', { class: 'cr-rank__n' }, [el('b', { text: String(a.students) }), el('span', { class: 'mono', text: ` of ${population}` })]),
    ]);
    row.setAttribute('aria-label', `${name}: ${count(a.students, 'student')} weak. Show them in the student list.`);
    row.addEventListener('click', () => ctx.navigate('roster', { area: a.area }));
    return el('li', {}, row);
  }));
  return block({
    kicker: 'Weak areas',
    title: 'Where students struggle',
    text: 'How many students are weak in each area. Select one to see who.',
    body: el('div', { class: 'cr-rank-wrap' }, [list, note]),
  });
}

function attentionBlock(ctx, students) {
  const list = students.filter((s) => s.risk === 'high' || s.risk === 'medium').sort(byNeed);
  const top = list.slice(0, 6);
  let body;
  if (!top.length) {
    body = emptyState({ icon: 'check', title: 'Nobody needs urgent attention', text: 'No student is at high or medium risk right now.' });
  } else {
    body = el('ul', { class: 'cr-attn' }, top.map((s) => {
      const reasons = [];
      if (s.backlogs) reasons.push(count(s.backlogs, 'backlog'));
      if (s.average !== null && s.average !== undefined) reasons.push(`${formatPercent(s.average)} average`);
      if (s.weak_areas && s.weak_areas.length) {
        const shown = s.weak_areas.slice(0, 2).map((a) => areaName(a)).join(', ');
        reasons.push(`weak in ${shown}${s.weak_areas.length > 2 ? ` and ${s.weak_areas.length - 2} more` : ''}`);
      }
      const item = el('button', { type: 'button', class: 'cr-attn__item' }, [
        avatar(s.name, { size: 40 }),
        el('span', { class: 'cr-attn__who' }, [
          el('span', { class: 'cr-attn__name', text: s.name }),
          el('span', { class: 'mono cr-attn__usn', text: s.usn }),
        ]),
        el('span', { class: 'cr-attn__why', text: reasons.join(' · ') || 'No details yet' }),
        riskChip(s.risk),
        icon('chevron', { className: 'cr-attn__chev' }),
      ]);
      item.addEventListener('click', () => ctx.openStudent(s.id));
      return el('li', {}, item);
    }));
  }
  const more = list.length > top.length
    ? [btn(`See all ${list.length}`, { icon: 'arrow', onClick: () => ctx.navigate('roster', { risk: 'high' }) })]
    : [];
  return block({
    kicker: 'Attention',
    title: ctx.isMentor ? 'Mentees who need you first' : 'Students who need attention first',
    text: 'Highest risk first, then the most backlogs, then the lowest average.',
    actions: more,
    body,
  });
}

// ---------- Edit or delete the class ----------

function editClassDialog(ctx) {
  const room = ctx.classroom;
  const form = el('form', { class: 'cr-form', novalidate: '' });
  const alert = formAlert();
  const name = input({ name: 'name', value: room.name, maxlength: 120, required: '', autocomplete: 'off' });
  const section = input({ name: 'section', value: room.section || '', maxlength: 10, autocomplete: 'off' });
  const sem = selectControl({
    label: 'Current semester', name: 'semester', value: room.semester,
    options: Array.from({ length: 8 }, (_, i) => ({ value: i + 1, label: `Semester ${i + 1}` })),
  });
  sem.select.setAttribute('aria-describedby', 'sem-hint');
  form.append(
    alert.node,
    field('Class name', name),
    field('Section', section, { optional: true }),
    sem.node,
    el('p', { class: 'fld__hint', id: 'sem-hint', text: 'The forecast looks at this semester\'s subjects. Move it on when the new semester starts.' }),
    el('button', { type: 'submit', hidden: '' }),
  );
  const del = btn('Delete classroom', { icon: 'trash', onClick: () => { dialog.close(); deleteClassDialog(ctx); } });
  del.classList.add('cr-danger-link');

  const save = async (close) => {
    alert.clear();
    const json = { name: name.value.trim(), section: section.value.trim(), semester: Number(sem.select.value) };
    if (!json.name) {
      setFieldErrors(form, { name: 'Enter a class name.' });
      return;
    }
    try {
      const data = await call(`/api/classrooms/${room.id}`, { method: 'PATCH', json });
      Object.assign(room, data.classroom);
      close();
      toast('Class details saved.', { kind: 'ok' });
      await ctx.refreshClassroom().catch(() => null);
      ctx.navigate('overview');
    } catch (error) {
      if (error.status === 400 && error.fields) {
        const { unmatched } = setFieldErrors(form, error.fields);
        if (Object.keys(unmatched).length) alert.show(Object.values(unmatched).join(' '));
      } else alert.show(describeError(error));
    }
  };
  const dialog = modal({
    title: 'Edit class details',
    kicker: room.name,
    content: [form, el('div', { class: 'cr-danger-zone' }, [el('p', { text: 'Deleting the classroom removes its students, marks, journeys, assignments and student logins.' }), del])],
    actions: [{ label: 'Cancel', value: false }, { label: 'Save', kind: 'primary', onClick: save }],
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save(dialog.close);
  });
}

function deleteClassDialog(ctx) {
  const room = ctx.classroom;
  const typed = input({ name: 'confirm', autocomplete: 'off', placeholder: room.name });
  const alert = formAlert();
  const form = el('form', { class: 'cr-form', novalidate: '' }, [
    el('p', { class: 'dlg__text', text: `This removes ${room.name} with its ${count(room.student_count, 'student')}, their marks, journeys, assignments and student logins. Mentor accounts stay. This cannot be undone.` }),
    alert.node,
    field(`Type the class name, ${room.name}, to confirm`, typed),
  ]);
  const run = async (close) => {
    alert.clear();
    if (typed.value.trim() !== room.name) {
      setFieldErrors(form, { confirm: 'The name does not match. Type it exactly as shown.' });
      return;
    }
    try {
      await call(`/api/classrooms/${room.id}`, { method: 'DELETE' });
      close();
      try {
        localStorage.removeItem('studypath:classroom');
      } catch {
        // ignore
      }
      toast('Classroom deleted.', { kind: 'ok' });
      setTimeout(() => window.location.reload(), 700);
    } catch (error) {
      alert.show(describeError(error));
    }
  };
  typed.name = 'confirm';
  modal({
    title: 'Delete this classroom?',
    kicker: 'Cannot be undone',
    size: 'sm',
    content: form,
    actions: [{ label: 'Keep it', value: false }, { label: 'Delete classroom', kind: 'danger', onClick: run }],
  });
  form.addEventListener('submit', (event) => event.preventDefault());
}

