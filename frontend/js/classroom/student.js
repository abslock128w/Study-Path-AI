// Student detail drawer, opened from every section through ctx.openStudent(id).
// It shows the same picture the student sees: headline, overall average / backlogs / risk, areas
// with levels, the forecast for this semester with the reason, backlogs, semester marks, plus the
// staff-only facts (mentor, joined) and their journeys with progress.
//
// Endpoints: GET /api/students/:sid, GET /api/students/:sid/journeys,
// PATCH /api/students/:sid, POST /api/students/:sid/reset-access, DELETE /api/students/:sid,
// GET /api/classrooms/:id/mentors (for the edit form).

import { el } from '../core/env.js';
import { call } from '../core/session.js';
import {
  drawer, modal, confirmDialog, toast, when, skeleton, errorState, emptyState, riskChip, levelChip, tag, tabs,
  progressBar, field, input, formAlert, setFieldErrors, describeError, formatPercent, formatTrend, formatDate, daysFromToday,
} from '../app/ui.js';
import { icon, btn, bar, areaName, count, selectControl, learnAreaLabels, copyText, announce } from './util.js';

const RESULT_TEXT = { pass: 'Pass', fail: 'Fail', pending: 'SEE pending' };
const RESULT_MARK = { pass: '✓', fail: '✕', pending: '○' };

