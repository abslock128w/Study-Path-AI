// Toasts, modal dialogs, confirm dialogs and the side drawer.
// Dialogs use the native <dialog> with showModal(): the rest of the page becomes inert, Esc closes,
// Tab is kept inside, and focus returns to where it was when the dialog closes.

import { gsap, el } from '../core/env.js';
import { icon } from './icons.js';
import { motionOK, EASE } from './motion.js';

// ---------- Toasts ----------

let toastRegion = null;

function region() {
  if (toastRegion && toastRegion.isConnected) return toastRegion;
  // Two live regions: errors interrupt, everything else waits its turn.
  toastRegion = el('div', { class: 'toasts' }, [
    el('div', { class: 'toasts__list', 'aria-live': 'polite', 'aria-relevant': 'additions' }),
    el('div', { class: 'toasts__list', role: 'alert', 'aria-live': 'assertive', 'aria-relevant': 'additions' }),
  ]);
  document.body.append(toastRegion);
  return toastRegion;
}

/**
 * toast('Journey saved.')
 * toast('Could not save the journey. Try again.', { kind: 'error' })
 * kind: 'ok' | 'error' | 'info'. Errors stay longer. Hover or focus pauses the timer.
 */
export function toast(message, { kind = 'info', duration } = {}) {
  const lists = region().children;
  const list = kind === 'error' ? lists[1] : lists[0];
  const ms = duration || (kind === 'error' ? 7000 : 4200);
  const close = el('button', { type: 'button', class: 'toast__close', 'aria-label': 'Dismiss' }, icon('close'));
  const node = el('div', { class: 'toast', data: { kind } }, [
    el('span', { class: 'toast__icon' }, icon(kind === 'ok' ? 'check' : kind === 'error' ? 'alert' : 'info')),
    el('p', { class: 'toast__text', text: message }),
    close,
    el('span', { class: 'toast__timer', 'aria-hidden': 'true' }),
  ]);
  list.append(node);

  let timer = 0;
  let left = ms;
  let started = 0;
  const timerBar = node.querySelector('.toast__timer');
  const dismiss = () => {
    clearTimeout(timer);
    if (!node.isConnected) return;
    if (!motionOK) {
      node.remove();
      return;
    }
    gsap.to(node, { opacity: 0, x: 24, duration: 0.3, ease: EASE.in, onComplete: () => node.remove() });
  };
  const run = () => {
    started = performance.now();
    timer = setTimeout(dismiss, left);
    if (motionOK) gsap.to(timerBar, { scaleX: 0, duration: left / 1000, ease: 'none', overwrite: true });
  };
  const pause = () => {
    clearTimeout(timer);
    left = Math.max(800, left - (performance.now() - started));
    if (motionOK) gsap.killTweensOf(timerBar);
  };
  node.addEventListener('pointerenter', pause);
  node.addEventListener('pointerleave', run);
  node.addEventListener('focusin', pause);
  node.addEventListener('focusout', run);
  close.addEventListener('click', dismiss);

  if (motionOK) gsap.fromTo(node, { opacity: 0, y: 18, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.6, ease: EASE.out, clearProps: 'transform' });
  run();
  return { dismiss };
}

// ---------- Dialogs ----------

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let titleId = 0;

/**
 * modal({ title, content, actions, variant, size, onClose })
 *   content: a Node, an array of Nodes, or a string (shown as text).
 *   actions: [{ label, value, kind: 'primary' | 'ghost' | 'danger', onClick(close) }]
 *            A button without onClick closes the dialog with its value.
 *            onClick may return a Promise; the button is busy until it settles.
 *   variant: 'dialog' (centred, default) or 'drawer' (side panel; a bottom sheet on phones)
 * Returns { node, body, close(value), closed } where `closed` resolves with the value.
 */
