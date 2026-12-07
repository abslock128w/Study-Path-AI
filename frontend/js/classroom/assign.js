// "Assign a mentor" for a set of students (roster bulk action and the Mentors section).
// PATCH /api/students/:sid {mentor_id} for each one (the contract has no bulk endpoint), three at a time.

import { el } from '../core/env.js';
import { call } from '../core/session.js';
import { modal, toast, formAlert, describeError } from '../app/ui.js';
import { selectControl, runQueue, count, announce } from './util.js';

export async function assignMentorDialog(ctx, ids, { onDone } = {}) {
  let mentors = [];
  try {
    mentors = (await call(`/api/classrooms/${ctx.classroom.id}/mentors`)).mentors || [];
  } catch (error) {
    toast(`The mentor list did not load. ${describeError(error)}`, { kind: 'error' });
    return;
  }
  const alert = formAlert();
  const sel = selectControl({
    label: 'Mentor',
    value: mentors[0] ? String(mentors[0].id) : '',
    options: [...mentors.map((m) => ({ value: String(m.id), label: `${m.name} (${count(m.student_count, 'mentee')} now)` })), { value: '', label: 'No mentor' }],
  });
  const progress = el('p', { class: 'cr-note', 'aria-live': 'polite' });
  const warn = ids.length > 50
    ? el('p', { class: 'cr-note cr-note--warn', text: 'Changes are limited to 60 a minute. For the whole class, Auto-assign in Mentors is quicker.' })
    : null;
  const content = [
    el('p', { class: 'dlg__text', text: `Give ${count(ids.length, 'selected student')} a mentor. A mentor sees and works with only their own mentees.` }),
    mentors.length ? null : el('p', { class: 'cr-note cr-note--warn', text: 'This class has no mentors yet. Add one in Mentors first.' }),
    alert.node,
    sel.node,
    warn,
    progress,
  ];

  const apply = async (close) => {
    alert.clear();
    const mentorId = sel.select.value ? Number(sel.select.value) : null;
    const { results, stopped } = await runQueue(ids, (id) => call(`/api/students/${id}`, { method: 'PATCH', json: { mentor_id: mentorId } }), {
      onProgress: (done, total) => {
        progress.textContent = `Saving ${done} of ${total}`;
      },
    });
    const ok = results.filter((r) => r.ok).length;
    const failed = results.length - ok;
    await ctx.refreshStudents().catch(() => null);
    ctx.refreshClassroom().catch(() => null);
    const name = mentorId ? (mentors.find((m) => m.id === mentorId) || {}).name : null;
    if (!failed && !stopped) {
      close();
      const text = name ? `${count(ok, 'student')} now mentored by ${name}.` : `${count(ok, 'student')} now have no mentor.`;
      toast(text, { kind: 'ok' });
      announce(text);
      if (onDone) onDone();
      return;
    }
    const firstError = (results.find((r) => !r.ok) || {}).error;
    const left = ids.length - results.length;
    alert.show(`${ok} saved, ${failed} not saved${left ? `, ${left} not tried` : ''}. ${stopped && stopped.status === 429 ? 'The change limit was reached: wait a minute, then assign the rest.' : describeError(firstError)}`);
    progress.textContent = '';
  };

  modal({
    title: 'Assign a mentor',
    kicker: count(ids.length, 'student'),
    size: 'sm',
    content,
    actions: [{ label: 'Cancel' }, { label: 'Assign', kind: 'primary', onClick: apply }],
  });
}
