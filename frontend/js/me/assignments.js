// Assignments: what your teachers and mentor set, grouped into to do and done.
// Data: GET /api/me/assignments; ticking one calls POST /api/me/assignments/:id/done {done} at once
// in the page (optimistic) and puts it back if the server says no.

import { gsap, el } from '../core/env.js';
import { call } from '../core/session.js';
import {
  icon, when, skeleton, emptyState, motionOK, toast, formatDue, formatDate, daysFromToday, formatBytes, describeError,
} from '../app/ui.js';
import { EASE } from '../app/motion.js';
import { store } from './store.js';
import { pageHead, safeHttpUrl, hostOf, fileHref, xicon, announce } from './util.js';

export function renderAssignments() {
  const body = el('div', { class: 'as__body' });
  const root = el('section', { class: 'as' }, [
    pageHead({
      kicker: 'Assignments',
      title: ['Your', el('em', { class: 'serif', text: 'work.' })],
      text: 'Everything set for you, soonest first. Tick one off when you have handed it in.',
    }),
    body,
  ]);
  when(() => store.assignments(), {
    into: body,
    loading: () => skeleton({ kind: 'cards', count: 3, label: 'Loading your assignments' }),
    isEmpty: (data) => !data || !Array.isArray(data.assignments) || !data.assignments.length,
    empty: () => emptyState({
      icon: 'clipboard',
      title: 'No assignments yet',
      text: 'When your teacher or mentor sets one, it shows here with its due date.',
    }),
    render: (data) => build(data.assignments),
  });
  return { node: root };
}

const dueValue = (a) => (a.due_date ? daysFromToday(a.due_date) ?? 99999 : 99999);

