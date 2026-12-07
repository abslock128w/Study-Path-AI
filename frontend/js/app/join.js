// Join page (/join): a student joins their class in three steps, all on one page:
//   1. class code (8 characters, shown as XXXX-XXXX)  2. USN  3. a password, then a review.
// Calls POST /api/auth/join (docs/classroom-api.md, "Auth"); on success the cohort gathers and the
// student is taken to /me.

import { $, $$, gsap } from '../core/env.js';
import { loadSession, join, logout } from '../core/session.js';
import { intro, shake, magnetic, motionOK, EASE } from './motion.js';
import { enhancePassword, setFieldError, clearFieldErrors, formAlert, busy, buttonDone, describeError } from './forms.js';
import { bootPage } from './page.js';
import { svgEl } from './icons.js';
import { ROLE_LABEL } from './format.js';
import { authBackdrop, enterApp, homeFor, withTimeout, announce } from './auth-common.js';

// From the contract: the code alphabet and the staff minimum password length.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const MIN_PASSWORD = 10;
const USN_PATTERN = /^[A-Z0-9]{4,20}$/;

const STEP_NAMES = ['Class code', 'Your USN', 'Password'];
const FIELD_STEP = { join_code: 1, usn: 2, password: 3, confirm: 3, invite: 3 };

// ---------- Pure helpers ----------

