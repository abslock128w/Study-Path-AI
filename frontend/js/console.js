// Teacher console: sign in, batch prediction, history.
// Everything from the server is written with textContent (see el()), and the
// CSV export neutralises spreadsheet formulas, because uploaded files are
// untrusted input.

import { gsap, reducedMotion, CLASSES, RISK_LABEL, countTo, el, formatInt, token, $, $$ } from './core/env.js';

const PAGE_SIZE = 50;
const HISTORY_PAGE = 25;
const RANK = { Low: 0, Average: 1, Good: 2, Excellent: 3, Error: 4 };

let csrfToken = '';

// ---------- API ----------

async function call(path, { method = 'GET', json, form } = {}) {
  const options = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (method !== 'GET') options.headers['X-CSRF-Token'] = csrfToken;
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
    const error = new Error((data && typeof data.error === 'string' && data.error) || `The server answered with an error (${response.status}).`);
    error.status = response.status;
    error.code = data && data.code;
    error.details = data;
    throw error;
  }
  return data;
}

// ---------- Views ----------

function setView(view, user) {
  document.body.dataset.view = view;
  $('#gate').hidden = view !== 'gate';
  $('#dash').hidden = view !== 'dash';
  $('#logoutBtn').hidden = view !== 'dash';
  const name = $('#userName');
  name.hidden = view !== 'dash';
  name.textContent = user ? user.username : '';

  if (reducedMotion) return;
  const root = view === 'gate' ? '#gate' : '#dash';
  gsap.fromTo(
    `${root} > *, ${root} .tile`,
    { opacity: 0, y: 34 },
    { opacity: 1, y: 0, duration: 1.1, ease: 'expo.out', stagger: 0.07, clearProps: 'transform' },
  );
}

function showError(node, message) {
  node.hidden = !message;
  node.textContent = message || '';
}

// ---------- Sign in / out ----------

function initAuth() {
  const form = $('#loginForm');
  const button = $('#loginBtn');
  const errorBox = $('#loginError');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const username = form.username.value.trim();
    const password = form.password.value;
    if (!username || !password) {
      showError(errorBox, 'Enter both a username and a password.');
      return;
    }
    button.classList.add('is-busy');
    showError(errorBox, '');
    try {
      const session = await call('/api/auth/login', { method: 'POST', json: { username, password } });
      form.reset();
      await enterDashboard(session.user);
    } catch (error) {
      form.password.value = '';
      showError(
        errorBox,
        error.status === 429 ? 'Too many attempts. Wait a minute before trying again.' : error.message,
      );
      form.classList.remove('is-shaking');
      void form.offsetWidth; // restart the animation
      form.classList.add('is-shaking');
      form.password.focus();
    } finally {
      button.classList.remove('is-busy');
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    try {
      await call('/api/auth/logout', { method: 'POST' });
    } catch {
      // Even if the request fails we leave the dashboard.
    }
    await refreshSession();
    clearBatch();
    setView('gate');
  });
}

async function refreshSession() {
  const session = await call('/api/auth/session');
  csrfToken = session.csrf_token || csrfToken;
  return session;
}

/** Any teacher-only call can discover the session expired. */
function handleAuthLoss(error) {
  if (error.status === 401) {
    clearBatch();
    setView('gate');
    showError($('#loginError'), 'Your session ended. Please sign in again.');
    return true;
  }
  return false;
}

// ---------- Overview ----------

function renderStack(node, counts, order) {
  const total = order.reduce((sum, name) => sum + (counts[name] || 0), 0) || 1;
  node.replaceChildren(...order.map((name) => el('i', { data: { class: name }, vars: { '--w': '0%' } })));
  requestAnimationFrame(() => {
    $$('i', node).forEach((bar, i) => bar.style.setProperty('--w', `${((counts[order[i]] || 0) / total) * 100}%`));
  });
}

