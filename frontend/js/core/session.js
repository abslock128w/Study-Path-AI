// Signed-in API client shared by the login, join, student and classroom pages.
// It keeps the CSRF token fresh, sends it on every unsafe request, and turns
// error answers into Error objects with .status, .code and .fields.

let csrfToken = '';
let currentUser = null;

/**
 * call('/api/me')
 * call('/api/journeys/7', { method: 'PATCH', json: { title: 'New title' } })
 * call('/api/classrooms/1/marks/import', { method: 'POST', form: formData })
 */
export async function call(path, { method = 'GET', json, form } = {}) {
  const options = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (method !== 'GET') {
    if (!csrfToken) await loadSession();
    options.headers['X-CSRF-Token'] = csrfToken;
  }
  if (json !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(json);
  }
  if (form) options.body = form;

  const response = await fetch(path, options);
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (data && data.csrf_token) csrfToken = data.csrf_token;
  if (!response.ok || data === null) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      (response.status === 429
        ? 'Too many attempts. Wait a minute and try again.'
        : `The server answered with an error (${response.status}).`);
    const error = new Error(message);
    error.status = response.status;
    error.code = data && data.code;
    error.fields = (data && data.fields) || null;
    error.details = data;
    throw error;
  }
  return data;
}

/** Ask the server who is signed in. Also refreshes the CSRF token. */
export async function loadSession() {
  const response = await fetch('/api/auth/session', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  const data = await response.json();
  csrfToken = data.csrf_token || '';
  currentUser = data.authenticated ? data.user : null;
  return currentUser;
}

export const user = () => currentUser;

export async function login(username, password) {
  const data = await call('/api/auth/login', { method: 'POST', json: { username, password } });
  currentUser = data.user;
  return currentUser;
}

/** `invite` is the personal code a teacher hands out after resetting a student's access. */
export async function join(joinCode, usn, password, invite = '') {
  const json = { join_code: joinCode, usn, password };
  if (invite) json.invite = invite;
  const data = await call('/api/auth/join', { method: 'POST', json });
  currentUser = data.user;
  return currentUser;
}

export async function logout() {
  try {
    await call('/api/auth/logout', { method: 'POST' });
  } finally {
    currentUser = null;
  }
}

/**
 * Page guard. Resolves with the signed-in user when their role is allowed;
 * otherwise sends the browser to the right place and never resolves.
 *   const me = await requireRole(['student']);
 */
export async function requireRole(roles) {
  let who = null;
  try {
    who = await loadSession();
  } catch {
    who = null;
  }
  if (who && roles.includes(who.role)) return who;
  window.location.replace(who ? who.home || '/' : `/login?next=${encodeURIComponent(window.location.pathname)}`);
  return new Promise(() => {});
}

/** Only same-site paths are accepted as a place to go after signing in. */
export function safeNext(fallback) {
  const next = new URLSearchParams(window.location.search).get('next');
  return next && /^\/(?!\/)[\w\-./]*$/.test(next) ? next : fallback;
}
