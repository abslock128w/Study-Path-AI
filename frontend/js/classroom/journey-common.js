// Shared pieces of the journey builder and the assignments section (staff workspace, /classroom).
// Limits, labels, the API calls they use, safe links, icons and the compact step-dot row.
// Server strings only ever become text (el(..., { text }) / textContent), never markup.

import { call } from '../core/session.js';
import { el, icon, areaLabel, AREA_LABEL, STEP_KIND_LABEL, plural, segmented } from '../app/ui.js';

// ---------- Limits (docs/classroom-api.md, section 4) ----------

export const LIMITS = {
  title: 160,
  description: 2000,
  url: 500,
  label: 120,
  minSteps: 1,
  maxSteps: 20, // the API accepts 30; the workspace keeps journeys short on purpose
  fileBytes: 4 * 1024 * 1024,
};

export const FILE_TYPES = ['.pdf', '.docx', '.pptx', '.xlsx', '.txt', '.csv', '.png', '.jpg', '.jpeg'];
export const FILE_TYPES_TEXT = 'PDF, Word, PowerPoint, Excel, text, CSV, PNG or JPG';

export const KINDS = ['read', 'watch', 'practice', 'paper', 'assignment', 'quiz', 'meet'];

export const KIND_LABEL = { ...STEP_KIND_LABEL };

export const KIND_HINT = {
  read: 'Notes, a chapter or an article',
  watch: 'A video or a lecture',
  practice: 'Problems to work through',
  paper: 'A question paper to solve',
  assignment: 'Work to hand in',
  quiz: 'A short test',
  meet: 'A talk with you, no link needed',
};

export const AREAS = Object.keys(AREA_LABEL);

/** Area labels, with the template labels taking over once they are known. */
const areaNames = { ...AREA_LABEL };
export function rememberAreaLabels(templates) {
  for (const t of templates || []) if (t && t.area && t.label) areaNames[t.area] = t.label;
}
export const areaName = (area) => (area ? areaNames[area] || areaLabel(area) : 'No area');

// ---------- Links ----------