async function loadOverview() {
  try {
    const stats = await call('/api/stats');
    countTo($('#ovTotal'), stats.total_predictions || 0, { format: formatInt });
    countTo($('#ovConfidence'), stats.average_confidence || 0, { decimals: 1 });
    const byClass = stats.by_class || {};
    renderStack($('#ovStack'), byClass, CLASSES);
    $('#ovLegend').replaceChildren(
      ...CLASSES.map((name) => el('li', { vars: { '--c': token(`--${name.toLowerCase()}`) }, text: `${name} ${formatInt(byClass[name] || 0)}` })),
    );
    const daily = stats.daily || [];
    const peak = Math.max(1, ...daily.map((day) => day.count));
    $('#ovSpark').replaceChildren(
      ...daily.map((day) =>
        el('i', {
          class: day.count ? 'has-data' : '',
          title: `${day.date}: ${day.count}`,
          vars: { '--h': `${(day.count / peak) * 100}%` },
        }),
      ),
    );
  } catch (error) {
    handleAuthLoss(error);
  }
}

// ---------- Batch ----------

const batch = { rows: [], filter: 'all', query: '', sort: 'rank', descending: false, page: 0 };

function clearBatch() {
  batch.rows = [];
  $('#results').hidden = true;
  $('#batchBody').replaceChildren();
}

function visibleRows() {
  const query = batch.query.toLowerCase();
  const rows = batch.rows.filter(
    (row) =>
      (batch.filter === 'all' || row.prediction === batch.filter) &&
      (!query || `${row.name} ${row.usn}`.toLowerCase().includes(query)),
  );
  const direction = batch.descending ? -1 : 1;
  rows.sort((a, b) => {
    const diff =
      batch.sort === 'confidence'
        ? (a.confidence ?? -1) - (b.confidence ?? -1)
        : (RANK[a.prediction] ?? 9) - (RANK[b.prediction] ?? 9) || (b.confidence ?? 0) - (a.confidence ?? 0);
    return diff * direction || a.row - b.row;
  });
  return rows;
}

function outcomePill(prediction) {
  const known = CLASSES.includes(prediction);
  return el('span', {
    class: 'pill',
    vars: known ? { '--c': token(`--${prediction.toLowerCase()}`) } : {},
    text: known ? `${prediction} · ${RISK_LABEL[prediction]}` : 'Invalid row',
  });
}

function pager(node, { page, pages, total, label, onChange }) {
  node.replaceChildren(
    el('span', { text: `${formatInt(total)} ${label} · page ${pages ? page + 1 : 0} of ${pages}` }),
    el('div', {}, [
      el('button', { type: 'button', text: '← Prev', ...(page <= 0 ? { disabled: '' } : {}) }),
      el('button', { type: 'button', text: 'Next →', ...(page >= pages - 1 ? { disabled: '' } : {}) }),
    ]),
  );
  const [previous, next] = $$('button', node);
  previous.addEventListener('click', () => onChange(page - 1));
  next.addEventListener('click', () => onChange(page + 1));
}

