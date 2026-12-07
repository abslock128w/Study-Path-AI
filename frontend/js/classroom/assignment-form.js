// New assignment / edit assignment, in a drawer.
// Create: POST /api/classrooms/:id/assignments (multipart: title, description, subject_code, link,
//   due_date, audience class|mentees|students, student_ids, mentor_id, file), with upload progress.
// Edit: PATCH /api/assignments/:aid {title, description, link, due_date}. Who gets it and the file
//   are fixed once it is posted (the API has no way to change them).

import {
  el, icon, drawer, field, input, toast, formAlert, describeError, setFieldError, clearFieldErrors, dropZone, formatBytes,
  formatDate, motionOK,
} from '../app/ui.js';
import { gsap } from '../core/env.js';
import { api, LIMITS, FILE_TYPES, FILE_TYPES_TEXT, safeUrl, counter, studentsWord, jbIcon, URL_MESSAGE } from './journey-common.js';
import { studentPicker } from './journey-picker.js';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function audienceWords(a, { isClassTeacher } = {}) {
  const n = a.target_count;
  if (a.audience === 'class') return isClassTeacher === false ? `Whole class (${studentsWord(n)} of yours)` : `Whole class (${studentsWord(n)})`;
  if (a.audience === 'mentees') return `A mentor group (${studentsWord(n)}${isClassTeacher === false ? ' of yours' : ''})`;
  return `${n === 1 ? 'One chosen student' : `${n} chosen students`}${isClassTeacher === false ? ' of yours' : ''}`;
}

/**
 * openAssignmentForm({ ctx, assignment, preselect, onSaved(assignment), onOpen() })
 * Without `assignment` it creates one. Resolves with the saved assignment or undefined.
 */
