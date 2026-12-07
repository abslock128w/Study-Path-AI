// Staff workspace (/classroom) for class teachers, mentors and admins.
//
// Boot: sign-in guard -> GET /api/classrooms -> pick the remembered classroom -> GET /api/classrooms/:id
// -> one shared ctx (context.js) -> the shell with six sections. Overview, Students, Marks and
// Mentors are ours; Journeys and Assignments are loaded on first use from ./journeys.js and
// ./assignments.js (another module owner) and called as mod.mount(host, ctx, params).
// With no classroom: class teachers get the create flow, mentors an explanation.

import { el, gsap } from '../core/env.js';
import { call, requireRole } from '../core/session.js';
import { mountShell, bootPage, emptyState, errorState, modal, toast } from '../app/ui.js';
import { motionOK } from '../app/motion.js';
import { createContext } from './context.js';
import { icon } from './util.js';
import { mountOverview } from './overview.js';
import { mountRoster } from './roster.js';
import { mountMarks } from './marks.js';
import { mountMentors } from './mentors.js';
import { openStudentDrawer } from './student.js';
import { renderCreate } from './create.js';

const STORE_KEY = 'studypath:classroom';

const NAV = [
  { id: 'overview', label: 'Overview', icon: 'home' },
  { id: 'roster', label: 'Students', icon: 'users' },
  { id: 'marks', label: 'Marks', icon: 'chart' },
  { id: 'journeys', label: 'Journeys', icon: 'path' },
  { id: 'assignments', label: 'Assignments', icon: 'clipboard' },
  { id: 'mentors', label: 'Mentors', icon: 'key' },
];

const OWN = { overview: mountOverview, roster: mountRoster, marks: mountMarks, mentors: mountMentors };
const LOADERS = {
  journeys: () => import('./journeys.js'),
  assignments: () => import('./assignments.js'),
};

function remembered() {
  try {
    return Number(localStorage.getItem(STORE_KEY)) || null;
  } catch {
    return null;
  }
}

function remember(id) {
  try {
    localStorage.setItem(STORE_KEY, String(id));
  } catch {
    // private mode: the first classroom is used next time
  }
}

/** Fade to black, then load the workspace again on the overview (used after a switch or a create). */
async function restart() {
  if (motionOK) {
    const curtain = document.querySelector('.app-curtain') || document.body.appendChild(el('div', { class: 'app-curtain', 'aria-hidden': 'true' }));
    await gsap.fromTo(curtain, { opacity: 0 }, { opacity: 1, duration: 0.45, ease: 'power2.inOut' });
  }
  window.history.replaceState(null, '', `${window.location.pathname}#overview`);
  window.location.reload();
}

function openCreateDialog(user) {
  let dialog = null;
  // Built before the dialog opens, so the dialog can focus the first field.
  const flow = renderCreate({
    user,
    compact: true,
    onCreated: (classroom) => {
      remember(classroom.id);
      if (dialog) dialog.close();
      restart();
    },
  });
  dialog = modal({ title: 'Create a classroom', kicker: 'New classroom', size: 'lg', content: flow });
}

/** The classroom switcher and the console link, placed in the shell bar. */
function headerExtras(shell, { user, classrooms, current, canCreate }) {
  const me = shell.header.querySelector('.shell__me');
  const items = [];

  if (user.role === 'teacher' || user.role === 'admin') {
    items.push(el('a', { class: 'cr-console', href: '/console', title: 'Batch prediction console' }, [
      icon('grid'), el('span', { class: 'cr-console__text', text: 'Batch console' }),
    ]));
  }

  if (current && (classrooms.length > 1 || canCreate)) {
    const menuId = 'classroom-menu';
    const button = el('button', {
      type: 'button', class: 'cr-switch', 'aria-expanded': 'false', 'aria-controls': menuId, 'aria-haspopup': 'true',
    }, [
      el('span', { class: 'mono cr-switch__kicker', text: 'Class' }),
      el('span', { class: 'cr-switch__name', text: current.name }),
      icon('chevron', { className: 'cr-switch__chev' }),
    ]);
    button.setAttribute('aria-label', `Classroom: ${current.name}. Switch classroom`);
    const options = classrooms.map((room) => {
      const option = el('button', { type: 'button', class: 'cr-switch__item' }, [
        el('span', { class: 'cr-switch__item-name', text: room.name }),
        el('span', { class: 'mono cr-switch__item-meta', text: `${room.scheme} · ${room.branch} · Sem ${room.semester}${room.my_role === 'mentor' ? ' · Mentor' : ''}` }),
      ]);
      if (room.id === current.id) option.setAttribute('aria-current', 'true');
      option.addEventListener('click', () => {
        close();
        if (room.id === current.id) return;
        remember(room.id);
        restart();
      });
      return el('li', {}, option);
    });
    if (canCreate) {
      const create = el('button', { type: 'button', class: 'cr-switch__item cr-switch__item--new' }, [icon('plus'), el('span', { text: 'New classroom' })]);
      create.addEventListener('click', () => {
        close();
        openCreateDialog(user);
      });
      options.push(el('li', {}, create));
    }
    const menu = el('ul', { class: 'cr-switch__menu', id: menuId, hidden: '' }, options);
    const wrap = el('div', { class: 'cr-switch-wrap' }, [button, menu]);

    function close({ focus = false } = {}) {
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (focus) button.focus();
    }
    function open() {
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      const first = menu.querySelector('[aria-current="true"]') || menu.querySelector('button');
      if (first) first.focus();
      if (motionOK) gsap.fromTo(menu, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: 0.35, ease: 'expo.out', clearProps: 'transform,opacity' });
    }
    button.addEventListener('click', () => (menu.hidden ? open() : close()));
    wrap.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) {
        event.stopPropagation();
        close({ focus: true });
      }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !menu.hidden) {
        const list = Array.from(menu.querySelectorAll('button'));
        const at = list.indexOf(document.activeElement);
        const next = event.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
        list[next].focus();
        event.preventDefault();
      }
    });
    document.addEventListener('click', (event) => {
      if (!wrap.contains(event.target)) close();
    });
    wrap.addEventListener('focusout', (event) => {
      if (event.relatedTarget && !wrap.contains(event.relatedTarget)) close();
    });
    items.unshift(wrap);
  } else if (current) {
    items.unshift(el('span', { class: 'cr-switch cr-switch--static' }, [
      el('span', { class: 'mono cr-switch__kicker', text: 'Class' }),
      el('span', { class: 'cr-switch__name', text: current.name }),
    ]));
  }
  me.prepend(...items);
}