function build(initial) {
  const items = new Map(); // id -> { data, card, button }
  const pending = new Set();
  const todoList = el('ul', { class: 'as-list', 'aria-labelledby': 'as-todo' });
  const doneList = el('ul', { class: 'as-list', 'aria-labelledby': 'as-done' });
  const todoCount = el('span', { class: 'as-group__count mono' });
  const doneCount = el('span', { class: 'as-group__count mono' });
  const todoEmpty = el('p', { class: 'as-group__empty', hidden: '' }, [icon('check'), el('span', { text: 'Nothing to do. You are all caught up.' })]);
  const doneEmpty = el('p', { class: 'as-group__empty', hidden: '' }, 'Nothing marked as done yet.');

  for (const a of initial) items.set(a.id, makeItem(a));

  function makeItem(data) {
    const item = { data, card: null, button: null };
    renderCard(item);
    return item;
  }

  function renderCard(item) {
    const a = item.data;
    const days = a.due_date ? daysFromToday(a.due_date) : null;
    let dueTone = 'neutral';
    if (!a.done && days !== null) dueTone = days < 0 ? 'low' : days <= 2 ? 'average' : 'good';
    const dueText = a.done
      ? (a.due_date ? `Was due ${formatDate(a.due_date)}` : 'No due date')
      : (a.due_date ? `${formatDue(a.due_date)} · ${formatDate(a.due_date)}` : 'No due date');

    const button = el('button', {
      type: 'button', class: 'as-check', 'aria-pressed': String(Boolean(a.done)),
      'aria-label': `Done: ${a.title}`,
    }, [el('span', { class: 'as-check__box' }, icon('check')), el('span', { class: 'as-check__text', 'aria-hidden': 'true', text: a.done ? 'Done' : 'Mark as done' })]);
    button.addEventListener('click', () => toggle(item));

    const meta = [
      el('span', { class: 'as-meta__item as-due', data: { tone: dueTone } }, [icon('calendar'), el('span', { text: dueText })]),
      el('span', { class: 'as-meta__item' }, [xicon('user'), el('span', { text: `Set by ${a.created_by || 'your teacher'}` })]),
    ];
    const links = [];
    const fileUrl = fileHref(a.file);
    if (fileUrl) {
      links.push(el('a', { class: 'as-link', href: fileUrl, download: '' }, [
        xicon('download'),
        el('span', { text: (a.file && a.file.name) || 'Attachment' }),
        a.file && a.file.size ? el('span', { class: 'mono as-link__meta', text: formatBytes(a.file.size) }) : null,
      ]));
    }
    const url = safeHttpUrl(a.link);
    if (url) {
      links.push(el('a', { class: 'as-link', href: url, target: '_blank', rel: 'noopener noreferrer' }, [
        icon('link'),
        el('span', { text: 'Open the link' }),
        el('span', { class: 'mono as-link__meta', text: hostOf(url) }),
        el('span', { class: 'sr-only', text: ' (opens in a new tab)' }),
      ]));
    }

    const card = el('li', { class: 'as-card', data: { done: String(Boolean(a.done)), tone: dueTone, id: String(a.id) } }, [
      el('div', { class: 'as-card__body' }, [
        el('p', { class: 'mono as-card__subject', text: a.subject ? `${a.subject.code} · ${a.subject.title}` : 'General' }),
        el('h3', { class: 'as-card__title', text: a.title }),
        a.description ? el('p', { class: 'as-card__desc', text: a.description }) : null,
        el('div', { class: 'as-meta' }, meta),
        links.length ? el('div', { class: 'as-links' }, links) : null,
      ]),
      button,
    ]);
    if (item.card && item.card.parentNode) item.card.replaceWith(card);
    item.card = card;
    item.button = button;
  }

  function sorted(done) {
    const list = Array.from(items.values()).filter((item) => Boolean(item.data.done) === done);
    list.sort((x, y) => (done ? dueValue(y.data) - dueValue(x.data) : dueValue(x.data) - dueValue(y.data)) || x.data.id - y.data.id);
    return list;
  }

  function place() {
    const todo = sorted(false);
    const done = sorted(true);
    todoList.replaceChildren(...todo.map((i) => i.card));
    doneList.replaceChildren(...done.map((i) => i.card));
    todoCount.textContent = String(todo.length);
    doneCount.textContent = String(done.length);
    todoEmpty.hidden = todo.length > 0;
    doneEmpty.hidden = done.length > 0;
    todoList.hidden = !todo.length;
    doneList.hidden = !done.length;
  }

  /** Move a card to its new group with a FLIP: measured once before and once after, then transform only. */
  function move(item, focus) {
    const before = item.card.getBoundingClientRect();
    renderCard(item);
    place();
    const after = item.card.getBoundingClientRect();
    if (focus) item.button.focus({ preventScroll: true });
    if (motionOK) {
      gsap.fromTo(item.card, { x: before.left - after.left, y: before.top - after.top, opacity: 0.6 }, {
        x: 0, y: 0, opacity: 1, duration: 0.8, ease: EASE.out, clearProps: 'transform,opacity',
      });
      gsap.fromTo(item.card.querySelector('.as-check__box'), { scale: 0.6 }, { scale: 1, duration: 0.7, ease: 'back.out(2.6)', clearProps: 'transform' });
    }
    const top = item.card.getBoundingClientRect().top;
    if (top < 80 || top > window.innerHeight - 120) item.card.scrollIntoView({ block: 'center', behavior: motionOK ? 'smooth' : 'auto' });
  }

  async function toggle(item) {
    const id = item.data.id;
    if (pending.has(id)) return;
    const before = item.data;
    const wanted = !before.done;
    pending.add(id);
    item.data = { ...before, done: wanted };
    move(item, true);
    item.card.setAttribute('aria-busy', 'true');
    announce(wanted ? `${before.title} marked as done.` : `${before.title} moved back to to do.`);
    try {
      const answer = await call(`/api/me/assignments/${encodeURIComponent(id)}/done`, { method: 'POST', json: { done: wanted } });
      if (answer && answer.assignment) {
        item.data = answer.assignment;
        store.putAssignment(answer.assignment);
        if (Boolean(answer.assignment.done) !== wanted) move(item, true);
      } else store.putAssignment(item.data);
    } catch (error) {
      item.data = before;
      move(item, true);
      if (error.status === 404) {
        toast('This assignment was removed by your teacher.', { kind: 'info' });
        items.delete(id);
        item.card.remove();
        place();
        store.assignments({ fresh: true }).catch(() => {});
      } else {
        toast(`${wanted ? 'Could not mark it as done' : 'Could not move it back'}. ${describeError(error, 'Try again.')}`, { kind: 'error' });
      }
      announce('That change was not saved.');
    } finally {
      pending.delete(id);
      if (item.card) item.card.removeAttribute('aria-busy');
    }
  }

  place();

  return el('div', { class: 'as__layout', 'data-stagger': '' }, [
    el('section', { class: 'as-group' }, [
      el('h2', { class: 'as-group__title', id: 'as-todo' }, [el('span', { text: 'To do' }), todoCount]),
      todoEmpty,
      todoList,
    ]),
    el('section', { class: 'as-group as-group--done' }, [
      el('h2', { class: 'as-group__title', id: 'as-done' }, [el('span', { text: 'Done' }), doneCount]),
      doneEmpty,
      doneList,
    ]),
  ]);
}