function renderBatchTable() {
  const rows = visibleRows();
  const pages = Math.ceil(rows.length / PAGE_SIZE);
  batch.page = Math.min(batch.page, Math.max(0, pages - 1));
  const slice = rows.slice(batch.page * PAGE_SIZE, (batch.page + 1) * PAGE_SIZE);
  const body = $('#batchBody');

  body.replaceChildren(
    ...(slice.length
      ? slice.map((row) =>
          el('tr', {}, [
            el('td', { text: row.name }),
            el('td', { class: 'num', text: row.usn }),
            el('td', {}, [outcomePill(row.prediction)]),
            el('td', { class: 'num', text: row.confidence === null || row.confidence === undefined ? '—' : `${Math.round(row.confidence)}%` }),
            el('td', { class: 'reason', text: (row.top_reasons || [])[0] || '—' }),
          ]),
        )
      : [el('tr', { class: 'empty-row' }, [el('td', { colspan: '5', text: 'No students match this filter.' })])]),
  );

  pager($('#batchPager'), {
    page: batch.page,
    pages,
    total: rows.length,
    label: 'students',
    onChange: (page) => {
      batch.page = page;
      renderBatchTable();
    },
  });

  if (!reducedMotion) gsap.fromTo($$('tr', body), { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out', stagger: 0.012, clearProps: 'transform' });
}

function renderBatch(data) {
  batch.rows = data.results || [];
  batch.page = 0;
  const summary = data.summary || {};
  const tiles = [
    ['Students', summary.total_students, null],
    ['Low', summary.low, '--low'],
    ['Average', summary.average, '--average'],
    ['Good', summary.good, '--good'],
    ['Excellent', summary.excellent, '--excellent'],
    ['Invalid rows', summary.invalid, null],
    ['Avg confidence', summary.average_confidence, null],
  ];
  $('#summary').replaceChildren(
    ...tiles.map(([label, value, colour]) =>
      el('div', {}, [
        el('span', { class: 'mono', text: label }),
        el('b', { vars: colour ? { '--c': token(colour) } : {}, text: '0' }),
      ]),
    ),
  );
  $$('#summary b').forEach((node, i) => {
    const value = Number(tiles[i][1]) || 0;
    const isPercent = tiles[i][0] === 'Avg confidence';
    countTo(node, value, { format: (v) => (isPercent ? `${v.toFixed(1)}%` : formatInt(v)) });
  });

  renderStack(
    $('#batchStack'),
    { Low: summary.low, Average: summary.average, Good: summary.good, Excellent: summary.excellent, Error: summary.invalid },
    [...CLASSES, 'Error'],
  );
  $('#results').hidden = false;
  renderBatchTable();
  $('#results').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
}

/** Quote a CSV cell and stop spreadsheet apps from running it as a formula. */
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv() {
  const header = ['row', 'name', 'usn', 'department', 'semester', 'prediction', 'risk_level', 'confidence', 'top_reasons', 'learning_path'];
  const lines = [header.join(',')];
  for (const row of visibleRows()) {
    lines.push(
      [
        row.row, row.name, row.usn, row.department, row.semester, row.prediction, row.risk_level,
        row.confidence ?? '', (row.top_reasons || []).join(' | '), (row.learning_path || []).join(' | '),
      ].map(csvCell).join(','),
    );
  }
  const url = URL.createObjectURL(new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
  const link = el('a', { href: url, download: 'studypath-batch-predictions.csv' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function initBatch() {
  const drop = $('#drop');
  const input = $('#fileInput');
  const title = $('#dropTitle');
  const errorBox = $('#batchError');
  const idleTitle = title.textContent;

  async function upload(file) {
    showError(errorBox, '');
    if (!/\.(csv|xlsx)$/i.test(file.name)) {
      showError(errorBox, 'Only .csv and .xlsx files are supported.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showError(errorBox, 'That file is larger than 5 MB.');
      return;
    }
    drop.classList.add('is-busy');
    title.textContent = `Reading ${file.name}`;
    const started = performance.now();
    try {
      const form = new FormData();
      form.append('file', file);
      const data = await call('/api/batch', { method: 'POST', form });
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      title.textContent = `${formatInt((data.summary || {}).total_students || 0)} students scored in ${seconds}s. Drop another file to replace.`;
      renderBatch(data);
    } catch (error) {
      title.textContent = idleTitle;
      if (handleAuthLoss(error)) return;
      const missing = error.details && error.details.missing_columns;
      showError(errorBox, missing ? `${error.message} Missing: ${missing.join(', ')}.` : error.message);
    } finally {
      drop.classList.remove('is-busy');
      input.value = '';
    }
  }

  input.addEventListener('change', () => {
    if (input.files && input.files[0]) upload(input.files[0]);
  });
  for (const type of ['dragenter', 'dragover']) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.add('is-over');
    });
  }
  for (const type of ['dragleave', 'drop']) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.remove('is-over');
    });
  }
  drop.addEventListener('drop', (event) => {
    const file = event.dataTransfer && event.dataTransfer.files[0];
    if (file) upload(file);
  });

  $$('#filters .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $$('#filters .chip').forEach((other) => other.classList.toggle('is-active', other === chip));
      batch.filter = chip.dataset.filter;
      batch.page = 0;
      renderBatchTable();
    });
  });

  let timer = 0;
  $('#search').addEventListener('input', (event) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      batch.query = event.target.value.trim();
      batch.page = 0;
      renderBatchTable();
    }, 160);
  });

  $$('#batchTable [data-sort]').forEach((button) => {
    button.addEventListener('click', () => {
      batch.descending = batch.sort === button.dataset.sort ? !batch.descending : false;
      batch.sort = button.dataset.sort;
      renderBatchTable();
    });
  });

  $('#downloadBtn').addEventListener('click', downloadCsv);
}