const HTTP_URL = /^https?:\/\/[^\s/$.?#][^\s]*$/i;
// Printable ASCII only: no spaces, control or invisible characters, no non-Latin letters.
const PRINTABLE_ASCII = /^[\x21-\x7E]+$/;

/** The message for a link the API would refuse (one wording everywhere). */
export const URL_MESSAGE = 'Use a full web address that starts with http:// or https:// and has no spaces or special characters.';

/** The trimmed URL when it is an http(s) link the API would accept, otherwise null. */
export function safeUrl(value) {
  const text = String(value || '').trim();
  if (!text || text.length > LIMITS.url || !PRINTABLE_ASCII.test(text) || !HTTP_URL.test(text)) return null;
  try {
    const parsed = new URL(text);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? text : null;
  } catch {
    return null;
  }
}

/** The host name of a link, for a short label ("vtu.ac.in"). */
export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** An external link that opens in a new tab, or plain text when the URL is not http(s). */
export function externalLink(url, label, { className = 'jb-link' } = {}) {
  const safe = safeUrl(url);
  const text = label || (safe ? hostOf(safe) : String(url || ''));
  if (!safe) return el('span', { class: `${className} is-plain`, text });
  return el('a', { class: className, href: safe, target: '_blank', rel: 'noopener noreferrer' }, [
    el('span', { text }),
    jbIcon('external'),
    el('span', { class: 'sr-only', text: ' (opens in a new tab)' }),
  ]);
}

/** A same-site download link for a stored file. The id is a number, so the path is ours. */
export function fileLink(file, { className = 'jb-link' } = {}) {
  const id = Number(file && file.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  return el('a', { class: className, href: `/api/files/${id}`, download: '' }, [
    icon('file'),
    el('span', { text: (file && file.name) || 'Attached file' }),
  ]);
}

// ---------- Icons (ours; the kit's icon() for the rest) ----------

const SVG_NS = 'http://www.w3.org/2000/svg';
const PATHS = {
  grip: ['M9 6h.01', 'M15 6h.01', 'M9 12h.01', 'M15 12h.01', 'M9 18h.01', 'M15 18h.01'],
  up: ['M12 19V5', 'M6 11l6-6 6 6'],
  down: ['M12 5v14', 'M18 13l-6 6-6-6'],
  copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
  trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  play: ['M8 5.5l11 6.5-11 6.5z'],
  pencil: ['M4 20l4-1 11-11-3-3L5 16z', 'M14 6l3 3'],
  question: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4v.3', 'M12 16.5v.01'],
  flag: ['M5 21V4', 'M5 4h11l-2 4 2 4H5'],
  edit: ['M4 20h4L19 9l-4-4L4 16z'],
};

const KIND_ICON = { read: 'book', watch: 'play', practice: 'pencil', paper: 'file', assignment: 'clipboard', quiz: 'question', meet: 'users' };

export function jbIcon(name, { className = '' } = {}) {
  if (!PATHS[name]) return icon(name, { className });
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `icon ${name === 'grip' ? 'icon--grip ' : ''}${className}`.trim());
  for (const d of PATHS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export const kindIcon = (kind) => jbIcon(KIND_ICON[kind] || 'spark');

export function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  return node;
}

// ---------- Step dots ----------

/**
 * A compact row of dots for one student's place on a journey: done, current, locked.
 * Steps are completed in order, so `done` steps are done and the next one is current.
 * The row is one image for screen readers, with the full sentence as its name.
 */
export function stepDots({ done = 0, total = 0, name } = {}) {
  const finished = total > 0 && done >= total;
  const text = total === 0
    ? 'No steps yet'
    : finished
      ? `Finished all ${total} steps`
      : done === 0
        ? `Not started, on step 1 of ${total}`
        : `${done} of ${total} steps done, on step ${done + 1}`;
  const dots = Array.from({ length: total }, (_, i) => el('span', {
    class: 'jb-dot',
    data: { state: i < done ? 'done' : i === done ? 'current' : 'locked' },
  }));
  return el('span', { class: 'jb-dots', role: 'img', 'aria-label': name ? `${name}: ${text}` : text, title: text, data: { finished: String(finished) } }, dots);
}

/** "3 of 9" or "Finished" or "Not started". */
export function progressWords(done, total) {
  if (!total) return 'No steps';
  if (done >= total) return 'Finished';
  if (!done) return 'Not started';
  return `${done} of ${total}`;
}

export const studentsWord = (n) => plural(n, 'student');

// ---------- API ----------

export const api = {
  templates: () => call('/api/journey-templates'),
  journeys: (cid) => call(`/api/classrooms/${Number(cid)}/journeys`),
  journey: (jid) => call(`/api/journeys/${Number(jid)}`),
  createJourney: (cid, body) => call(`/api/classrooms/${Number(cid)}/journeys`, { method: 'POST', json: body }),
  patchJourney: (jid, body) => call(`/api/journeys/${Number(jid)}`, { method: 'PATCH', json: body }),
  putSteps: (jid, steps) => call(`/api/journeys/${Number(jid)}/steps`, { method: 'PUT', json: { steps } }),
  deleteJourney: (jid) => call(`/api/journeys/${Number(jid)}`, { method: 'DELETE' }),
  assign: (jid, body) => call(`/api/journeys/${Number(jid)}/assign`, { method: 'POST', json: body }),
  unassign: (jid, sid) => call(`/api/journeys/${Number(jid)}/assign/${Number(sid)}`, { method: 'DELETE' }),
  uploadFile: (cid, file, onProgress) => {
    const form = new FormData();
    form.append('file', file);
    return upload(`/api/classrooms/${Number(cid)}/files`, form, onProgress);
  },
  assignments: (cid) => call(`/api/classrooms/${Number(cid)}/assignments`),
  createAssignment: (cid, form, onProgress) => upload(`/api/classrooms/${Number(cid)}/assignments`, form, onProgress),
  patchAssignment: (aid, body) => call(`/api/assignments/${Number(aid)}`, { method: 'PATCH', json: body }),
  deleteAssignment: (aid) => call(`/api/assignments/${Number(aid)}`, { method: 'DELETE' }),
  mentors: (cid) => call(`/api/classrooms/${Number(cid)}/mentors`),
  subjects: (classroom) => call(`/api/catalogue/subjects?${new URLSearchParams({
    scheme: classroom.scheme, branch: classroom.branch, semester: String(classroom.semester),
  })}`),
};

/**
 * A multipart POST with upload progress (fetch has none). It sends the same CSRF header as
 * session.call() and turns error answers into the same Error shape (.status, .code, .fields).
 */
async function upload(path, form, onProgress) {
  let token = '';
  try {
    const session = await fetch('/api/auth/session', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((r) => r.json());
    token = session.csrf_token || '';
  } catch {
    // The request below will fail and say why.
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('X-CSRF-Token', token);
    if (onProgress) {
      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) onProgress(event.loaded / event.total);
      });
    }
    xhr.addEventListener('load', () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data) {
        resolve(data);
        return;
      }
      const fallback = xhr.status === 413
        ? 'The file is too large. The limit is 4 MB.'
        : xhr.status === 429
          ? 'Too many uploads. Wait a minute and try again.'
          : `The server answered with an error (${xhr.status}).`;
      const error = new Error((data && typeof data.error === 'string' && data.error) || fallback);
      error.status = xhr.status;
      error.code = (data && data.code) || (xhr.status === 413 ? 'file_too_large' : undefined);
      error.fields = (data && data.fields) || null;
      reject(error);
    });
    xhr.addEventListener('error', () => {
      const error = new Error('Could not reach the server. Check your connection and try again.');
      error.status = 0;
      reject(error);
    });
    xhr.send(form);
  });
}

