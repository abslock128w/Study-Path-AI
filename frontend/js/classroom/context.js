// The one ctx object every workspace section receives (ours and the Journeys / Assignments
// modules). See the interface in main.js and the final report:
//
//   ctx.user                  the signed-in User
//   ctx.classroom             the selected classroom (GET /api/classrooms/:id -> classroom), kept up to date in place
//   ctx.summary               its summary (same answer), kept up to date in place by refreshClassroom()
//   ctx.classrooms            every classroom the user can open (GET /api/classrooms)
//   ctx.isClassTeacher        true for the class teacher (teacher or admin who owns it)
//   ctx.isMentor              true when the user is a mentor of this classroom
//   ctx.params                the params of the latest navigate() into the current section ({} if none)
//   ctx.students()            Promise<StudentSummary[]> (cached; a mentor's mentees for a mentor)
//   ctx.refreshStudents()     refetch, emit 'students:changed' with the new list, resolve with it
//   ctx.refreshClassroom()    refetch classroom + summary, emit 'classroom:changed'
//   ctx.openStudent(id)       open the student detail drawer
//   ctx.navigate(id, params)  go to a section with params
//   ctx.on(event, fn) -> off  ctx.emit(event, payload)
//   events: 'students:changed', 'journeys:changed', 'assignments:changed', 'marks:changed', 'classroom:changed'

import { call } from '../core/session.js';
import { learnAreaLabels } from './util.js';

export function createContext({ user, classroom, summary, classrooms }) {
  const handlers = new Map();
  let cache = null;
  learnAreaLabels(summary && summary.weak_areas);
  const base = `/api/classrooms/${classroom.id}`;

  function load() {
    const promise = call(`${base}/students`).then((data) => data.students || []);
    promise.catch(() => {
      if (cache === promise) cache = null; // a failed load is retried next time
    });
    return promise;
  }

  function on(event, handler) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event).add(handler);
    return () => off(event, handler);
  }

  function off(event, handler) {
    const set = handlers.get(event);
    if (set) set.delete(handler);
  }

  function emit(event, payload) {
    const set = handlers.get(event);
    if (!set) return;
    for (const handler of Array.from(set)) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`[classroom] a '${event}' handler failed:`, error);
      }
    }
  }

  const isMentor = classroom.my_role === 'mentor';
  const ctx = {
    user,
    classroom,
    summary,
    classrooms,
    isClassTeacher: !isMentor && (classroom.my_role === 'class_teacher' || (user && user.role === 'admin')),
    isMentor,
    params: {},
    students() {
      if (!cache) cache = load();
      return cache;
    },
    async refreshStudents() {
      const promise = load();
      cache = promise;
      const list = await promise;
      emit('students:changed', list);
      return list;
    },
    async refreshClassroom() {
      const data = await call(base);
      Object.assign(ctx.classroom, data.classroom);
      ctx.summary = data.summary;
      learnAreaLabels(data.summary && data.summary.weak_areas);
      emit('classroom:changed', ctx.classroom);
      return data;
    },
    openStudent() {},
    navigate() {},
    on,
    off,
    emit,
  };
  return ctx;
}
