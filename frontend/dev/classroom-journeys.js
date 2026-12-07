// Dev harness: builds a ctx like the staff workspace's from the real API and mounts the
// Journeys and Assignments sections into a kit shell. Served only with STUDYPATH_DEV_PAGES=1
// (or by a local dev proxy). Every ctx call is logged on window.__harness.events.

import { loadSession, call } from '../js/core/session.js';
import { mountShell, toast, el } from '../js/app/ui.js';

const events = [];
window.__harness = { events, ready: false };

const query = new URLSearchParams(window.location.search);
const me = await loadSession();
if (!me) {
  document.body.append(el('p', { class: 'cr-solo', text: 'Sign in at /login first, then reload.' }));
  throw new Error('not signed in');
}

const { classrooms } = await call('/api/classrooms');
const wanted = Number(query.get('classroom')) || (classrooms[0] && classrooms[0].id);
const detail = await call(`/api/classrooms/${wanted}`);

const handlers = new Map();
let cache = null;
const loadStudents = () => call(`/api/classrooms/${wanted}/students`).then((d) => d.students || []);
const ctx = {
  user: me,
  classroom: detail.classroom,
  summary: detail.summary,
  classrooms,
  isClassTeacher: detail.classroom.my_role === 'class_teacher' || me.role === 'admin',
  isMentor: detail.classroom.my_role === 'mentor',
  params: {},
  students() {
    if (!cache) cache = loadStudents();
    return cache;
  },
  async refreshStudents() {
    cache = loadStudents();
    const list = await cache;
    ctx.emit('students:changed', list);
    return list;
  },
  openStudent(id) {
    events.push({ type: 'openStudent', id });
    toast(`Harness: openStudent(${id})`);
  },
  navigate(section, params) {
    events.push({ type: 'navigate', section, params });
  },
  on(event, handler) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event).add(handler);
    return () => handlers.get(event).delete(handler);
  },
  emit(event, payload) {
    events.push({ type: 'emit', event, payload: payload && payload.source ? payload : undefined });
    for (const handler of Array.from(handlers.get(event) || [])) handler(payload);
  },
};
window.__harness.ctx = ctx;

const assignTo = (query.get('assignTo') || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
const loaders = { journeys: () => import('../js/classroom/journeys.js'), assignments: () => import('../js/classroom/assignments.js') };
let active = null;
let firstParams = assignTo.length ? { assignTo } : {};

mountShell({
  user: me,
  nav: [{ id: 'journeys', label: 'Journeys', icon: 'path' }, { id: 'assignments', label: 'Assignments', icon: 'clipboard' }],
  onNavigate: async (id) => {
    if (active && active.destroy) active.destroy();
    ctx.params = firstParams;
    firstParams = {};
    const host = el('section', { class: 'cr-section', data: { section: id } });
    const mod = await loaders[id]();
    active = mod.mount(host, ctx, ctx.params);
    window.__harness.section = active;
    window.__harness.ready = true;
    return host;
  },
});
