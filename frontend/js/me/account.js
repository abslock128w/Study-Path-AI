// Account: your details, a new password (POST /api/auth/password) and sign out.

import { el } from '../core/env.js';
import { logout } from '../core/session.js';
import { call } from '../core/session.js';
import {
  icon, field, passwordInput, setFieldError, setFieldErrors, clearFieldErrors, formAlert, busy, describeError, shake,
  toast, leave, when, skeleton,
} from '../app/ui.js';
import { store } from './store.js';
import { pageHead } from './util.js';

export function renderAccount(ctx) {
  const details = el('div', { class: 'ac-details__body' });
  const root = el('section', { class: 'ac' }, [
    pageHead({ kicker: 'Account', title: ['Your', el('em', { class: 'serif', text: 'account.' })] }),
    el('div', { class: 'ac__grid', 'data-stagger': '' }, [
      el('article', { class: 'card ac-details', 'aria-labelledby': 'ac-details-title' }, [
        el('header', { class: 'card__head' }, [
          el('p', { class: 'mono card__kicker', text: 'Signed in as' }),
          el('h2', { class: 'card__title', id: 'ac-details-title', text: (ctx.user && (ctx.user.display_name || ctx.user.username)) || 'You' }),
        ]),
        details,
      ]),
      passwordCard(),
      signOutCard(),
    ]),
  ]);
  when(() => store.profile(), {
    into: details,
    loading: () => skeleton({ kind: 'text', lines: 4, label: 'Loading your details' }),
    render: (profile) => detailList(profile, ctx.user),
    error: () => detailList(null, ctx.user),
  });
  return { node: root };
}

function detailList(profile, user) {
  const s = (profile && profile.student) || {};
  const c = s.classroom || {};
  const rows = [
    ['USN', s.usn || (user && user.username) || '–'],
    ['Class', c.name ? [c.name, c.section ? `section ${c.section}` : null].filter(Boolean).join(', ') : '–'],
    ['Branch and scheme', c.branch ? `${c.branch}, VTU ${c.scheme} scheme` : '–'],
    ['Semester', c.semester ? String(c.semester) : '–'],
    ['Mentor', s.mentor && s.mentor.name ? s.mentor.name : 'Not assigned yet'],
  ];
  return el('dl', { class: 'ac-dl' }, rows.map(([k, v]) => el('div', {}, [el('dt', { class: 'mono', text: k }), el('dd', { text: v })])));
}

function passwordCard() {
  const alert = formAlert();
  const current = passwordInput({ name: 'current_password', autocomplete: 'current-password', required: '' });
  const next = passwordInput({ name: 'new_password', autocomplete: 'new-password', required: '', minlength: '10' });
  const again = passwordInput({ name: 'confirm_password', autocomplete: 'new-password', required: '' });
  const submit = el('button', { type: 'submit', class: 'btn btn--primary' }, [el('span', { 'data-label': '', text: 'Change password' }), icon('key')]);
  const form = el('form', { class: 'ac-form', novalidate: '', 'aria-labelledby': 'ac-pw-title' }, [
    alert.node,
    field('Current password', current),
    field('New password', next, { hint: 'At least 10 characters. A short sentence is easy to remember and hard to guess.' }),
    field('New password again', again),
    el('div', { class: 'ac-form__foot' }, [submit, el('p', { class: 'ac-form__note', text: 'You stay signed in here. Other devices are signed out.' })]),
  ]);
  const inputs = form.querySelectorAll('input');
  for (const input of inputs) {
    input.addEventListener('input', () => {
      if (input.getAttribute('aria-invalid') === 'true') setFieldError(input, '');
    });
  }
  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    clearFieldErrors(form);
    alert.clear();
    const values = Object.fromEntries(new FormData(form));
    const problems = {};
    if (!values.current_password) problems.current_password = 'Enter your current password.';
    if (!values.new_password) problems.new_password = 'Choose a new password.';
    else if (values.new_password === values.current_password) problems.new_password = 'Choose a password different from the current one.';
    if (values.new_password && values.confirm_password !== values.new_password) problems.confirm_password = 'This does not match the new password.';
    if (Object.keys(problems).length) {
      setFieldErrors(form, problems);
      shake(form);
      return;
    }
    sending = true;
    const done = busy(submit, 'Changing');
    try {
      await call('/api/auth/password', { method: 'POST', json: { current_password: values.current_password, new_password: values.new_password } });
      form.reset();
      alert.show('Password changed. You stay signed in here; other devices are signed out.', { kind: 'ok' });
      toast('Your password is changed.', { kind: 'ok' });
    } catch (error) {
      if (error.status === 401 && error.code === 'invalid_credentials') {
        setFieldErrors(form, { current_password: 'That is not your current password.' });
      } else if (error.status === 401) {
        alert.show('Your session has ended. Sign in again to change your password.', { action: { label: 'Sign in', href: '/login?next=%2Fme' } });
      } else if (error.status === 400 && error.fields) {
        const { unmatched } = setFieldErrors(form, error.fields);
        if (Object.keys(unmatched).length) alert.show(error.message);
      } else {
        alert.show(describeError(error));
      }
      shake(form);
    } finally {
      sending = false;
      done();
    }
  });
  return el('article', { class: 'card ac-password', 'aria-labelledby': 'ac-pw-title' }, [
    el('header', { class: 'card__head' }, [
      el('p', { class: 'mono card__kicker', text: 'Security' }),
      el('h2', { class: 'card__title', id: 'ac-pw-title', text: 'Change your password' }),
    ]),
    form,
  ]);
}

function signOutCard() {
  const button = el('button', { type: 'button', class: 'btn btn--ghost' }, [el('span', { 'data-label': '', text: 'Sign out' }), icon('logout')]);
  button.addEventListener('click', async () => {
    const done = busy(button, 'Signing out');
    try {
      await logout();
    } catch (error) {
      console.warn('[account] sign-out request failed:', error);
    }
    done({ keepLabel: true });
    await leave('/login', { replace: true });
  });
  return el('article', { class: 'card ac-out' }, [
    el('header', { class: 'card__head' }, [
      el('p', { class: 'mono card__kicker', text: 'Leaving' }),
      el('h2', { class: 'card__title', text: 'Sign out on this device' }),
    ]),
    el('p', { class: 'ac-out__text', text: 'On a shared computer, always sign out when you finish.' }),
    el('div', {}, button),
  ]);
}