// ---------- Small helpers ----------

/** A live region inside a section, for results that are not toasts (reorder, counts). */
export function liveRegion() {
  return el('p', { class: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' });
}

/** Say something through a live region (cleared first so the same words are read again). */
export function announce(region, text) {
  if (!region) return;
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = text;
  });
}

/** A section heading block in the kit's page-head style. */
export function sectionHead({ kicker, title, text, actions = [] }) {
  return el('header', { class: 'jb-head' }, [
    el('div', { class: 'jb-head__copy' }, [
      kicker ? el('p', { class: 'mono jb-head__kicker', text: kicker }) : null,
      el('h1', { class: 'display jb-head__title', tabindex: '-1', text: title }),
      text ? el('p', { class: 'jb-head__text', text }) : null,
    ]),
    actions.length ? el('div', { class: 'jb-head__actions' }, actions) : null,
  ]);
}

/** A button with an icon and a text label. */
export function button(label, { kind = 'ghost', iconName, size = 'sm', className = '', type = 'button', attrs = {} } = {}) {
  const cls = ['btn', size === 'sm' ? 'btn--sm' : '', kind === 'primary' ? 'btn--primary' : kind === 'danger' ? 'btn--danger' : 'btn--ghost', className]
    .filter(Boolean).join(' ');
  return el('button', { type, class: cls, ...attrs }, [
    iconName ? jbIcon(iconName) : null,
    el('span', { 'data-label': '', text: label }),
  ]);
}

/** An icon-only button with an accessible name and a tooltip. */
export function iconButton(iconName, label, { className = '' } = {}) {
  return el('button', { type: 'button', class: `jb-icon-btn ${className}`.trim(), 'aria-label': label, title: label }, jbIcon(iconName));
}

/** "Hm" in error messages: the field name part of "steps[3].resource_url". */
export function parseStepField(key) {
  const match = /^steps\[(\d+)\](?:\.(\w+))?$/.exec(String(key));
  return match ? { index: Number(match[1]) - 1, field: match[2] || null } : null;
}

/** Characters left, for a small counter next to a field. */
export function counter(control, max) {
  const node = el('span', { class: 'jb-count mono', 'aria-hidden': 'true' });
  const update = () => {
    const left = max - control.value.length;
    node.textContent = `${control.value.length} / ${max}`;
    node.dataset.near = String(left < Math.min(40, max * 0.1));
  };
  control.addEventListener('input', update);
  update();
  return { node, update };
}

/** Run promise-returning jobs with at most `limit` at a time. */
export function limited(limit) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= limit || !queue.length) return;
    active += 1;
    const { job, resolve, reject } = queue.shift();
    job().then(resolve, reject).finally(() => {
      active -= 1;
      next();
    });
  };
  return (job) => new Promise((resolve, reject) => {
    queue.push({ job, resolve, reject });
    next();
  });
}

/**
 * The kit's segmented control measures its thumb on the next frame, so one built while its
 * section is off screen (a tab not shown yet) has no thumb. This wraps it: call refresh()
 * once it is on screen and it is built again there, keeping the chosen value.
 */
export function attachedSegmented(options) {
  const holder = el('div', { class: 'jb-seg' });
  let current = null;
  let value = options.value;
  const build = () => {
    current = segmented({
      ...options,
      value,
      onChange: (next) => {
        value = next;
        if (options.onChange) options.onChange(next);
      },
    });
    holder.replaceChildren(current.node);
  };
  build();
  // Built while off screen (the workspace attaches a section after its hand-over)? Build it
  // again the first time it is actually on screen.
  if (typeof IntersectionObserver !== 'undefined') {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      build();
    });
    observer.observe(holder);
  }
  return {
    node: holder,
    refresh: build,
    get value() {
      return value;
    },
  };
}