export function modal({ title, kicker, content, actions = [], variant = 'dialog', size = 'md', onClose } = {}) {
  const opener = document.activeElement;
  const id = `dlg-title-${(titleId += 1)}`;
  const body = el('div', { class: 'dlg__body' }, typeof content === 'string' ? el('p', { text: content }) : content);
  const closeBtn = el('button', { type: 'button', class: 'dlg__close', 'aria-label': 'Close' }, icon('close'));
  const foot = actions.length ? el('div', { class: 'dlg__foot' }) : null;
  const panel = el('div', { class: `dlg__panel dlg__panel--${size}` }, [
    el('header', { class: 'dlg__head' }, [
      el('div', {}, [kicker ? el('p', { class: 'mono dlg__kicker', text: kicker }) : null, el('h2', { class: 'dlg__title', id, text: title || '' })]),
      closeBtn,
    ]),
    body,
    foot,
  ]);
  const scrim = el('div', { class: 'dlg__scrim', 'aria-hidden': 'true' });
  const dialog = el('dialog', { class: `dlg dlg--${variant}`, 'aria-labelledby': id }, [scrim, panel]);

  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  let closing = false;

  async function close(value) {
    if (closing) return;
    closing = true;
    if (motionOK) {
      const away = variant === 'drawer' ? drawerAway() : { y: 16, scale: 0.98 };
      await Promise.all([
        gsap.to(panel, { ...away, opacity: 0, duration: 0.28, ease: EASE.in }),
        gsap.to(scrim, { opacity: 0, duration: 0.3 }),
      ]);
    }
    dialog.close();
    dialog.remove();
    document.documentElement.classList.toggle('has-dialog', Boolean(document.querySelector('dialog.dlg[open]')));
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
    if (onClose) onClose(value);
    resolveClosed(value);
  }

  for (const action of actions) {
    const kind = action.kind || 'ghost';
    const button = el('button', { type: 'button', class: `btn btn--sm ${kind === 'primary' ? 'btn--primary' : kind === 'danger' ? 'btn--danger' : 'btn--ghost'}` }, el('span', { 'data-label': '', text: action.label }));
    button.addEventListener('click', async () => {
      if (!action.onClick) {
        close(action.value);
        return;
      }
      button.disabled = true;
      button.classList.add('is-working');
      try {
        await action.onClick(close);
      } finally {
        button.disabled = false;
        button.classList.remove('is-working');
      }
    });
    foot.append(button);
  }

  closeBtn.addEventListener('click', () => close(undefined));
  scrim.addEventListener('click', () => close(undefined));
  dialog.addEventListener('cancel', (event) => {
    // Esc: animate out instead of the instant native close.
    event.preventDefault();
    close(undefined);
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const items = Array.from(panel.querySelectorAll(FOCUSABLE)).filter((node) => node.offsetParent !== null || node === document.activeElement);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  document.body.append(dialog);
  dialog.showModal();
  document.documentElement.classList.add('has-dialog');
  // Focus the first field or the primary action. A destructive action is never focused first:
  // then Cancel is, so a stray Enter cannot delete anything.
  const firstField = body.querySelector('input, select, textarea, [autofocus]');
  const primary = foot && (foot.querySelector('.btn--primary') || foot.querySelector('.btn--ghost'));
  (firstField || primary || closeBtn).focus();

  if (motionOK) {
    gsap.fromTo(scrim, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'power2.out' });
    const from = variant === 'drawer' ? drawerAway() : { y: 28, scale: 0.97 };
    gsap.fromTo(panel, { ...from, opacity: 0 }, { x: 0, y: 0, scale: 1, opacity: 1, duration: 0.7, ease: EASE.out, clearProps: 'transform,opacity' });
    const parts = Array.from(body.children).slice(0, 8);
    gsap.fromTo(parts, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.6, ease: EASE.out, stagger: 0.04, delay: 0.12, clearProps: 'transform,opacity' });
  }

  return { node: dialog, body, close, closed };
}

/** Where the drawer slides from: the right on wide screens, the bottom on phones. */
function drawerAway() {
  return window.matchMedia('(max-width: 640px)').matches ? { y: 60 } : { x: 64 };
}

/** A side panel for detail views. Same options and return value as modal(). */
export function drawer(options) {
  return modal({ size: 'lg', ...options, variant: 'drawer' });
}

/**
 * const ok = await confirmDialog({ title: 'Remove this student?', text: 'Their marks stay.', confirmLabel: 'Remove', danger: true })
 * Resolves true only when the confirm button was pressed.
 */
export function confirmDialog({ title, text, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false } = {}) {
  const dialog = modal({
    title,
    content: text ? el('p', { class: 'dlg__text', text }) : [],
    size: 'sm',
    actions: [
      { label: cancelLabel, value: false, kind: 'ghost' },
      { label: confirmLabel, value: true, kind: danger ? 'danger' : 'primary' },
    ],
  });
  return dialog.closed.then((value) => value === true);
}