/** Upper-case letters and digits only: what the typed code means. */
const codeChars = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** "abcd2345" -> "ABCD-2345" */
function formatCode(chars) {
  const clean = chars.slice(0, CODE_LENGTH);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

function codeProblem(chars) {
  if (!chars) return 'Enter the class code from your class teacher.';
  const wrong = [...new Set([...chars].filter((ch) => !CODE_ALPHABET.includes(ch)))];
  if (wrong.length) {
    const list = wrong.length > 1 ? `${wrong.slice(0, -1).join(', ')} or ${wrong[wrong.length - 1]}` : wrong[0];
    return `Class codes never contain ${list}. Check the code with your class teacher.`;
  }
  if (chars.length < CODE_LENGTH) {
    return `A class code has 8 characters. This one has ${chars.length}.`;
  }
  return '';
}

const usnValue = (value) => String(value || '').replace(/\s/g, '').toUpperCase();

function usnProblem(usn) {
  if (!usn) return 'Enter your USN.';
  if (!USN_PATTERN.test(usn)) return 'A USN is 4 to 20 letters and digits, for example 1AB22CS001.';
  return '';
}

/** 0-4 for the meter. Under the minimum it never reaches the second bar. */
function strengthOf(password) {
  const length = password.length;
  if (length < MIN_PASSWORD) return length === 0 ? 0 : 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  let score = 2;
  if (length >= 14) score += 1;
  if (kinds >= 3 || length >= 20) score += 1;
  return Math.min(4, score);
}

// ---------- Page ----------

bootPage(async () => {
  const form = $('#joinForm');
  const panel = $('#panel');
  const stage = $('#stage');
  const steps = $$('.join__step', stage);
  const indicator = $$('.steps__item', form);
  const fill = $('#stepsFill');
  const backBtn = $('#backBtn');
  const nextBtn = $('#nextBtn');
  const codeInput = $('#join_code');
  const usnInput = $('#usn');
  const password = $('#password');
  const confirm = $('#confirm');
  const inviteField = $('#inviteField');
  const invite = $('#invite');
  const alert = formAlert($('#joinAlert'));
  const backdrop = authBackdrop($('#backdrop'));

  enhancePassword($('#passwordBox'));
  enhancePassword($('#confirmBox'));
  magnetic(nextBtn, { strength: 0.12 });

  let step = 1;
  let moving = false;
  let sending = false;


  function showSignedIn(user) {
    const name = user.display_name || user.username;
    $('#signedInTitle').textContent = `You are signed in as ${name}`;
    const role = (ROLE_LABEL[user.role] || 'account').toLowerCase();
    $('#signedInText').textContent = `Your username is ${user.username} (${role}). To join a class with a USN, sign out first.`;
    $('#signedInHome').href = homeFor(user);
    $('#signedIn').hidden = false;
    form.hidden = true;
    $('#joinAlt').hidden = true;
  }

  $('#signOutBtn').addEventListener('click', async () => {
    const done = busy($('#signOutBtn'), 'Signing out');
    try {
      await logout();
    } catch (error) {
      console.warn('[join] sign-out failed:', error);
    }
    done();
    $('#signedIn').hidden = true;
    form.hidden = false;
    $('#joinAlt').hidden = false;
    if (motionOK) gsap.fromTo(form.children, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.8, ease: EASE.out, stagger: 0.05, clearProps: 'transform,opacity' });
    codeInput.focus();
  });

  // ----- The class code formats itself as XXXX-XXXX while typing or pasting, keeping the caret.
  function reformatCode(caretChars) {
    const formatted = formatCode(codeChars(codeInput.value));
    if (formatted !== codeInput.value) codeInput.value = formatted;
    if (caretChars !== undefined && document.activeElement === codeInput) {
      const pos = Math.min(formatted.length, caretChars + (caretChars > 4 ? 1 : 0));
      codeInput.setSelectionRange(pos, pos);
    }
  }

  codeInput.addEventListener('input', () => {
    const caret = codeInput.selectionStart ?? codeInput.value.length;
    const before = Math.min(CODE_LENGTH, codeChars(codeInput.value.slice(0, caret)).length);
    reformatCode(before);
    if (codeInput.getAttribute('aria-invalid') === 'true') setFieldError(codeInput, '');
  });

  // Backspace right after the dash removes the character before it, not just the dash.
  codeInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Backspace') return;
    const { selectionStart: start, selectionEnd: end, value } = codeInput;
    if (start !== end || start === null || value[start - 1] !== '-') return;
    event.preventDefault();
    codeInput.value = value.slice(0, start - 2) + value.slice(start);
    reformatCode(codeChars(value.slice(0, start - 2)).length);
  });

  usnInput.addEventListener('input', () => {
    if (usnInput.getAttribute('aria-invalid') === 'true') setFieldError(usnInput, '');
  });

  // ----- Password strength and match, live.
  const strength = $('#strength');
  const bars = $$('.strength__bars i', strength);
  const strengthLabel = $('#strengthLabel');
  const strengthCount = $('#strengthCount');
  const match = $('#confirmMatch');
  let shownLevel = -1;

  function updateStrength() {
    const value = password.value;
    const level = strengthOf(value);
    const missing = MIN_PASSWORD - value.length;
    if (!value) strengthLabel.textContent = 'At least 10 characters. A short sentence works well.';
    else if (missing > 0) strengthLabel.textContent = `${missing} more ${missing === 1 ? 'character' : 'characters'} needed`;
    else strengthLabel.textContent = ['', '', 'Long enough', 'Good', 'Strong'][level];
    strengthCount.textContent = missing > 0 ? `${value.length} / ${MIN_PASSWORD}` : `${value.length}`;
    if (level !== shownLevel) {
      shownLevel = level;
      strength.dataset.level = String(level);
      bars.forEach((bar, i) => bar.classList.toggle('is-on', i < level));
    }
  }

  function updateMatch() {
    const same = confirm.value.length > 0 && confirm.value === password.value;
    if (match.hidden === !same) return;
    match.hidden = !same;
    match.replaceChildren();
    if (same) {
      match.append(svgEl('svg', { class: 'icon icon--draw', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [svgEl('path', { d: 'M4.5 12.5l5 5 10-11' })]), 'Passwords match');
    }
  }

  password.addEventListener('input', () => {
    updateStrength();
    updateMatch();
    if (password.getAttribute('aria-invalid') === 'true') setFieldError(password, '');
  });
  confirm.addEventListener('input', () => {
    updateMatch();
    if (confirm.getAttribute('aria-invalid') === 'true') setFieldError(confirm, '');
  });
  updateStrength();

  // ----- Steps

  function paintIndicator(n, { complete = false } = {}) {
    indicator.forEach((item, i) => {
      const index = i + 1;
      item.classList.toggle('is-current', index === n && !complete);
      item.classList.toggle('is-done', index < n || complete);
      if (index === n && !complete) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
    const ratio = complete ? 1 : n / 3;
    if (motionOK) gsap.to(fill, { scaleX: ratio, duration: 0.9, ease: EASE.out });
    else fill.style.transform = `scaleX(${ratio})`;
  }

  function paintButtons(n) {
    backBtn.hidden = n === 1;
    // "Already joined? Sign in" is also in the top bar; past step 1 the panel keeps to the task.
    $('#joinAlt').hidden = n !== 1;
    nextBtn.querySelector('[data-label]').textContent = n === 3 ? 'Create my account' : 'Continue';
  }

  function fillReview() {
    $('#reviewCode').textContent = formatCode(codeChars(codeInput.value));
    const usn = usnValue(usnInput.value);
    $('#reviewUsn').textContent = usn;
    $('#usnEcho').value = usn;
  }

  async function goTo(n, { focus = true } = {}) {
    if (n === step || moving) return;
    moving = true;
    const from = steps[step - 1];
    const to = steps[n - 1];
    const direction = n > step ? 1 : -1;
    if (n === 3) fillReview();
    form.setAttribute('aria-labelledby', `stepTitle${n}`);
    paintIndicator(n);
    paintButtons(n);

    if (motionOK) {
      await gsap.to(from, { opacity: 0, x: -28 * direction, duration: 0.26, ease: EASE.in });
    }
    from.hidden = true;
    if (gsap) gsap.set(from, { clearProps: 'opacity,transform' });
    to.hidden = false;
    if (motionOK) {
      gsap.fromTo(Array.from(to.children).filter((node) => !node.classList.contains('sr-only')),
        { opacity: 0, x: 36 * direction },
        { opacity: 1, x: 0, duration: 0.75, ease: EASE.out, stagger: 0.045, clearProps: 'transform,opacity' });
    }
    step = n;
    moving = false;
    announce(`Step ${n} of 3. ${STEP_NAMES[n - 1]}.`);
    if (focus) {
      const target = n === 1 ? codeInput : n === 2 ? usnInput : password;
      target.focus({ preventScroll: true });
    }
  }

  backBtn.addEventListener('click', () => {
    alert.clear();
    goTo(step - 1);
  });

  for (const button of $$('[data-goto]', form)) {
    button.addEventListener('click', () => goTo(Number(button.dataset.goto)));
  }

  // Check the current step; returns true when it may move on.
  function checkStep(n) {
    if (n === 1) {
      const problem = codeProblem(codeChars(codeInput.value));
      setFieldError(codeInput, problem);
      if (problem) codeInput.focus();
      return !problem;
    }
    if (n === 2) {
      const problem = usnProblem(usnValue(usnInput.value));
      setFieldError(usnInput, problem);
      if (problem) usnInput.focus();
      return !problem;
    }
    const value = password.value;
    let first = null;
    if (value.length < MIN_PASSWORD) {
      setFieldError(password, `Use at least ${MIN_PASSWORD} characters. This one has ${value.length}.`);
      first = password;
    } else setFieldError(password, '');
    if (!first && confirm.value !== value) {
      setFieldError(confirm, confirm.value ? 'The two passwords do not match. Type the same password twice.' : 'Type the password again.');
      first = confirm;
    } else setFieldError(confirm, '');
    // The personal code is asked for only after the server said this account was reset.
    if (!inviteField.hidden) {
      if (!first && codeChars(invite.value).length < 8) {
        setFieldError(invite, 'Enter the personal code from your class teacher. It has eight letters and numbers.');
        first = invite;
      } else setFieldError(invite, '');
    }
    if (first) first.focus();
    return !first;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (moving || sending) return;
    if (!checkStep(step)) {
      shake(panel);
      return;
    }
    if (step < 3) {
      alert.clear();
      goTo(step + 1);
      return;
    }
    await send();
  });

  async function send() {
    sending = true;
    alert.clear();
    const done = busy(nextBtn, 'Creating your account');
    backBtn.disabled = true;
    let user;
    try {
      const personal = inviteField.hidden ? '' : formatCode(codeChars(invite.value));
      user = await join(formatCode(codeChars(codeInput.value)), usnValue(usnInput.value), password.value, personal);
    } catch (error) {
      sending = false;
      done();
      backBtn.disabled = false;
      await showError(error);
      shake(panel);
      return;
    }
    await celebrate(user);
  }

  async function showError(error) {
    const code = error.code;
    if (error.status === 404 || code === 'invalid_join') {
      alert.show('That class code and USN do not match a class list. Check both with your class teacher, then try again.');
      return;
    }
    if (error.status === 409 || code === 'already_joined') {
      alert.show('This USN already has an account. Sign in instead, or ask your class teacher to reset your access.', {
        action: { label: 'Go to sign in', href: '/login' },
      });
      return;
    }
    if (code === 'invite_required') {
      // The class teacher reset this account: joining again needs the personal code they handed over.
      const wasAsked = !inviteField.hidden;
      inviteField.hidden = false;
      if (step !== 3) await goTo(3, { focus: false });
      setFieldError(invite, wasAsked
        ? 'That personal code is not right. Check it with your class teacher.'
        : 'This account was reset. Enter the personal code your class teacher gave you.');
      invite.focus();
      return;
    }
    if (code === 'joining_closed') {
      alert.show('Joining this class is closed right now. Ask your class teacher to open it.');
      return;
    }
    if (error.status === 400 && error.fields) {
      clearFieldErrors(form);
      const keys = Object.keys(error.fields);
      const known = keys.filter((key) => FIELD_STEP[key]);
      if (known.length) {
        const target = Math.min(...known.map((key) => FIELD_STEP[key]));
        if (target !== step) await goTo(target, { focus: false });
        for (const key of known) setFieldError(form.elements.namedItem(key), String(error.fields[key]));
        const firstBad = form.elements.namedItem(known.find((key) => FIELD_STEP[key] === target));
        if (firstBad) firstBad.focus();
      }
      const other = keys.filter((key) => !FIELD_STEP[key]).map((key) => error.fields[key]);
      if (other.length || !known.length) alert.show(other.join(' ') || error.message);
      return;
    }
    if (error.status === 429) {
      alert.show(error.message || 'Too many attempts. Wait a few minutes, then try again.');
      return;
    }
    alert.show(describeError(error));
  }

  // ----- Success: the check draws, the cohort gathers into its orbit, then /me.
  async function celebrate(user) {
    buttonDone(nextBtn, 'Account created');
    paintIndicator(3, { complete: true });
    const first = (user.display_name || '').trim().split(/\s+/)[0];

    const circle = svgEl('circle', { cx: 38, cy: 38, r: 35 });
    const tick = svgEl('path', { d: 'M24 39l9 9 19-21' });
    const mark = svgEl('svg', { class: 'success__mark', viewBox: '0 0 76 76', 'aria-hidden': 'true' }, [circle, tick]);
    const heading = document.createElement('h2');
    heading.className = 'display success__title';
    heading.tabIndex = -1;
    heading.textContent = 'You are in.';
    const text = document.createElement('p');
    text.className = 'success__text';
    text.textContent = first ? `Welcome, ${first}. Taking you to your page.` : 'Taking you to your page.';
    const view = document.createElement('div');
    view.className = 'success';
    view.setAttribute('role', 'status');
    view.append(mark, heading, text);

    const outgoing = [stage, $('#actions'), $('#joinAlert'), $('#joinAlt')].filter((node) => node && !node.hidden);
    if (motionOK) await gsap.to(outgoing, { opacity: 0, y: -12, duration: 0.3, ease: EASE.in, stagger: 0.03 });
    stage.replaceChildren(view);
    if (gsap) gsap.set(stage, { clearProps: 'opacity,transform' });
    $('#actions').hidden = true;
    $('#joinAlt').hidden = true;
    heading.focus({ preventScroll: true });

    if (motionOK) {
      const length = 2 * Math.PI * 35;
      gsap.set(circle, { attr: { 'stroke-dasharray': length, 'stroke-dashoffset': length } });
      gsap.set(tick, { attr: { 'stroke-dasharray': 40, 'stroke-dashoffset': 40 } });
      gsap.timeline({ defaults: { ease: EASE.out } })
        .fromTo(mark, { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.8, ease: 'back.out(1.8)' }, 0)
        .to(circle, { attr: { 'stroke-dashoffset': 0 }, duration: 1 }, 0.05)
        .to(tick, { attr: { 'stroke-dashoffset': 0 }, duration: 0.6 }, 0.45)
        .fromTo([heading, text], { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.9, stagger: 0.08, clearProps: 'transform,opacity' }, 0.2);
    }
    await enterApp(backdrop, homeFor(user), { hold: 500 });
  }

  window.__appReady = true;

  // ----- Someone is already signed in on this device (a shared lab computer, say).
  // Every handler is attached above, before this network wait.
  const who = await withTimeout(loadSession().catch(() => null), 1500);
  if (who) showSignedIn(who);
  intro();
});
