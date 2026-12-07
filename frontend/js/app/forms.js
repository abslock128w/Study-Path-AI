// Form helpers: labelled fields with hint and error, API field errors, busy buttons, password reveal.
// Errors are linked to their input with aria-describedby and announced through aria-live.

import { el } from '../core/env.js';
import { icon } from './icons.js';

let uid = 0;
const nextId = (prefix) => `${prefix}-${(uid += 1)}`;

const CONTROL = 'input, select, textarea';

/** The real form control inside a node (the node itself, or the input of a passwordInput). */
export function controlOf(node) {
  if (!node) return null;
  return node.matches && node.matches(CONTROL) ? node : node.querySelector(CONTROL);
}

/**
 * Plain input with sensible defaults.
 *   input({ name: 'usn', autocomplete: 'username', maxlength: 20 })
 */
export function input(props = {}) {
  return el('input', { type: 'text', spellcheck: 'false', ...props });
}

/**
 * A labelled field: label, control, hint and an error line that is announced when set.
 *   form.append(field('Username', input({ name: 'username' }), { hint: 'Students use their USN.' }))
 * `control` may be an input/select/textarea or a wrapper that contains one (passwordInput()).
 */
export function field(label, control, { hint, error, optional = false, className = '' } = {}) {
  const real = controlOf(control);
  if (!real.id) real.id = nextId('fld');
  const hintNode = hint ? el('p', { class: 'fld__hint', id: `${real.id}-hint` }, hint) : null;
  const errorNode = el('p', { class: 'fld__error', id: `${real.id}-error`, 'aria-live': 'polite' });
  real.setAttribute('aria-describedby', [hintNode && hintNode.id, errorNode.id].filter(Boolean).join(' '));
  const labelNode = el('label', { class: 'fld__label mono', for: real.id }, [label, optional ? el('span', { class: 'fld__opt' }, ' (optional)') : null]);
  const wrap = el('div', { class: `fld ${className}`.trim() }, [
    labelNode,
    el('div', { class: 'fld__box' }, [control, el('span', { class: 'fld__line', 'aria-hidden': 'true' })]),
    hintNode,
    errorNode,
  ]);
  if (error) setFieldError(real, error);
  return wrap;
}

/**
 * Wire up a field written in HTML instead of built with field():
 *   <div class="fld"><label class="fld__label mono" for="x">..</label><div class="fld__box"><input id="x">
 *   <span class="fld__line"></span></div><p class="fld__hint" id="x-hint">..</p><p class="fld__error" id="x-error"></p></div>
 * Nothing to call: setFieldError() finds the error line by the "<id>-error" convention.
 */
function errorLineFor(control) {
  const byId = control.id && document.getElementById(`${control.id}-error`);
  if (byId) return byId;
  const wrap = control.closest('.fld');
  return wrap ? wrap.querySelector('.fld__error') : null;
}

/** Show (or with an empty message, clear) the error of one control. */
export function setFieldError(control, message) {
  const real = controlOf(control);
  if (!real) return;
  const line = errorLineFor(real);
  const wrap = real.closest('.fld');
  if (message) {
    real.setAttribute('aria-invalid', 'true');
    if (wrap) wrap.classList.add('has-error');
    if (line) line.textContent = message;
  } else {
    real.removeAttribute('aria-invalid');
    if (wrap) wrap.classList.remove('has-error');
    if (line) line.textContent = '';
  }
}

/** Clear every field error inside a form (or any container). */
export function clearFieldErrors(root) {
  for (const control of root.querySelectorAll('[aria-invalid="true"]')) setFieldError(control, '');
}

/**
 * Put the API's `fields` object onto the matching inputs, by name (then by data-field).
 *   catch (error) { setFieldErrors(form, error.fields) }
 * Returns { first, unmatched }: the first control with an error (focused unless focus: false) and
 * the messages that matched no input, so the caller can show them in the form's alert.
 */
export function setFieldErrors(form, fields, { focus = true } = {}) {
  clearFieldErrors(form);
  const unmatched = {};
  let first = null;
  for (const [name, message] of Object.entries(fields || {})) {
    const named = form.elements ? form.elements.namedItem(name) : null;
    const control = (named && (named.nodeType ? named : named[0])) || form.querySelector(`[data-field="${CSS.escape(name)}"]`);
    if (!control) {
      unmatched[name] = message;
      continue;
    }
    setFieldError(control, String(message));
    if (!first) first = controlOf(control);
  }
  if (first && focus) first.focus();
  return { first, unmatched };
}