export async function openStudentDrawer(ctx, studentId) {
  let summary = null;
  try {
    summary = (await ctx.students()).find((s) => s.id === studentId) || null;
  } catch {
    summary = null;
  }
  const body = el('div', { class: 'cr-sd' });
  const dlg = drawer({
    title: summary ? summary.name : 'Student',
    kicker: summary ? summary.usn : 'Student detail',
    content: body,
  });
  const titleNode = dlg.node.querySelector('.dlg__title');
  const kickerNode = dlg.node.querySelector('.dlg__kicker');

  const offChanged = ctx.on('students:changed', (list) => {
    const fresh = list.find((s) => s.id === studentId);
    if (fresh) summary = fresh;
  });
  dlg.closed.then(offChanged);

  async function load() {
    await when(async () => {
      const [profile, journeys] = await Promise.all([
        call(`/api/students/${studentId}`),
        call(`/api/students/${studentId}/journeys`).then((d) => d.journeys || []).catch((error) => ({ error })),
      ]);
      return { profile, journeys };
    }, {
      into: body,
      loading: () => skeleton({ kind: 'text', lines: 8, label: 'Loading the student' }),
      render: ({ profile, journeys }) => {
        learnAreaLabels(profile.areas);
        titleNode.textContent = profile.student.name;
        if (kickerNode) kickerNode.textContent = profile.student.usn;
        return detail(profile, journeys);
      },
      error: (error, retry) => {
        if (error.status === 404) {
          ctx.refreshStudents().catch(() => null); // the list is out of date
          return emptyState({
            icon: 'users', title: 'This student is not on your list',
            text: 'They may have been removed from the class, or moved to another mentor. Close this panel and reload the list.',
          });
        }
        return errorState(error, retry);
      },
    });
  }

  function detail(profile, journeys) {
    const s = profile.student;
    const overall = profile.overall || {};
    const joined = summary ? summary.joined : null;
    const pendingInvite = Boolean(summary && summary.needs_invite);
    const parts = [];

    parts.push(el('p', { class: 'cr-sd__headline', text: profile.headline || 'No marks yet.' }));

    parts.push(el('div', { class: 'cr-sd__overall' }, [
      mini('Average', formatPercent(overall.average, { decimals: 1 })),
      mini('Backlogs', overall.backlogs === undefined ? '–' : String(overall.backlogs), overall.pending ? `${overall.pending} more with SEE pending` : null),
      mini('Subjects', overall.subjects === undefined ? '–' : String(overall.subjects)),
      el('div', { class: 'cr-sd__mini' }, [el('span', { class: 'mono cr-sd__mini-label', text: 'Risk' }), riskChip(overall.risk || null)]),
    ]));

    parts.push(el('dl', { class: 'cr-sd__meta' }, [
      el('div', {}, [el('dt', { class: 'mono', text: 'Mentor' }), el('dd', { text: s.mentor && s.mentor.name ? s.mentor.name : 'No mentor yet' })]),
      el('div', {}, [el('dt', { class: 'mono', text: 'Account' }), el('dd', {}, [
        accountText(summary),
        pendingInvite ? el('span', { class: 'cr-sd__tag' }, tag('Personal code pending', { tone: 'average' })) : null,
      ])]),
      el('div', {}, [el('dt', { class: 'mono', text: 'Class' }), el('dd', { text: `${s.classroom.name}, semester ${s.classroom.semester}` })]),
    ]));

    parts.push(actions(s, joined));
    parts.push(journeySection(journeys, s));
    parts.push(areasSection(profile.areas || []));
    parts.push(forecastSection(profile.forecast || [], s.classroom.semester));
    if ((profile.backlogs || []).length) parts.push(backlogSection(profile.backlogs));
    parts.push(marksSection(profile.semesters || []));
    return el('div', { class: 'cr-sd__inner', 'data-stagger': '' }, parts);
  }

  function actions(s, joined) {
    const row = el('div', { class: 'cr-sd__actions' });
    row.append(btn('Give a journey', {
      icon: 'path', kind: 'primary',
      onClick: async () => {
        await dlg.close();
        ctx.navigate('journeys', { assignTo: [studentId] });
      },
    }));
    row.append(btn('Set an assignment', {
      icon: 'clipboard',
      onClick: async () => {
        await dlg.close();
        ctx.navigate('assignments', { assignTo: [studentId] });
      },
    }));
    if (ctx.isClassTeacher) {
      row.append(btn('Edit', { icon: 'edit', onClick: () => editStudent(s) }));
      // A reset student who has not rejoined can be given a fresh personal code the same way.
      if (joined || (summary && summary.needs_invite)) {
        row.append(btn(joined ? 'Reset access' : 'New personal code', { icon: 'key', onClick: () => resetAccess(s, joined) }));
      }
      const remove = btn('Remove', { icon: 'trash', onClick: () => removeStudent(s) });
      remove.classList.add('cr-danger-link');
      row.append(remove);
    }
    return row;
  }

  async function editStudent(s) {
    const form = el('form', { class: 'cr-form', novalidate: '' });
    const alert = formAlert();
    const name = input({ name: 'name', value: s.name, maxlength: 120, autocomplete: 'off' });
    let mentors = [];
    try {
      mentors = (await call(`/api/classrooms/${ctx.classroom.id}/mentors`)).mentors || [];
    } catch (error) {
      console.warn('[student] mentors did not load:', error);
    }
    const current = s.mentor ? String(s.mentor.id) : '';
    const sel = selectControl({
      label: 'Mentor', name: 'mentor_id', value: current,
      options: [{ value: '', label: 'No mentor' }, ...mentors.map((m) => ({ value: String(m.id), label: `${m.name} (${m.student_count})` }))],
    });
    form.append(alert.node, field('Name on the roster', name, { hint: 'The student sees this name. Their USN cannot change.' }), sel.node, el('button', { type: 'submit', hidden: '' }));
    const save = async (close) => {
      alert.clear();
      const json = {};
      if (name.value.trim() !== s.name) json.name = name.value.trim();
      if (sel.select.value !== current) json.mentor_id = sel.select.value ? Number(sel.select.value) : null;
      if (!Object.keys(json).length) {
        close();
        return;
      }
      if ('name' in json && !json.name) {
        setFieldErrors(form, { name: 'Enter the student\'s name.' });
        return;
      }
      try {
        await call(`/api/students/${studentId}`, { method: 'PATCH', json });
        close();
        toast('Student saved.', { kind: 'ok' });
        await ctx.refreshStudents().catch(() => null);
        load();
      } catch (error) {
        if (error.status === 400 && error.fields) {
          const { unmatched } = setFieldErrors(form, error.fields);
          if (Object.keys(unmatched).length) alert.show(Object.values(unmatched).join(' '));
        } else alert.show(error.status === 403 ? 'Only the class teacher can edit students.' : describeError(error));
      }
    };
    const editor = modal({ title: 'Edit student', kicker: s.usn, size: 'sm', content: form, actions: [{ label: 'Cancel' }, { label: 'Save', kind: 'primary', onClick: save }] });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      save(editor.close);
    });
  }

  async function resetAccess(s, joined) {
    const ok = await confirmDialog({
      title: joined ? `Reset access for ${s.name}?` : `Make a new personal code for ${s.name}?`,
      text: joined
        ? 'Their login is deleted and you get a one-time personal code. With it, the class code and their USN they join again and choose a new password. Their marks and progress are kept.'
        : 'Their earlier personal code stops working and you get a new one. Their marks and progress are kept.',
      confirmLabel: joined ? 'Reset access' : 'Make a new code',
    });
    if (!ok) return;
    let data;
    try {
      data = await call(`/api/students/${studentId}/reset-access`, { method: 'POST' });
    } catch (error) {
      toast(`Access was not reset. ${error.status === 403 ? 'Only the class teacher can do this.' : describeError(error)}`, { kind: 'error' });
      return;
    }
    if (data && data.rejoin_code) await rejoinCodeDialog(s, data.rejoin_code).closed;
    else toast(`${s.name} can join again with the class code and their USN.`, { kind: 'ok' });
    await ctx.refreshStudents().catch(() => null);
    load();
  }

  async function removeStudent(s) {
    const ok = await confirmDialog({
      title: `Remove ${s.name} from the class?`,
      text: 'Their marks, journey progress, assignment status and login are deleted. This cannot be undone.',
      confirmLabel: 'Remove student',
      danger: true,
    });
    if (!ok) return;
    try {
      await call(`/api/students/${studentId}`, { method: 'DELETE' });
      await dlg.close();
      toast(`${s.name} was removed.`, { kind: 'ok' });
      await ctx.refreshStudents().catch(() => null);
      ctx.refreshClassroom().catch(() => null);
    } catch (error) {
      toast(`${s.name} was not removed. ${describeError(error)}`, { kind: 'error' });
    }
  }

  load();
  return dlg;
}