function unavailable(label) {
  return emptyState({
    icon: 'spark',
    title: 'This section is not available yet',
    text: `${label} is still being built. Everything else in the workspace works.`,
  });
}

bootPage(async () => {
  const user = await requireRole(['teacher', 'admin', 'mentor']);
  const canCreate = user.role === 'teacher' || user.role === 'admin';

  // ----- which classrooms
  let classrooms;
  try {
    classrooms = (await call('/api/classrooms')).classrooms || [];
  } catch (error) {
    const shell = mountShell({ user, nav: [] });
    shell.show(el('div', { class: 'cr-solo' }, errorState(error, () => window.location.reload())));
    return;
  }

  if (!classrooms.length) {
    const shell = mountShell({ user, nav: [], backdrop: { formation: 'nebula', intensity: 0.3 } });
    headerExtras(shell, { user, classrooms, current: null, canCreate });
    if (canCreate) {
      shell.show(renderCreate({
        user,
        onCreated: (classroom) => {
          remember(classroom.id);
          restart();
        },
      }));
    } else {
      shell.show(el('div', { class: 'cr-solo' }, emptyState({
        icon: 'users',
        title: 'You have not been added to a classroom yet',
        text: 'A class teacher adds you as a mentor. Ask them to add your username, then sign in again or reload this page.',
        action: { label: 'Reload', onClick: () => window.location.reload() },
      })));
    }
    return;
  }

  const wanted = remembered();
  const chosen = classrooms.find((room) => room.id === wanted) || classrooms[0];

  // ----- the chosen classroom
  let detail;
  try {
    detail = await call(`/api/classrooms/${chosen.id}`);
  } catch (error) {
    if (error.status === 404 && wanted) {
      // The remembered classroom is gone (deleted, or no longer ours): start over with the first one.
      try {
        localStorage.removeItem(STORE_KEY);
      } catch {
        // ignore
      }
      window.location.reload();
      return;
    }
    const shell = mountShell({ user, nav: [] });
    shell.show(el('div', { class: 'cr-solo' }, errorState(error, () => window.location.reload())));
    return;
  }
  remember(chosen.id);

  const ctx = createContext({ user, classroom: detail.classroom, summary: detail.summary, classrooms });
  const nav = NAV.filter((item) => item.id !== 'mentors' || ctx.isClassTeacher);
  document.title = `${ctx.classroom.name} · StudyPath AI`;

  let active = null; // { id, api }
  let pendingParams = null;
  let shell = null;

  async function mountSection(id) {
    const params = pendingParams || {};
    pendingParams = null;
    ctx.params = params;
    if (active && active.api && typeof active.api.destroy === 'function') {
      try {
        active.api.destroy();
      } catch (error) {
        console.error('[classroom] section destroy failed:', error);
      }
    }
    active = { id, api: null };
    const host = el('section', { class: `cr-section cr-section--${id}`, 'data-section': id });

    if (OWN[id]) {
      active.api = OWN[id](host, ctx, params) || null;
      return host;
    }

    const label = (nav.find((item) => item.id === id) || {}).label || 'This section';
    let mod;
    try {
      mod = await LOADERS[id]();
    } catch (error) {
      console.warn(`[classroom] ${id} module is not available:`, error && error.message);
      host.append(unavailable(label));
      return host;
    }
    try {
      if (!mod || typeof mod.mount !== 'function') throw new Error('no mount()');
      active.api = (await mod.mount(host, ctx, params)) || null;
    } catch (error) {
      console.error(`[classroom] ${id} failed to start:`, error);
      host.replaceChildren(errorState(Object.assign(new Error('This section did not start. Reload the page to try again.'), { status: 500 }), () => window.location.reload()));
    }
    return host;
  }

  ctx.navigate = (id, params = {}) => {
    if (!nav.some((item) => item.id === id)) return;
    pendingParams = params || {};
    if (shell.current === id) {
      // Same section with new params: build it again.
      mountSection(id).then((node) => shell.show(node, { focus: true }));
    } else shell.navigate(id);
  };
  ctx.openStudent = (studentId) => openStudentDrawer(ctx, studentId);

  shell = mountShell({
    user,
    nav,
    backdrop: { formation: 'nebula', intensity: 0.2 },
    onNavigate: (id) => mountSection(id),
  });
  headerExtras(shell, { user, classrooms, current: ctx.classroom, canCreate });

  // A refresh after the class was deleted elsewhere: say so once.
  ctx.on('classroom:changed', () => {
    document.title = `${ctx.classroom.name} · StudyPath AI`;
    const name = shell.header.querySelector('.cr-switch__name');
    if (name) name.textContent = ctx.classroom.name;
  });

  window.addEventListener('unhandledrejection', (event) => {
    const error = event.reason;
    if (error && error.status === 401) {
      toast('Your session has ended. Sign in again to carry on.', { kind: 'error' });
      event.preventDefault();
    }
  });
});
