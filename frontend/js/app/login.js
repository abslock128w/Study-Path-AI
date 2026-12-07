// Sign-in page (/login): one form for students, mentors, class teachers and admins.
// Already signed in -> straight to your home. Success -> the cohort gathers, then your home.

import { $ } from '../core/env.js';
import { loadSession, login, safeNext } from '../core/session.js';
import { intro, shake, magnetic } from './motion.js';
import { enhancePassword, setFieldError, setFieldErrors, clearFieldErrors, formAlert, busy, buttonDone, describeError } from './forms.js';
import { bootPage } from './page.js';
import { authBackdrop, enterApp, homeFor, withTimeout, arrivedFromApp, announce } from './auth-common.js';

bootPage(async () => {
  const form = $('#loginForm');
  const button = $('#loginBtn');
  const username = $('#username');
  const password = $('#password');
  const alert = formAlert($('#loginAlert'));
  const backdrop = authBackdrop($('#backdrop'));

  enhancePassword($('#passwordBox'));
  magnetic(button, { strength: 0.12 });

  // Caps Lock is the most common reason a right password is refused.
  const capsLine = $('#password-error');
  let capsShown = false;
  password.addEventListener('keyup', (event) => {
    if (typeof event.getModifierState !== 'function') return;
    const on = event.getModifierState('CapsLock');
    if (on === capsShown || password.getAttribute('aria-invalid') === 'true') return;
    capsShown = on;
    capsLine.textContent = on ? 'Caps Lock is on.' : '';
  });

  // Typing again clears that field's error.
  for (const input of [username, password]) {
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

    const name = username.value.trim();
    const secret = password.value;
    if (!name || !secret) {
      if (!name) setFieldError(username, 'Enter your username. Students use their USN.');
      if (!secret) setFieldError(password, 'Enter your password.');
      (name ? password : username).focus();
      shake(form);
      return;
    }

    sending = true;
    const done = busy(button, 'Signing in');
    let user;
    try {
      user = await login(name, secret);
    } catch (error) {
      sending = false;
      done();
      password.value = '';
      capsShown = false;
      if (error.status === 401) {
        alert.show('That username and password do not match. Check both and try again. Students sign in with their USN.');
        password.focus();
      } else if (error.status === 429) {
        alert.show(error.message || 'Too many attempts. Wait a few minutes, then try again.');
      } else if (error.status === 400 && error.fields) {
        const { unmatched } = setFieldErrors(form, error.fields);
        if (Object.keys(unmatched).length) alert.show(error.message);
      } else {
        alert.show(describeError(error));
        password.focus();
      }
      shake(form);
      return;
    }

    buttonDone(button, 'Signed in');
    const first = (user.display_name || user.username || '').split(/\s+/)[0];
    announce(first ? `Signed in. Welcome back, ${first}.` : 'Signed in.');
    await enterApp(backdrop, safeNext(homeFor(user)));
  });

  window.__appReady = true;

  // Every handler is attached above, before this network wait, so an early submit is never a native post.
  // Signed in already? Then this page has nothing to offer: go home without showing it.
  const who = await withTimeout(loadSession().catch(() => null), 1500);
  if (who) {
    window.location.replace(safeNext(homeFor(who)));
    return;
  }

  if (arrivedFromApp()) {
    $('#formKicker').textContent = 'Sign in to continue';
    alert.show('Sign in to open that page.', { kind: 'info' });
  }

  intro();
});
