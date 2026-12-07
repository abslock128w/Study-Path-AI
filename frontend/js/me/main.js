// The student app (/me): Today, Marks, Focus, Journey, Assignments and Account in one page.
// Sections live in the URL hash; each one is built fresh when it is opened, from data the store
// has already fetched (so switching is instant after the first visit).

import { requireRole } from '../core/session.js';
import { mountShell, bootPage } from '../app/ui.js';
import { store } from './store.js';
import { renderToday } from './today.js';
import { renderMarks } from './marks.js';
import { renderFocus } from './focus.js';
import { renderJourney } from './journey.js';
import { renderAssignments } from './assignments.js';
import { renderAccount } from './account.js';

const SECTIONS = {
  today: renderToday,
  marks: renderMarks,
  focus: renderFocus,
  journey: renderJourney,
  assignments: renderAssignments,
  account: renderAccount,
};

const NAV = [
  { id: 'today', label: 'Today', icon: 'home' },
  { id: 'marks', label: 'Marks', icon: 'chart' },
  { id: 'focus', label: 'Focus', icon: 'spark' },
  { id: 'journey', label: 'Journey', icon: 'path' },
  { id: 'assignments', label: 'Assignments', icon: 'clipboard' },
  { id: 'account', label: 'Account', icon: 'settings' },
];

bootPage(async () => {
  const me = await requireRole(['student']);

  // Start all three requests at once; the first section usually needs them anyway.
  // Failures are shown by the section that needs the data (with a retry), not here.
  store.profile().catch(() => {});
  store.journeys().catch(() => {});
  store.assignments().catch(() => {});

  let shell = null;
  let active = null;
  const ctx = {
    user: me,
    get shell() {
      return shell;
    },
    go(id) {
      if (shell) shell.navigate(id);
      else window.location.hash = id;
    },
  };

  shell = mountShell({
    user: me,
    nav: NAV,
    backdrop: { formation: 'nebula', intensity: 0.2 },
    onNavigate: (id) => {
      if (active && active.destroy) active.destroy();
      active = (SECTIONS[id] || SECTIONS.today)(ctx);
      return active.node;
    },
  });
  document.body.classList.add('me-ready');

  // The badge on Assignments counts what is still to do.
  const badge = (data) => {
    const open = ((data && data.assignments) || []).filter((a) => !a.done).length;
    shell.setBadge('assignments', open);
  };
  store.on('assignments', badge);
  const cached = store.peek('assignments');
  if (cached) badge(cached);
});