/**
 * A form-level message box (role="alert" for errors, polite for the rest).
 *   const alert = formAlert(); form.prepend(alert.node); alert.show('...', { kind: 'error' }); alert.clear();
 * `action` adds a link or button after the text: { label, href } or { label, onClick }.
 */
export function formAlert(existing) {
  const node = existing || el('div', { class: 'form-alert', hidden: '' });
  return {
    node,
    show(message, { kind = 'error', action } = {}) {
      node.dataset.kind = kind;
      node.setAttribute('role', kind === 'error' ? 'alert' : 'status');
      const body = [icon(kind === 'error' ? 'alert' : kind === 'ok' ? 'check' : 'info'), el('p', { text: message })];
      if (action && action.href) body.push(el('a', { class: 'form-alert__action', href: action.href }, [action.label, icon('arrow')]));
      else if (action && action.onClick) {
        const button = el('button', { type: 'button', class: 'form-alert__action' }, [action.label, icon('arrow')]);
        button.addEventListener('click', action.onClick);
        body.push(button);
      }
      node.replaceChildren(...body);
      node.hidden = false;
    },
    clear() {
      node.hidden = true;
      node.replaceChildren();
    },
  };
}

/**
 * Busy state for a submit button: disabled, aria-busy, a progress sweep and an optional label.
 *   const done = busy(button, 'Signing in');  ...  done();
 * The width is held so the button does not jump while its label changes.
 */
export function busy(button, label) {
  const text = button.querySelector('[data-label]') || button.querySelector('span');
  const before = text ? text.textContent : '';
  button.style.minWidth = `${button.offsetWidth}px`;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.classList.add('is-working');
  if (label && text) text.textContent = label;
  return function done({ keepLabel = false } = {}) {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.classList.remove('is-working');
    if (text && !keepLabel) text.textContent = before;
    button.style.minWidth = '';
  };
}

/** Turn a button into its done state (lime, check mark, new label). It stays disabled. */
export function buttonDone(button, label) {
  const text = button.querySelector('[data-label]') || button.querySelector('span');
  button.classList.remove('is-working');
  button.classList.add('is-done');
  button.disabled = true;
  button.removeAttribute('aria-busy');
  if (label && text) text.textContent = label;
  const svg = button.querySelector('svg');
  if (svg) svg.replaceWith(icon('check', { className: 'icon--draw' }));
}

/**
 * Password input with a show/hide toggle. Returns the wrapper; pass it to field().
 *   field('Password', passwordInput({ name: 'password', autocomplete: 'current-password' }))
 */
export function passwordInput(props = {}) {
  const control = el('input', { type: 'password', spellcheck: 'false', autocapitalize: 'none', maxlength: 1024, ...props });
  const wrap = el('div', { class: 'pw' }, [control]);
  enhancePassword(wrap);
  return wrap;
}

/** Add the show/hide toggle to an existing <div class="pw"><input type="password"></div>. */
export function enhancePassword(wrap) {
  const control = controlOf(wrap);
  if (!control.id) control.id = nextId('pw');
  const label = el('span', { class: 'pw__text', text: 'Show' });
  const toggle = el('button', {
    type: 'button',
    class: 'pw__toggle mono',
    'aria-controls': control.id,
    'aria-pressed': 'false',
    'aria-label': 'Show password',
  }, [icon('eye'), label]);
  toggle.addEventListener('click', () => {
    const show = control.type === 'password';
    control.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    label.textContent = show ? 'Hide' : 'Show';
    toggle.querySelector('svg').replaceWith(icon(show ? 'eyeOff' : 'eye'));
    // Keep the caret where it was.
    const pos = control.selectionStart;
    control.focus();
    if (pos !== null) control.setSelectionRange(pos, pos);
  });
  wrap.append(toggle);
  return wrap;
}

/** Make an error message readable when the request never reached the server. */
export function describeError(error, fallback = 'Something went wrong. Try again.') {
  if (!error) return fallback;
  if (!error.status) {
    return navigator.onLine === false
      ? 'You are offline. Check your connection and try again.'
      : 'Could not reach the server. Check your connection and try again.';
  }
  return error.message || fallback;
}