// ---------- History ----------

async function loadHistory(page = 0) {
  const body = $('#historyBody');
  try {
    const data = await call(`/api/history?limit=${HISTORY_PAGE}&offset=${page * HISTORY_PAGE}`);
    const items = data.items || [];
    const when = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    body.replaceChildren(
      ...(items.length
        ? items.map((item) => {
            const date = new Date(item.created_at);
            return el('tr', {}, [
              el('td', { class: 'num', text: Number.isNaN(date.getTime()) ? String(item.created_at || '') : when.format(date) }),
              el('td', {}, [outcomePill(item.prediction)]),
              el('td', { class: 'num', text: item.confidence === null || item.confidence === undefined ? '—' : `${Math.round(item.confidence)}%` }),
              el('td', { class: 'num', text: `${item.attendance}%` }),
              el('td', { class: 'num', text: `${item.previous_marks}%` }),
              el('td', { class: 'num', text: String(item.study_hours) }),
              el('td', { class: 'num', text: String(item.backlogs) }),
              el('td', { text: item.weak_subject }),
            ]);
          })
        : [el('tr', { class: 'empty-row' }, [el('td', { colspan: '8', text: 'No predictions saved yet. Run one from the public site.' })])]),
    );
    pager($('#historyPager'), {
      page,
      pages: Math.ceil((data.total || 0) / HISTORY_PAGE),
      total: data.total || 0,
      label: 'predictions',
      onChange: loadHistory,
    });
  } catch (error) {
    if (handleAuthLoss(error)) return;
    body.replaceChildren(el('tr', { class: 'empty-row' }, [el('td', { colspan: '8', text: error.message })]));
  }
}

// ---------- Backdrop ----------

/** The same particle cohort as the public site, kept dim behind the console. */
async function initBackdrop() {
  try {
    const [meta, buffer, module] = await Promise.all([
      fetch('assets/data/cohort.json').then((r) => r.json()),
      fetch('assets/data/cohort.bin').then((r) => r.arrayBuffer()),
      import('./gl/cohort-field.js'),
    ]);
    const field = module.createCohortField($('#field'), {
      data: new Uint8Array(buffer),
      stride: meta.stride || 7,
      count: meta.count,
      colors: {
        low: token('--low'), average: token('--average'), good: token('--good'),
        excellent: token('--excellent'), neutral: token('--neutral'), focus: '#ffffff',
      },
      maxDpr: 1.5,
      reducedMotion,
    });
    field.setProgress(0);
    field.setColorMix(1);
    field.setIntensity(0.42);
    field.setOffset(0.34, 0);
    field.start();
    return field;
  } catch (error) {
    console.warn('[console] backdrop unavailable:', error);
    return null;
  }
}

// ---------- Boot ----------

async function enterDashboard(user) {
  setView('dash', user);
  await Promise.all([loadOverview(), loadHistory(0)]);
}

async function boot() {
  initAuth();
  initBatch();
  initBackdrop();
  try {
    const session = await refreshSession();
    if (session.authenticated) await enterDashboard(session.user);
    else setView('gate');
  } catch (error) {
    setView('gate');
    showError($('#loginError'), 'The server could not be reached. Is Flask running?');
  }
}

boot();