// ---------- Parts ----------

function mini(label, value, hint) {
  return el('div', { class: 'cr-sd__mini' }, [
    el('span', { class: 'mono cr-sd__mini-label', text: label }),
    el('span', { class: 'cr-sd__mini-value', text: value }),
    hint ? el('span', { class: 'cr-sd__mini-hint', text: hint }) : null,
  ]);
}

/** "Joined 3 days ago" from joined_at, or the plain state when the date is not known. */
function accountText(summary) {
  if (!summary) return 'Unknown';
  if (!summary.joined) return 'Not joined yet';
  if (!summary.joined_at) return 'Joined the class';
  const days = daysFromToday(summary.joined_at);
  if (days === null) return 'Joined the class';
  if (days >= 0) return 'Joined today';
  if (days === -1) return 'Joined yesterday';
  if (days > -60) return `Joined ${-days} days ago`;
  return `Joined on ${formatDate(summary.joined_at)}`;
}

/** The one-time personal code after a reset: shown once, with a copy button. */
function rejoinCodeDialog(s, code) {
  const copy = btn('Copy code', {
    icon: 'copy',
    onClick: async () => {
      const ok = await copyText(code);
      copy.querySelector('[data-label]').textContent = ok ? 'Copied' : 'Copy failed: select it by hand';
      announce(ok ? 'Personal code copied.' : 'Could not copy. Select the code and copy it yourself.');
    },
  });
  return modal({
    title: 'Personal code for joining again',
    kicker: `${s.name} · ${s.usn}`,
    size: 'sm',
    content: [
      el('div', { class: 'cr-secret' }, [
        el('p', { class: 'mono cr-secret__label', text: 'One-time personal code' }),
        el('p', { class: 'cr-secret__value cr-secret__value--code', text: code }),
      ]),
      copy,
      el('div', { class: 'cr-callout cr-callout--warn' }, [
        icon('alert'),
        el('p', { text: 'Give this code to the student in person. They need it, with the class code and their USN, to join again. It is shown only once.' }),
      ]),
    ],
    actions: [{ label: 'I have noted it', kind: 'primary' }],
  });
}

