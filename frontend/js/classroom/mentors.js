// Mentors (class teacher): who mentors whom, add and remove mentors, split the roster evenly with
// a preview first, and give unassigned students a mentor by hand.
//
// Endpoints: GET/POST /api/classrooms/:id/mentors, DELETE /api/classrooms/:id/mentors/:uid,
// POST /api/classrooms/:id/mentors/auto-assign, PATCH /api/students/:sid (through assign.js).

import { el, gsap } from '../core/env.js';
import { call } from '../core/session.js';
import {
  avatar, when, skeleton, emptyState, modal, confirmDialog, toast, field, input, formAlert, setFieldErrors,
  describeError, segmented, ROLE_LABEL,
} from '../app/ui.js';
import { motionOK, EASE } from '../app/motion.js';
import { icon, btn, bar, sectionHead, block, copyText, announce, count } from './util.js';
import { assignMentorDialog } from './assign.js';

export function mountMentors(host, ctx) {
  const room = ctx.classroom;
  const off = [];
  let mentors = [];

  if (!ctx.isClassTeacher) {
    host.append(emptyState({ icon: 'lock', title: 'Only the class teacher manages mentors', text: 'You can see your own mentees under Students.' }));
    return null;
  }

  const head = sectionHead({
    kicker: `${room.name} · Mentors`,
    title: 'Mentors',
    text: 'Each mentor sees and works with only their own mentees. About 20 students each works well.',
    actions: [
      btn('Auto-assign', { icon: 'users', onClick: () => autoAssignDialog() }),
      btn('Add mentor', { icon: 'userPlus', kind: 'primary', onClick: () => addMentorDialog() }),
    ],
  });
  const listBox = el('div', { class: 'cr-mentors' });
  const unassignedBox = el('div', { class: 'cr-unassigned' });
  host.append(
    head,
    block({ kicker: 'Mentors', title: 'Who mentors whom', body: listBox, id: 'mentors-title' }),
    block({ kicker: 'Unassigned', title: 'Students without a mentor', text: 'Pick students and give them a mentor. To move students between mentors, filter the student list by mentor and use Assign mentor.', body: unassignedBox, id: 'unassigned-title' }),
  );

  function loadMentors() {
    return when(() => call(`/api/classrooms/${room.id}/mentors`), {
      into: listBox,
      loading: () => skeleton({ kind: 'cards', count: 3, label: 'Loading mentors' }),
      isEmpty: (data) => !data.mentors.length,
      empty: () => emptyState({
        icon: 'key', title: 'No mentors yet',
        text: 'Add a mentor by username. A new username gets a mentor account with a one-time password.',
        action: { label: 'Add mentor', onClick: () => addMentorDialog() },
      }),
      render: (data) => {
        mentors = data.mentors;
        return mentorCards(data.mentors);
      },
    }).then((data) => {
      if (data) mentors = data.mentors;
    });
  }

  function mentorCards(list) {
    const most = Math.max(20, ...list.map((m) => m.student_count));
    return el('ul', { class: 'cr-mentor-grid', 'data-stagger': '' }, list.map((m) => {
      const see = btn('See mentees', { icon: 'arrow', onClick: () => ctx.navigate('roster', { mentor: m.id }) });
      const remove = btn('Remove', { icon: 'trash', onClick: () => removeMentor(m) });
      remove.classList.add('cr-danger-link');
      return el('li', { class: 'cr-mentor' }, [
        el('div', { class: 'cr-mentor__who' }, [
          avatar(m.name, { size: 44 }),
          el('div', {}, [el('p', { class: 'cr-mentor__name', text: m.name }), el('p', { class: 'mono cr-mentor__user', text: m.username })]),
        ]),
        el('p', { class: 'cr-mentor__count' }, [el('b', { class: 'display', text: String(m.student_count) }), el('span', { text: m.student_count === 1 ? 'mentee' : 'mentees' })]),
        bar(m.student_count / most, { tone: 'good' }),
        el('div', { class: 'cr-mentor__actions' }, [see, remove]),
      ]);
    }));
  }

  async function renderUnassigned() {
    let students;
    try {
      students = await ctx.students();
    } catch (error) {
      unassignedBox.replaceChildren(emptyState({ icon: 'alert', title: 'The student list did not load', text: describeError(error), action: { label: 'Try again', onClick: () => ctx.refreshStudents().catch(() => null) } }));
      return;
    }
    const free = students.filter((s) => !s.mentor);
    if (!free.length) {
      unassignedBox.replaceChildren(emptyState({ icon: 'check', title: students.length ? 'Every student has a mentor' : 'No students yet', text: students.length ? `All ${students.length} students are shared between the mentors.` : 'Import the roster under Students first.' }));
      return;
    }
    const chosen = new Set();
    const assign = btn('Assign a mentor', { icon: 'key', kind: 'primary', attrs: { disabled: '' } });
    const all = el('input', { type: 'checkbox', class: 'cr-check', id: 'unassigned-all' });
    const status = el('span', { class: 'mono cr-unassigned__count', 'aria-live': 'polite', text: `${count(free.length, 'student')} without a mentor` });
    const boxes = [];
    const list = el('ul', { class: 'cr-pick' }, free.map((s) => {
      const box = el('input', { type: 'checkbox', class: 'cr-check', id: `un-${s.id}` });
      boxes.push(box);
      box.addEventListener('change', () => {
        if (box.checked) chosen.add(s.id);
        else chosen.delete(s.id);
        paint();
      });
      return el('li', {}, el('label', { class: 'cr-pick__item', for: box.id }, [box, el('span', { class: 'mono', text: s.usn }), el('span', { text: s.name })]));
    }));
    function paint() {
      assign.disabled = !chosen.size;
      all.checked = chosen.size === free.length;
      all.indeterminate = chosen.size > 0 && chosen.size < free.length;
      status.textContent = chosen.size ? `${chosen.size} of ${free.length} selected` : `${count(free.length, 'student')} without a mentor`;
    }
    all.addEventListener('change', () => {
      boxes.forEach((box, i) => {
        box.checked = all.checked;
        if (all.checked) chosen.add(free[i].id);
        else chosen.delete(free[i].id);
      });
      paint();
    });
    assign.addEventListener('click', () => assignMentorDialog(ctx, [...chosen]));
    unassignedBox.replaceChildren(el('div', { class: 'cr-unassigned__inner' }, [
      el('div', { class: 'cr-unassigned__bar' }, [el('label', { class: 'cr-pick__all', for: all.id }, [all, 'Select all']), status, assign]),
      list,
    ]));
  }

  async function removeMentor(m) {
    const ok = await confirmDialog({
      title: `Remove ${m.name} as a mentor?`,
      text: `${m.student_count ? `Their ${count(m.student_count, 'mentee')} will have no mentor until you assign one.` : 'They have no mentees.'} Their account stays, so they can be added again later.`,
      confirmLabel: 'Remove mentor',
      danger: true,
    });
    if (!ok) return;
    try {
      await call(`/api/classrooms/${room.id}/mentors/${m.id}`, { method: 'DELETE' });
      toast(`${m.name} is no longer a mentor of ${room.name}.`, { kind: 'ok' });
      refreshAll();
    } catch (error) {
      toast(`${m.name} was not removed. ${describeError(error)}`, { kind: 'error' });
    }
  }

  // Staff usernames (contract): 3 to 40 of a-z 0-9 . _ -, starting with a letter, and not shaped like a USN.
  const USERNAME = /^[a-z][a-z0-9._-]{2,39}$/;
  const USN_LIKE = /^[0-9][a-z]{2}[0-9]{2}[a-z]{2,4}[0-9]{3}$/i;

  function addMentorDialog() {
    const form = el('form', { class: 'cr-form', novalidate: '' });
    const alert = formAlert();
    const username = input({ name: 'username', maxlength: 40, autocomplete: 'off', autocapitalize: 'none', placeholder: 'meera.nair' });
    const name = input({ name: 'name', maxlength: 120, autocomplete: 'off', placeholder: 'Prof. Meera Nair' });
    form.append(
      alert.node,
      field('Username', username, { hint: 'Lowercase letters, digits, dots, underscores or hyphens, 3 to 40 characters, starting with a letter, and not a USN. A new username creates a mentor account.' }),
      field('Name', name, { optional: true, hint: 'Shown to students. Used only for a new account.' }),
      el('button', { type: 'submit', hidden: '' }),
    );

    async function send(json, close) {
      const data = await call(`/api/classrooms/${room.id}/mentors`, { method: 'POST', json });
      close();
      refreshAll();
      if (data.temporary_password) passwordDialog(data.mentor, data.temporary_password);
      else if (data.created) toast(`${data.mentor.name} was added with the password you chose.`, { kind: 'ok' });
      else toast(`${data.mentor.name} is now a mentor of ${room.name}. Their own password stays as it is.`, { kind: 'ok' });
    }

    const save = async (close) => {
      alert.clear();
      const json = { username: username.value.trim() };
      if (name.value.trim()) json.name = name.value.trim();
      if (!json.username) {
        setFieldErrors(form, { username: 'Enter a username.' });
        return;
      }
      if (!USERNAME.test(json.username) || USN_LIKE.test(json.username)) {
        setFieldErrors(form, { username: 'Use 3 to 40 lowercase letters, digits, dots, underscores or hyphens, starting with a letter. A USN cannot be a staff username.' });
        return;
      }
      try {
        await send(json, close);
      } catch (error) {
        if (error.code === 'username_exists') {
          // An existing teacher or mentor: ask before linking them, never create a second account.
          const body = error.details || {};
          const info = body.details && typeof body.details === 'object' ? body.details : body;
          const who = info.name ? `${info.name}${info.role ? ` (${ROLE_LABEL[info.role] || info.role})` : ''}` : json.username;
          const ok = await confirmDialog({
            title: 'Add an existing account?',
            text: `An account with this username already exists: ${who}. Add that person as a mentor of this class? Their own password stays as it is.`,
            confirmLabel: 'Add as mentor',
          });
          if (!ok) {
            username.focus();
            username.select();
            return; // the form stays open for another username
          }
          try {
            await send({ ...json, link: true }, close);
          } catch (linkError) {
            alert.show(describeError(linkError));
          }
        } else if (error.code === 'role_conflict') {
          setFieldErrors(form, { username: 'This username belongs to a student or admin account, which cannot be a mentor. Choose another.' });
        } else if (error.status === 400 && error.fields) {
          const { unmatched } = setFieldErrors(form, error.fields);
          if (Object.keys(unmatched).length) alert.show(Object.values(unmatched).join(' '));
        } else alert.show(describeError(error));
      }
    };
    const dlg = modal({ title: 'Add a mentor', kicker: room.name, size: 'sm', content: form, actions: [{ label: 'Cancel' }, { label: 'Add mentor', kind: 'primary', onClick: save }] });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      save(dlg.close);
    });
  }

  function passwordDialog(mentor, password) {
    const value = el('p', { class: 'cr-secret__value', text: password });
    const copy = btn('Copy password', {
      icon: 'copy',
      onClick: async () => {
        const ok = await copyText(password);
        copy.querySelector('[data-label]').textContent = ok ? 'Copied' : 'Copy failed: select it by hand';
        announce(ok ? 'Password copied.' : 'Could not copy. Select the password and copy it yourself.');
      },
    });
    modal({
      title: 'Mentor account created',
      kicker: 'Shown once',
      size: 'sm',
      content: [
        el('p', { class: 'dlg__text', text: `${mentor.name} can sign in at /login with this username and password.` }),
        el('dl', { class: 'cr-secret' }, [
          el('div', {}, [el('dt', { class: 'mono', text: 'Username' }), el('dd', { class: 'cr-secret__user', text: mentor.username })]),
          el('div', {}, [el('dt', { class: 'mono', text: 'One-time password' }), el('dd', {}, value)]),
        ]),
        copy,
        el('div', { class: 'cr-callout cr-callout--warn' }, [icon('alert'), el('p', { text: 'This password is shown only now. Pass it on in person or by private message, and ask them to change it after signing in. If it is lost, ask your admin for a new one.' })]),
      ],
      actions: [{ label: 'I have passed it on', kind: 'primary' }],
    });
  }

  async function autoAssignDialog() {
    let students;
    try {
      [students] = await Promise.all([ctx.students(), mentors.length ? null : loadMentors()]);
    } catch (error) {
      toast(`The student list did not load. ${describeError(error)}`, { kind: 'error' });
      return;
    }
    if (!mentors.length) {
      toast('Add at least one mentor first.', { kind: 'error' });
      return;
    }
    let onlyUnassigned = students.some((s) => !s.mentor);
    const size = input({ type: 'number', name: 'group_size', value: '20', min: '1', max: '500', inputmode: 'numeric' });
    const mode = segmented({
      label: 'Which students',
      name: 'auto-mode',
      value: onlyUnassigned ? 'free' : 'all',
      options: [{ value: 'free', label: 'Only those without a mentor' }, { value: 'all', label: 'Split everyone again' }],
      onChange: (value) => {
        onlyUnassigned = value === 'free';
        paint();
      },
    });
    const preview = el('div', { class: 'cr-preview', 'aria-live': 'polite' });
    const alert = formAlert();

    function plan() {
      const group = Math.max(1, Math.min(500, Number(size.value) || 20));
      const pool = students.filter((s) => (onlyUnassigned ? !s.mentor : true)).sort((a, b) => a.usn.localeCompare(b.usn));
      const current = new Map(mentors.map((m) => [m.id, onlyUnassigned ? m.student_count : 0]));
      const receive = new Map(mentors.map((m) => [m.id, 0]));
      for (let i = 0; i < pool.length; i += 1) {
        const open = mentors.filter((m) => current.get(m.id) + receive.get(m.id) < group);
        if (!open.length) break;
        const chosen = open.reduce((best, m) => (current.get(m.id) + receive.get(m.id) < current.get(best.id) + receive.get(best.id) ? m : best));
        receive.set(chosen.id, receive.get(chosen.id) + 1);
      }
      let at = 0;
      const rows = mentors.map((m) => {
        const take = receive.get(m.id);
        const block = pool.slice(at, at + take);
        at += take;
        return { m, before: m.student_count, after: current.get(m.id) + take, first: block[0], last: block[block.length - 1] };
      });
      return { group, pool, rows, left: pool.length - at };
    }

    function paint() {
      const p = plan();
      if (!p.pool.length) {
        preview.replaceChildren(el('p', { class: 'cr-note', text: 'Every student already has a mentor. Choose Split everyone again to share the whole class out afresh.' }));
        return;
      }
      preview.replaceChildren(...[
        el('p', { class: 'cr-preview__lead', text: `${count(p.pool.length, 'student')} in USN order, shared as evenly as possible, at most ${p.group} each:` }),
        el('table', { class: 'cr-cols cr-preview__table' }, [
          el('caption', { class: 'sr-only', text: 'Mentees per mentor before and after' }),
          el('thead', {}, el('tr', {}, ['Mentor', 'Now', 'After', 'USNs given'].map((h) => el('th', { scope: 'col', text: h })))),
          el('tbody', {}, p.rows.map((r) => el('tr', {}, [
            el('td', { text: r.m.name }),
            el('td', { class: 'is-end', text: String(r.before) }),
            el('td', { class: 'is-end cr-preview__after', text: String(r.after) }),
            el('td', { class: 'is-mono', text: r.first ? (r.first === r.last ? r.first.usn : `${r.first.usn} to ${r.last.usn}`) : 'None' }),
          ]))),
        ]),
        p.left ? el('p', { class: 'cr-note cr-note--warn', text: `${count(p.left, 'student')} stay without a mentor: every mentor is full at ${p.group}. Raise the group size or add a mentor.` }) : null,
        !onlyUnassigned ? el('p', { class: 'cr-note cr-note--warn', text: 'Every student\'s current mentor is replaced.' }) : null,
      ].filter(Boolean));
      if (motionOK) gsap.fromTo(preview.querySelectorAll('tbody tr'), { opacity: 0, x: -8 }, { opacity: 1, x: 0, duration: 0.5, ease: EASE.out, stagger: 0.04, clearProps: 'transform,opacity' });
    }
    size.addEventListener('input', paint);

    const run = async (close) => {
      alert.clear();
      const p = plan();
      if (!p.pool.length) {
        alert.show('There is nobody to assign. Choose Split everyone again, or close this.');
        return;
      }
      try {
        const data = await call(`/api/classrooms/${room.id}/mentors/auto-assign`, { method: 'POST', json: { group_size: p.group, only_unassigned: onlyUnassigned } });
        close();
        const text = `${count(data.assigned, 'student')} assigned${data.unassigned ? `, ${data.unassigned} still without a mentor` : ''}. ${data.groups.map((g) => `${g.mentor}: ${g.students}`).join(', ')}.`;
        toast(text, { kind: 'ok', duration: 7000 });
        announce(text);
        refreshAll();
      } catch (error) {
        alert.show(error.code === 'no_mentors' ? 'Add at least one mentor first.' : describeError(error));
      }
    };

    modal({
      title: 'Share students between mentors',
      kicker: 'Auto-assign',
      content: [
        el('p', { class: 'dlg__text', text: 'Students are taken in USN order and handed out evenly, always to the mentor with the fewest. Each mentor gets one unbroken run of USNs.' }),
        alert.node,
        el('div', { class: 'cr-auto' }, [
          el('div', { class: 'cr-auto__mode' }, [el('p', { class: 'mono fld__label', text: 'Which students' }), mode.node]),
          field('Most students per mentor', size),
        ]),
        preview,
      ],
      actions: [{ label: 'Cancel' }, { label: 'Assign students', kind: 'primary', onClick: run }],
    });
    paint();
  }

  async function refreshAll() {
    // A successful refresh emits 'students:changed', which reloads both lists below.
    const ok = await ctx.refreshStudents().then(() => true, () => false);
    if (!ok) loadMentors();
    ctx.refreshClassroom().catch(() => null);
  }

  loadMentors();
  renderUnassigned();
  off.push(ctx.on('students:changed', () => {
    renderUnassigned();
    loadMentors();
  }));

  return {
    refresh: refreshAll,
    destroy() {
      off.forEach((fn) => fn());
    },
  };
}
