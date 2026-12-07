// The student's data, fetched once and shared by every section. A section asks for what it needs;
// a second ask while the first is on its way gets the same request. Writes (a finished step, an
// assignment ticked) put the server's answer back here so every section sees it.

import { call } from '../core/session.js';

const cache = new Map();
const inflight = new Map();
const listeners = new Map();

function emit(key) {
  for (const fn of listeners.get(key) || []) {
    try {
      fn(cache.get(key));
    } catch (error) {
      console.error('[store] listener failed:', error);
    }
  }
}

function load(key, path, { fresh = false } = {}) {
  if (!fresh && cache.has(key)) return Promise.resolve(cache.get(key));
  if (inflight.has(key)) return inflight.get(key);
  const request = call(path).then(
    (data) => {
      inflight.delete(key);
      cache.set(key, data);
      emit(key);
      return data;
    },
    (error) => {
      inflight.delete(key);
      throw error;
    },
  );
  inflight.set(key, request);
  return request;
}

export const store = {
  profile: (options) => load('profile', '/api/me', options),
  journeys: (options) => load('journeys', '/api/me/journeys', options),
  assignments: (options) => load('assignments', '/api/me/assignments', options),

  /** Subject maxima (cie_max, see_max) by code, from the catalogue of the student's scheme and branch. */
  maxima(classroom) {
    if (!classroom || !classroom.scheme || !classroom.branch) return Promise.resolve(new Map());
    const query = new URLSearchParams({ scheme: String(classroom.scheme), branch: String(classroom.branch) });
    return load('catalogue', `/api/catalogue/subjects?${query}`).then((data) => {
      const map = new Map();
      for (const subject of (data && data.subjects) || []) map.set(subject.code, subject);
      return map;
    });
  },

  peek: (key) => cache.get(key),

  set(key, value) {
    cache.set(key, value);
    emit(key);
  },

  /** Replace one journey (the answer of POST /steps/:id/complete). */
  putJourney(journey) {
    const data = cache.get('journeys');
    if (!data || !journey) return;
    const journeys = data.journeys.map((j) => (j.id === journey.id ? journey : j));
    if (!journeys.some((j) => j.id === journey.id)) journeys.push(journey);
    this.set('journeys', { ...data, journeys });
  },

  /** Replace one assignment. */
  putAssignment(assignment) {
    const data = cache.get('assignments');
    if (!data || !assignment) return;
    this.set('assignments', { ...data, assignments: data.assignments.map((a) => (a.id === assignment.id ? assignment : a)) });
  },

  on(key, fn) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => listeners.get(key).delete(fn);
  },

  /** What the next visit to the journey section should open: { journeyId, stepId }. */
  intent: null,
};