function part(title, kicker, children, extra) {
  return el('section', { class: 'cr-sd__part' }, [
    el('header', { class: 'cr-sd__part-head' }, [
      el('div', {}, [kicker ? el('p', { class: 'mono cr-sd__part-kicker', text: kicker }) : null, el('h3', { class: 'cr-sd__part-title', text: title })]),
      extra || null,
    ]),
    ...[].concat(children),
  ]);
}

function journeySection(journeys, s) {
  if (journeys && journeys.error) {
    return part('Journeys', 'Learning paths', errorState(journeys.error));
  }
  if (!journeys.length) {
    return part('Journeys', 'Learning paths', el('p', { class: 'cr-note', text: `${s.name} has no journey yet. A student weak in an area gets the built-in journey for it the next time they open their page.` }));
  }
  return part('Journeys', 'Learning paths', el('ul', { class: 'cr-sd__journeys' }, journeys.map((j) => el('li', { class: 'cr-sd__journey' }, [
    el('div', { class: 'cr-sd__journey-top' }, [
      el('span', { class: 'cr-sd__journey-title', text: j.title }),
      tag(j.source === 'auto' ? 'Built-in' : `From ${j.assigned_by || 'staff'}`, { tone: j.source === 'auto' ? 'neutral' : 'accent' }),
    ]),
    progressBar({ value: j.done || 0, max: j.total || 0, label: `${j.done || 0} of ${j.total || 0} steps done`, showValue: false, tone: j.total && j.done >= j.total ? 'excellent' : 'good' }),
  ]))));
}

function areasSection(areas) {
  if (!areas.length) return part('Areas', 'Strengths and gaps', el('p', { class: 'cr-note', text: 'No marks yet, so no areas to show.' }));
  return part('Areas', 'Weakest first', [
    el('ul', { class: 'cr-areas' }, areas.map((a) => el('li', { class: 'cr-areas__row' }, [
      el('div', { class: 'cr-areas__top' }, [
        el('span', { class: 'cr-areas__name', text: areaName(a.area, a.label) }),
        levelChip(a.level),
        el('span', { class: 'cr-areas__avg', text: formatPercent(a.average) }),
      ]),
      bar((a.average || 0) / 100, { tone: { weak: 'low', watch: 'average', steady: 'good', strong: 'excellent' }[a.level] || 'neutral' }),
      el('p', { class: 'cr-areas__msg', text: a.message || formatTrend(a.trend) }),
    ]))),
    el('p', { class: 'cr-note', text: 'Weak: under 50% or a subject not cleared. Watch: 50 to 59%, or falling 5 points or more a semester. Strong: 75% and over.' }),
  ]);
}

function forecastSection(forecast, semester) {
  if (!forecast.length) {
    return part(`Semester ${semester} forecast`, 'An estimate from past marks', el('p', { class: 'cr-note', text: 'No forecast: there are no past marks to estimate from, or every subject of this semester already has a mark.' }));
  }
  return part(`Semester ${semester} forecast`, 'An estimate from past marks', [
    el('ul', { class: 'cr-fc' }, forecast.map((f) => {
      const range = el('span', { class: 'cr-fc__range', 'aria-hidden': 'true' }, [
        el('span', { class: 'cr-fc__band', vars: { '--lo': `${f.low}%`, '--hi': `${f.high}%` } }),
        el('span', { class: 'cr-fc__mark', vars: { '--at': `${f.expected}%` } }),
        el('span', { class: 'cr-fc__pass', title: 'Pass line, 40%' }),
      ]);
      return el('li', { class: 'cr-fc__row' }, [
        el('div', { class: 'cr-fc__top' }, [
          el('span', { class: 'mono cr-fc__code', text: f.code }),
          el('span', { class: 'cr-fc__title', text: f.title }),
          f.elective ? tag('Elective') : null,
          riskChip(f.risk),
        ]),
        el('div', { class: 'cr-fc__nums' }, [
          el('span', { class: 'cr-fc__expected', text: `About ${f.expected}%` }),
          el('span', { class: 'mono cr-fc__band-text', text: `likely ${f.low} to ${f.high}%` }),
        ]),
        range,
        el('p', { class: 'cr-fc__why', text: f.because }),
      ]);
    })),
    el('p', { class: 'cr-note', text: 'Each estimate mixes the student\'s average in the subject\'s areas (recent semesters count double) with their overall average. It is a guide, not a result.' }),
  ]);
}

