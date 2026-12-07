// Thin wrapper around fetch for the Flask API. Same origin only.

async function request(path, { method = 'GET', body, legacy } = {}) {
  const options = {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const parse = async (res) => {
    try {
      return await res.json();
    } catch {
      return null;
    }
  };

  let response = await fetch(path, options);
  let data = await parse(response);
  // Older builds of the backend exposed un-prefixed routes (and answered
  // unknown paths with the HTML page), so retry there when we get no JSON.
  if (legacy && (response.status === 404 || data === null)) {
    response = await fetch(legacy, options);
    data = await parse(response);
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
  health: () => request('/api/health', { legacy: '/health' }),
  model: () => request('/api/model', { legacy: '/model-info' }),
  predict: (student) => request('/api/predict', { method: 'POST', body: student, legacy: '/predict' }),
  simulate: (student) =>
    request('/api/simulate', { method: 'POST', body: student, legacy: '/simulate-improvement' }),
};
