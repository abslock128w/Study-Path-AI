// Thin wrapper around fetch for the Flask API. Same origin only.

async function request(path, { method = 'GET', body } = {}) {
  const options = {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  // One request, never an automatic retry: a repeated POST would save the same
  // prediction twice.
  const response = await fetch(path, options);
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok || data === null) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      (response.status === 429
        ? 'Too many requests. Give it a few seconds and try again.'
        : `The server answered with an error (${response.status}).`);
    const error = new Error(message);
    error.status = response.status;
    error.code = data && data.code;
    error.fields = data && data.fields;
    throw error;
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),
  model: () => request('/api/model'),
  predict: (student) => request('/api/predict', { method: 'POST', body: student }),
  simulate: (student) => request('/api/simulate', { method: 'POST', body: student }),
};