function backlogSection(backlogs) {
  return part('Backlogs', count(backlogs.length, 'subject') + ' not cleared', el('ul', { class: 'cr-sd__backlogs' }, backlogs.map((b) => el('li', {}, [
    el('span', { class: 'cr-fail-mark', 'aria-hidden': 'true', text: '✕' }),
    el('span', { class: 'mono', text: b.code }),
    el('span', { class: 'cr-sd__backlog-title', text: b.title }),
    el('span', { class: 'mono cr-sd__backlog-sem', text: `Sem ${b.semester}` }),
  ]))));
}

function marksSection(semesters) {
  if (!semesters.length) return part('Marks', 'By semester', el('p', { class: 'cr-note', text: 'No marks uploaded for this student yet.' }));
  const sorted = semesters.slice().sort((a, b) => b.semester - a.semester);
  const t = tabs({
    label: 'Marks by semester',
    items: sorted.map((s) => ({ id: `s${s.semester}`, label: `Sem ${s.semester}` })),
    onChange: (id, panel) => {
      const sem = sorted.find((s) => `s${s.semester}` === id);
      panel.replaceChildren(semesterTable(sem));
    },
  });
  return part('Marks', 'By semester', t.node);
}

function semesterTable(sem) {
  const rows = sem.subjects.map((sub) => {
    const fail = sub.result === 'fail';
    const pending = sub.result === 'pending';
    return el('tr', { class: fail ? 'is-fail' : pending ? 'is-pending' : '' }, [
      el('td', { class: 'is-mono', text: sub.code }),
      el('td', { text: sub.title }),
      el('td', { class: 'is-end', text: sub.cie === null || sub.cie === undefined ? '–' : String(sub.cie) }),
      el('td', { class: 'is-end', text: sub.see === null || sub.see === undefined ? '–' : String(sub.see) }),
      el('td', { class: 'is-end', text: `${formatPercent(sub.total)}${pending || sub.provisional ? ' so far' : ''}` }),
      el('td', {}, el('span', { class: `cr-result is-${RESULT_TEXT[sub.result] ? sub.result : 'pending'}` }, [
        el('span', { class: 'cr-result__mark', 'aria-hidden': 'true', text: RESULT_MARK[sub.result] || '○' }),
        RESULT_TEXT[sub.result] || sub.result || '–',
      ])),
    ]);
  });
  return el('div', { class: 'cr-sd__marks' }, [
    el('p', { class: 'cr-sd__marks-avg' }, [el('span', { class: 'mono', text: 'Semester average' }), el('b', { text: formatPercent(sem.average, { decimals: 1 }) })]),
    el('div', { class: 'tbl__scroll cr-scroll', tabindex: '0', role: 'region', 'aria-label': `Semester ${sem.semester} marks` }, el('table', { class: 'tbl__table' }, [
      el('caption', { class: 'sr-only', text: `Semester ${sem.semester} marks` }),
      el('thead', {}, el('tr', {}, ['Code', 'Subject', 'CIE', 'SEE', 'Total', 'Result'].map((h, i) => el('th', { scope: 'col', class: i >= 2 && i <= 4 ? 'is-end' : '', text: h })))),
      el('tbody', {}, rows),
    ])),
  ]);
}