export async function openAssignmentForm({ ctx, assignment = null, preselect = [], onSaved, onOpen } = {}) {
  const editing = Boolean(assignment);
  const isTeacher = ctx.isClassTeacher;
  const alert = formAlert();
  const form = el('form', { class: 'as-form', novalidate: '' });
  form.addEventListener('submit', (event) => event.preventDefault());

  // ----- text fields
  const title = input({ name: 'title', maxlength: String(LIMITS.title), autocomplete: 'off', required: '' });
  const desc = el('textarea', { name: 'description', maxlength: String(LIMITS.description), rows: '4' });
  const due = el('input', { type: 'date', name: 'due_date' });
  if (!editing) due.min = today();
  const link = el('input', { type: 'url', name: 'link', inputmode: 'url', maxlength: String(LIMITS.url), autocomplete: 'off', spellcheck: 'false', placeholder: 'https://' });
  if (editing) {
    title.value = assignment.title || '';
    desc.value = assignment.description || '';
    due.value = assignment.due_date || '';
    link.value = assignment.link || '';
  }
  const titleCount = counter(title, LIMITS.title);
  const descCount = counter(desc, LIMITS.description);

  const test = el('a', { class: 'jb-test btn btn--sm btn--ghost', target: '_blank', rel: 'noopener noreferrer' }, [jbIcon('external'), el('span', { text: 'Open link' }), el('span', { class: 'sr-only', text: ' (opens in a new tab)' })]);
  const syncTest = () => {
    const safe = safeUrl(link.value);
    if (safe) {
      test.href = safe;
      test.removeAttribute('aria-disabled');
      test.tabIndex = 0;
    } else {
      test.removeAttribute('href');
      test.setAttribute('aria-disabled', 'true');
      test.tabIndex = -1;
    }
  };
  link.addEventListener('input', () => {
    syncTest();
    if (!link.value.trim() || safeUrl(link.value)) setFieldError(link, '');
  });
  link.addEventListener('blur', () => {
    if (link.value.trim() && !safeUrl(link.value)) setFieldError(link, URL_MESSAGE);
  });
  syncTest();
  title.addEventListener('input', () => {
    if (title.value.trim()) setFieldError(title, '');
  });

  // ----- subject (optional, the classroom's current semester)
  const subject = el('select', { name: 'subject_code' }, el('option', { value: '', text: 'No subject' }));
  if (!editing) {
    api.subjects(ctx.classroom).then((data) => {
      for (const s of data.subjects || []) subject.append(el('option', { value: s.code, text: `${s.code} · ${s.title}` }));
    }).catch(() => {
      // Optional field: without the catalogue it simply stays "No subject".
    });
  }

  const titleField = field('Title', title);
  titleField.querySelector('.fld__label').append(titleCount.node);
  const descField = field('What to do', desc, { optional: true, hint: 'Say what to hand in and how.' });
  descField.querySelector('.fld__label').append(descCount.node);
  const linkField = field('Link', link, { optional: true, hint: 'An http:// or https:// page students open.' });
  linkField.querySelector('.fld__box').classList.add('jb-url-box');
  linkField.querySelector('.fld__box').append(test);
  const dueField = field('Due date', due, { optional: true, hint: editing ? 'Clear it to remove the due date.' : 'Students see how many days are left.' });

  const parts = [alert.node, titleField, descField, el('div', { class: 'as-form__row' }, [dueField, editing ? null : field('Subject', subject, { optional: true })]), linkField];

  // ----- file (create only)
  let zone = null;
  const fileError = el('p', { class: 'as-file__error', 'aria-live': 'polite' });
  const bar = el('div', { class: 'as-upload', hidden: '' }, [
    el('div', { class: 'meter__track as-upload__track', role: 'progressbar', 'aria-label': 'Upload', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, el('span', { class: 'meter__fill as-upload__fill' })),
    el('p', { class: 'as-upload__text mono', text: 'Uploading' }),
  ]);
  const removeFile = el('button', { type: 'button', class: 'jb-chip-btn', hidden: '' }, [icon('close'), el('span', { text: 'Remove file' })]);
  if (!editing) {
    zone = dropZone({
      accept: FILE_TYPES, maxBytes: LIMITS.fileBytes, name: 'file',
      title: 'Drop a file here, or click to choose',
      hint: `${FILE_TYPES_TEXT} · up to 4 MB`,
      onFile: () => {
        fileError.textContent = '';
        removeFile.hidden = false;
      },
    });
    removeFile.addEventListener('click', () => {
      zone.reset();
      removeFile.hidden = true;
      fileError.textContent = '';
      zone.input.focus();
    });
    parts.push(el('div', { class: 'as-file' }, [
      el('p', { class: 'fld__label mono', id: 'as-file-label' }, ['File', el('span', { class: 'fld__opt', text: ' (optional)' })]),
      zone.node,
      el('div', { class: 'as-file__foot' }, [removeFile, fileError]),
      bar,
    ]));
    zone.input.setAttribute('aria-describedby', 'as-file-label');
  } else {
    const facts = [
      ['Who gets it', audienceWords(assignment, { isClassTeacher: isTeacher })],
      ['Subject', assignment.subject ? `${assignment.subject.code} · ${assignment.subject.title}` : 'None'],
      ['File', assignment.file ? `${assignment.file.name} (${formatBytes(assignment.file.size)})` : 'None'],
      ['Posted', `${formatDate(assignment.created_at)} by ${assignment.created_by || 'staff'}`],
    ];
    parts.push(el('dl', { class: 'as-facts' }, facts.flatMap(([k, v]) => [el('dt', { class: 'mono', text: k }), el('dd', { text: v })])));
    parts.push(el('p', { class: 'jb-assign__note', text: 'Who gets it, the subject and the file stay as they were posted. To change them, delete this assignment and post a new one.' }));
  }

  // ----- target (create only)
  let target = null;
  let picker = null;
  let mentorSelect = null;
  const targetError = el('p', { class: 'fld__error as-target__error', 'aria-live': 'polite' });
  if (!editing) {
    let students = [];
    let mentors = [];
    try {
      students = await ctx.students();
    } catch {
      students = [];
    }
    if (isTeacher) {
      try {
        mentors = (await api.mentors(ctx.classroom.id)).mentors || [];
      } catch {
        mentors = [];
      }
    }
    const meAsMentor = mentors.find((m) => ctx.user && m.username && m.username.toLowerCase() === String(ctx.user.username || '').toLowerCase());
    const options = isTeacher
      ? [
        { value: 'class', label: 'Whole class', note: studentsWord(students.length) },
        mentors.length ? { value: 'mentor', label: 'A mentor\'s group', note: 'Choose the mentor' } : null,
        meAsMentor ? { value: 'mine', label: 'My mentees', note: studentsWord(meAsMentor.student_count) } : null,
        { value: 'students', label: 'Chosen students', note: 'Pick them from the list' },
      ].filter(Boolean)
      : [
        { value: 'mine', label: 'All my mentees', note: studentsWord(students.length) },
        { value: 'students', label: 'Chosen students', note: 'Pick them from the list' },
      ];
    target = preselect.length ? 'students' : options[0].value;
    const sub = el('div', { class: 'as-target__sub' });
    picker = studentPicker({ students, selected: preselect, label: 'Students', onChange: () => {
      targetError.textContent = '';
    } });
    if (isTeacher && mentors.length) {
      mentorSelect = el('select', { name: 'mentor_id', id: 'as-mentor' }, mentors.map((m) => el('option', { value: String(m.id), text: `${m.name} (${studentsWord(m.student_count)})` })));
    }
    const showSub = () => {
      targetError.textContent = '';
      if (target === 'students') sub.replaceChildren(picker.node);
      else if (target === 'mentor' && mentorSelect) sub.replaceChildren(field('Mentor', mentorSelect));
      else sub.replaceChildren();
      if (motionOK && sub.firstChild) gsap.fromTo(sub.firstChild, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.45, ease: 'expo.out', clearProps: 'transform,opacity' });
    };
    const radios = options.map((o) => {
      const radio = el('input', { type: 'radio', name: 'as-target', value: o.value, id: `as-target-${o.value}` });
      radio.checked = o.value === target;
      radio.addEventListener('change', () => {
        target = o.value;
        showSub();
      });
      return el('div', { class: 'jb-radio-card' }, [
        radio,
        el('label', { for: radio.id, class: 'jb-radio-card__label' }, [
          el('span', { class: 'jb-radio-card__dot', 'aria-hidden': 'true' }),
          el('span', { class: 'jb-radio-card__text' }, [el('span', { text: o.label }), el('span', { class: 'mono jb-radio-card__meta', text: o.note })]),
        ]),
      ]);
    });
    parts.push(el('fieldset', { class: 'as-target', 'data-field': 'audience' }, [
      el('legend', { class: 'fld__label mono', text: 'Who gets it' }),
      el('div', { class: 'as-target__list' }, radios),
      targetError,
      sub,
    ]));
    showSub();
  }

  form.append(...parts);

  function validate() {
    clearFieldErrors(form);
    targetError.textContent = '';
    let first = null;
    const fail = (control, message) => {
      setFieldError(control, message);
      if (!first) first = control;
    };
    if (!title.value.trim()) fail(title, 'Give the assignment a title.');
    if (link.value.trim() && !safeUrl(link.value)) fail(link, URL_MESSAGE);
    if (due.value && !/^\d{4}-\d{2}-\d{2}$/.test(due.value)) fail(due, 'Choose a date.');
    if (!editing && target === 'students' && !picker.selected.length) {
      targetError.textContent = 'Choose at least one student.';
      if (!first) first = picker.node.querySelector('input[type="search"]');
    }
    if (first) first.focus();
    return !first;
  }

  function showServerError(error) {
    if (error.code === 'storage_full') {
      // The class used its 200 MB of file space: the API's own sentence says what to do.
      fileError.textContent = error.message || 'This class has used its file space. Delete old assignments or files first.';
      if (zone) zone.input.focus();
      return;
    }
    if (error.status === 413 || error.code === 'file_too_large') {
      fileError.textContent = 'The file is larger than 4 MB. Choose a smaller file, or share it as a link.';
      if (zone) zone.input.focus();
      return;
    }
    if (error.status === 415) {
      fileError.textContent = error.code === 'file_content_mismatch'
        ? 'The file does not match its type (for example a renamed file). Save it again in its real format.'
        : `This kind of file is not allowed. Use ${FILE_TYPES_TEXT}.`;
      if (zone) zone.input.focus();
      return;
    }
    if (error.code === 'no_mentees') {
      targetError.textContent = 'That group has no students yet. Choose another group.';
      return;
    }
    if (error.fields) {
      const rest = [];
      let first = null;
      for (const [name, message] of Object.entries(error.fields)) {
        const control = form.elements.namedItem(name);
        if (control && control.nodeType) {
          setFieldError(control, String(message));
          if (!first) first = control;
        } else if (name === 'student_ids' || name === 'audience' || name === 'mentor_id') {
          targetError.textContent = String(message);
        } else if (name === 'file') {
          fileError.textContent = String(message);
        } else rest.push(String(message));
      }
      if (first) first.focus();
      alert.show(rest.length ? rest.join(' ') : error.message || 'Please correct the marked fields.');
      return;
    }
    alert.show(error.status === 403
      ? describeError(error, 'You cannot do this.')
      : describeError(error, editing ? 'The changes were not saved. Try again.' : 'The assignment was not posted. Try again.'));
  }

  async function submit() {
    alert.clear();
    fileError.textContent = '';
    if (!validate()) return null;
    if (editing) {
      const body = {
        title: title.value.trim(),
        description: desc.value.trim(),
        link: link.value.trim(),
        due_date: due.value || '',
      };
      return (await api.patchAssignment(assignment.id, body)).assignment;
    }
    const data = new FormData();
    data.append('title', title.value.trim());
    if (desc.value.trim()) data.append('description', desc.value.trim());
    if (subject.value) data.append('subject_code', subject.value);
    if (link.value.trim()) data.append('link', link.value.trim());
    if (due.value) data.append('due_date', due.value);
    if (target === 'class') data.append('audience', 'class');
    else if (target === 'mentor') {
      data.append('audience', 'mentees');
      if (mentorSelect) data.append('mentor_id', mentorSelect.value);
    } else if (target === 'mine') data.append('audience', 'mentees');
    else {
      data.append('audience', 'students');
      data.append('student_ids', picker.selected.join(','));
    }
    const file = zone && zone.file;
    if (file) {
      data.append('file', file);
      bar.hidden = false;
    }
    const fill = bar.querySelector('.as-upload__fill');
    const track = bar.querySelector('.as-upload__track');
    const text = bar.querySelector('.as-upload__text');
    fill.style.transform = 'scaleX(0)';
    try {
      const answer = await api.createAssignment(ctx.classroom.id, data, file ? (ratio) => {
        fill.style.transform = `scaleX(${ratio})`;
        const pct = Math.round(ratio * 100);
        track.setAttribute('aria-valuenow', String(pct));
        text.textContent = pct >= 100 ? 'Checking the file' : `Uploading ${file.name}: ${pct}%`;
      } : null);
      return answer.assignment;
    } finally {
      bar.hidden = true;
    }
  }

  let saved;
  const dialog = drawer({
    kicker: editing ? 'Edit assignment' : 'New assignment',
    title: editing ? assignment.title : 'Set an assignment',
    content: form,
    actions: [
      { label: 'Cancel', value: undefined },
      {
        label: editing ? 'Save changes' : 'Post assignment',
        kind: 'primary',
        onClick: async (close) => {
          try {
            const result = await submit();
            if (!result) return;
            saved = result;
            toast(editing ? 'Assignment saved.' : `Assignment posted to ${studentsWord(result.target_count)}.`, { kind: 'ok' });
            close(result);
          } catch (error) {
            showServerError(error);
          }
        },
      },
    ],
  });
  dialog.node.classList.add('jb-dialog', 'as-dialog');
  if (onOpen) onOpen();
  await dialog.closed;
  if (saved && onSaved) onSaved(saved);
  return saved;
}
