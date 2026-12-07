// Marks: every semester with its subjects, the semester averages as a trend that draws itself, the
// uncleared subjects called out, and filters by area and "not cleared only".
// Data: GET /api/me (profile.semesters, profile.backlogs). The maxima of CIE and SEE differ by
// subject and scheme; they come from the catalogue (GET /api/catalogue/subjects?scheme&branch),
// because the profile does not carry them. Without them a mark is shown on its own, never as "/50".

import { gsap, el } from '../core/env.js';
import { svgEl } from '../app/icons.js';
import {
  tag, when, skeleton, emptyState, motionOK, onFirstView, staggerIn, areaLabel, formatPercent, plural, icon,
} from '../app/ui.js';
import { store } from './store.js';
import { pageHead, toneFor, announce } from './util.js';

export function renderMarks() {
  const body = el('div', { class: 'mk__body' });
  const root = el('section', { class: 'mk' }, [
    pageHead({
      kicker: 'Marks',
      title: ['Every', el('em', { class: 'serif', text: 'semester.' })],
      text: 'Each subject you have taken, with your internal and exam marks.',
    }),
    body,
  ]);
  when(() => store.profile().then((profile) => {
    const classroom = profile && profile.student ? profile.student.classroom : null;
    return store.maxima(classroom).catch(() => new Map()).then((maxima) => [profile, maxima]);
  }), {
    into: body,
    loading: () => el('div', { class: 'mk__loading' }, [skeleton({ kind: 'cards', count: 2 }), skeleton({ kind: 'table', rows: 8 })]),
    isEmpty: ([profile]) => !profile || !Array.isArray(profile.semesters) || !profile.semesters.length,
    empty: () => emptyState({
      icon: 'chart',
      title: 'No marks yet',
      text: 'Your teacher has not uploaded marks yet. They appear here, semester by semester, as soon as they do.',
    }),
    render: ([profile, maxima]) => build(profile, maxima),
  });
  return { node: root };
}

const credits = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '–';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
};

function build(profile, maxima) {
  const semesters = profile.semesters.slice().sort((a, b) => a.semester - b.semester);
  const backlogCodes = new Set((profile.backlogs || []).map((b) => b.code));
  const total = semesters.reduce((sum, s) => sum + s.subjects.length, 0);

  // ----- filters
  const areas = new Set();
  for (const s of semesters) for (const subject of s.subjects) for (const a of subject.areas || []) areas.add(a);
  const areaSelect = el('select', { class: 'mk__select', id: 'mk-area', name: 'area' }, [
    el('option', { value: '', text: 'All areas' }),
    ...Array.from(areas).sort((a, b) => areaLabel(a).localeCompare(areaLabel(b))).map((a) => el('option', { value: a, text: areaLabel(a) })),
  ]);
  const failedOnly = el('input', { type: 'checkbox', id: 'mk-failed', class: 'mk__switch-input', name: 'failed' });
  const count = el('p', { class: 'mono mk__count', 'aria-live': 'polite' });
  const reset = el('button', { type: 'button', class: 'mk__reset', hidden: '' }, 'Clear filters');
  const filters = el('div', { class: 'mk__filters', role: 'group', 'aria-label': 'Filter the subjects' }, [
    el('div', { class: 'mk__filter' }, [
      el('label', { class: 'mono mk__filter-label', for: 'mk-area', text: 'Area' }),
      el('div', { class: 'mk__select-box' }, [areaSelect, icon('chevron', { className: 'mk__select-icon' })]),
    ]),
    el('label', { class: 'mk__switch', for: 'mk-failed' }, [
      failedOnly,
      el('span', { class: 'mk__switch-track', 'aria-hidden': 'true' }, el('span', { class: 'mk__switch-thumb' })),
      el('span', { text: 'Not cleared only' }),
    ]),
    reset,
    count,
  ]);

  const list = el('div', { class: 'mk__semesters' });

  function apply(animate) {
    const area = areaSelect.value;
    const onlyFailed = failedOnly.checked;
    const blocks = [];
    let shown = 0;
    for (const s of semesters.slice().reverse()) {
      const rows = s.subjects.filter((subject) => (!area || (subject.areas || []).includes(area)) && (!onlyFailed || subject.result === 'fail'));
      if (!rows.length) continue;
      shown += rows.length;
      blocks.push(semesterBlock(s, rows, maxima, backlogCodes, rows.length !== s.subjects.length));
    }
    const filtered = Boolean(area || onlyFailed);
    reset.hidden = !filtered;
    count.textContent = filtered ? `Showing ${shown} of ${plural(total, 'subject')}` : plural(total, 'subject');
    if (!blocks.length) {
      const clear = { label: 'Clear filters', onClick: () => clearFilters() };
      blocks.push(emptyState({
        icon: 'search',
        title: onlyFailed && !area ? 'Every subject is cleared' : 'Nothing matches',
        text: onlyFailed && !area ? 'You have no subject left to clear. Good.' : 'No subject fits these filters. Try another area.',
        action: clear,
      }));
    }
    list.replaceChildren(...blocks);
    if (animate) staggerIn(list.children, { y: 16, stagger: 0.06 });
    if (animate) announce(count.textContent);
  }

  function clearFilters() {
    areaSelect.value = '';
    failedOnly.checked = false;
    apply(true);
    areaSelect.focus();
  }

  areaSelect.addEventListener('change', () => apply(true));
  failedOnly.addEventListener('change', () => apply(true));
  reset.addEventListener('click', clearFilters);
  apply(false);

  return el('div', { class: 'mk__layout', 'data-stagger': '' }, [
    el('div', { class: 'mk__top' }, [trendCard(semesters), backlogCard(profile.backlogs || [])]),
    el('p', { class: 'mk__legend' }, [
      el('span', {}, [el('b', { text: 'CIE' }), ' is continuous internal evaluation, your marks during the semester. ']),
      el('span', {}, [el('b', { text: 'SEE' }), ' is the semester-end exam. ']),
      el('span', {}, [el('b', { text: 'Total' }), ' is your share of the maximum marks.']),
    ]),
    pendingNote(profile),
    filters,
    list,
  ]);
}

function pendingNote(profile) {
  const pending = Number(profile.overall && profile.overall.pending) || 0;
  if (pending <= 0) return null;
  return el('p', { class: 'mk__pending-note' }, [
    icon('info'),
    el('span', {}, [
      el('b', { text: `${plural(pending, 'result')} awaiting SEE. ` }),
      'Their totals show your CIE only for now. They are not backlogs.',
    ]),
  ]);
}

// ----- one semester as a table (cards on phones)

function semesterBlock(semester, rows, maxima, backlogCodes, partial) {
  const id = `mk-sem-${semester.semester}`;
  const fails = semester.subjects.filter((s) => s.result === 'fail').length;
  const waiting = semester.subjects.filter((s) => s.result === 'pending').length;
  const creditSum = semester.subjects.reduce((sum, s) => sum + (Number(s.credits) || 0), 0);
  const tone = toneFor(semester.average);
  const body = rows.map((subject) => subjectRow(subject, maxima.get(subject.code), backlogCodes.has(subject.code)));
  return el('section', { class: 'mk-sem', 'aria-labelledby': id, data: { tone } }, [
    el('header', { class: 'mk-sem__head' }, [
      el('h2', { class: 'mk-sem__title', id }, [el('span', { class: 'mono mk-sem__kicker', text: 'Semester' }), el('span', { class: 'display mk-sem__num', text: String(semester.semester) })]),
      el('dl', { class: 'mk-sem__stats' }, [
        el('div', {}, [el('dt', { class: 'mono', text: 'Average' }), el('dd', { class: 'mk-sem__avg', text: formatPercent(semester.average, { decimals: 1 }) })]),
        el('div', {}, [el('dt', { class: 'mono', text: 'Subjects' }), el('dd', { text: partial ? `${rows.length} of ${semester.subjects.length}` : String(semester.subjects.length) })]),
        el('div', {}, [el('dt', { class: 'mono', text: 'Credits' }), el('dd', { text: credits(creditSum) })]),
        el('div', {}, [el('dt', { class: 'mono', text: 'Not cleared' }), el('dd', { class: fails ? 'is-bad' : '', text: String(fails) })]),
        waiting ? el('div', {}, [el('dt', { class: 'mono', text: 'Awaiting SEE' }), el('dd', { text: String(waiting) })]) : null,
      ]),
    ]),
    el('table', { class: 'mk-table' }, [
      el('caption', { class: 'sr-only', text: `Semester ${semester.semester} marks` }),
      el('thead', {}, el('tr', {}, [
        el('th', { scope: 'col', text: 'Subject' }),
        el('th', { scope: 'col', class: 'is-num', text: 'Credits' }),
        el('th', { scope: 'col', class: 'is-num', text: 'CIE' }),
        el('th', { scope: 'col', class: 'is-num', text: 'SEE' }),
        el('th', { scope: 'col', class: 'mk-table__total', text: 'Total' }),
        el('th', { scope: 'col', text: 'Result' }),
      ])),
      el('tbody', {}, body),
    ]),
  ]);
}

function markCell(value, max, label, { pending = false } = {}) {
  if (value === null || value === undefined) {
    // SEE: "pending" while the exam result is not in; a dash when the subject has no SEE at all
    // (see_max 0, a CIE-only course) or when nothing is known.
    if (label === 'SEE' && pending) {
      return el('td', { class: 'is-num mk-cell--none', data: { label } }, el('span', { class: 'mk__pending', text: 'Pending' }));
    }
    const none = label === 'SEE' ? 'This subject has no semester-end exam' : 'No mark';
    return el('td', { class: 'is-num mk-cell--none', data: { label } }, [
      el('span', { class: 'mk__none', 'aria-hidden': 'true', text: '–' }),
      el('span', { class: 'sr-only', text: none }),
    ]);
  }
  const parts = [el('span', { class: 'mk__mark', text: String(value) })];
  if (Number.isFinite(Number(max)) && Number(max) > 0) parts.push(el('span', { class: 'mk__max', text: `/${max}` }));
  return el('td', { class: 'is-num', data: { label } }, parts);
}

/** The result chip: passed, not cleared, or (new) waiting for the semester-end exam. */
export function resultTag(result, backlog = true) {
  if (result === 'fail') return tag(backlog ? 'Not cleared' : 'Failed', { tone: 'low' });
  if (result === 'pending') {
    return el('span', { class: 'tag mono mk__pending-tag', data: { tone: 'neutral', risk: 'none' } }, [el('i', { 'aria-hidden': 'true' }), el('span', { text: 'SEE pending' })]);
  }
  return tag('Passed', { tone: 'good' });
}

function subjectRow(subject, catalogue, backlog) {
  const fail = subject.result === 'fail';
  const pending = subject.result === 'pending';
  const provisional = pending || subject.provisional === true;
  const totalTone = provisional ? 'neutral' : toneFor(subject.total);
  const fill = el('span', { class: 'mk__bar-fill' });
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, (Number(subject.total) || 0) / 100))})`;
  return el('tr', { class: fail ? 'is-fail' : pending ? 'is-pending' : '' }, [
    el('th', { scope: 'row', class: 'mk-table__subject' }, [
      el('span', { class: 'mono mk__code', text: subject.code }),
      el('span', { class: 'mk__title', text: subject.title }),
      el('span', { class: 'mk__areas' }, (subject.areas || []).map((a) => el('span', { class: 'mk__area mono', text: areaLabel(a) }))),
    ]),
    el('td', { class: 'is-num', data: { label: 'Credits' }, text: credits(subject.credits) }),
    markCell(subject.cie, catalogue && catalogue.cie_max, 'CIE'),
    markCell(subject.see, catalogue && catalogue.see_max, 'SEE', { pending }),
    el('td', { class: 'mk-table__total', data: { label: 'Total', tone: totalTone } }, [
      el('span', { class: 'mk__total' }, [
        formatPercent(subject.total),
        provisional ? el('span', { class: 'mono mk__prov', text: 'CIE only' }) : null,
        provisional ? el('span', { class: 'sr-only', text: ', provisional until the SEE result is in' }) : null,
      ]),
      el('span', { class: 'mk__bar', 'aria-hidden': 'true' }, fill),
    ]),
    el('td', { data: { label: 'Result' } }, resultTag(subject.result, backlog)),
  ]);
}

// ----- the trend: semester averages, drawn once when it comes into view

function trendCard(semesters) {
  const points = semesters.filter((s) => s.average !== null && s.average !== undefined);
  const first = points[0];
  const last = points[points.length - 1];
  let summary = 'One semester so far.';
  if (points.length > 1) {
    const diff = Math.round((last.average - first.average) * 10) / 10;
    summary = Math.abs(diff) < 1
      ? `Holding steady since semester ${first.semester}, around ${formatPercent(last.average)}.`
      : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff).toFixed(1)} points from semester ${first.semester} to semester ${last.semester}.`;
  }
  const label = `Semester averages: ${points.map((p) => `semester ${p.semester}, ${formatPercent(p.average, { decimals: 1 })}`).join('; ')}.`;
  return el('article', { class: 'card mk-trend' }, [
    el('header', { class: 'card__head' }, [
      el('p', { class: 'mono card__kicker', text: 'Semester averages' }),
      el('h2', { class: 'card__title', text: summary }),
    ]),
    trendChart(points, label),
  ]);
}

function trendChart(points, label) {
  const k = points.length;
  const PAD_X = 6;
  const x = (i) => (k === 1 ? 50 : PAD_X + (i / (k - 1)) * (100 - PAD_X * 2));
  // The scale starts a little under the lowest average (never above 30, so the 40% pass line shows).
  const low = Math.min(...points.map((p) => Number(p.average)));
  const floor = Math.max(0, Math.min(30, Math.floor((low - 12) / 10) * 10));
  const y = (v) => 100 - ((Math.max(floor, Math.min(100, v)) - floor) / (100 - floor)) * 100;
  const coords = points.map((p, i) => [x(i), y(p.average)]);
  const gradId = `mk-grad-${Math.random().toString(36).slice(2, 7)}`;

  const GRID = [40, 60, 75];
  const grid = GRID.map((v) => svgEl('line', { class: `mk-chart__grid${v === 40 ? ' is-pass' : ''}` }));
  const area = k > 1 ? svgEl('path', { class: 'mk-chart__area', fill: `url(#${gradId})` }) : null;
  const line = k > 1 ? svgEl('path', { class: 'mk-chart__line', pathLength: '1' }) : null;
  const svg = svgEl('svg', { class: 'mk-chart__svg', 'aria-hidden': 'true', focusable: 'false' }, [
    svgEl('defs', {}, [svgEl('linearGradient', { id: gradId, x1: 0, x2: 0, y1: 0, y2: 1 }, [
      svgEl('stop', { offset: '0', class: 'mk-chart__stop-a' }), svgEl('stop', { offset: '1', class: 'mk-chart__stop-b' }),
    ])]),
    ...grid, area, line,
  ].filter(Boolean));

  const gridLabels = [40, 60, 75].map((v) => el('span', { class: `mono mk-chart__gl${v === 40 ? ' is-pass' : ''}`, text: v === 40 ? '40% pass' : `${v}%`, vars: { '--y': `${y(v)}%` } }));
  const dots = points.map((p, i) => el('span', {
    class: 'mk-chart__pt', data: { tone: toneFor(p.average) }, vars: { '--x': `${coords[i][0]}%`, '--y': `${coords[i][1]}%` },
  }, [el('span', { class: 'mk-chart__dot' }), el('span', { class: 'mk-chart__val', text: formatPercent(p.average) })]));
  const ticks = points.map((p, i) => el('span', { class: 'mono mk-chart__tick', text: `Sem ${p.semester}`, vars: { '--x': `${coords[i][0]}%` } }));

  // The plot is drawn in its own pixels (measured once, and again on resize), so strokes stay even.
  const draw = (W, H) => {
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const px = (cx, cy) => `${((cx / 100) * W).toFixed(1)} ${((cy / 100) * H).toFixed(1)}`;
    grid.forEach((g, i) => {
      const gy = ((y(GRID[i]) / 100) * H).toFixed(1);
      g.setAttribute('x1', '0'); g.setAttribute('x2', String(W)); g.setAttribute('y1', gy); g.setAttribute('y2', gy);
    });
    if (line) line.setAttribute('d', coords.map(([cx, cy], i) => `${i ? 'L' : 'M'}${px(cx, cy)}`).join(' '));
    if (area) area.setAttribute('d', `${coords.map(([cx, cy], i) => `${i ? 'L' : 'M'}${px(cx, cy)}`).join(' ')} L${px(coords[k - 1][0], 100)} L${px(coords[0][0], 100)} Z`);
  };
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver((entries) => {
      const box = entries[0].contentRect;
      if (box.width && box.height) draw(Math.round(box.width), Math.round(box.height));
    });
    ro.observe(svg);
  } else draw(600, 220);
  const node = el('figure', { class: 'mk-chart', role: 'img', 'aria-label': label }, [
    el('div', { class: 'mk-chart__plot', 'aria-hidden': 'true' }, [svg, ...gridLabels, ...dots]),
    el('div', { class: 'mk-chart__ticks', 'aria-hidden': 'true' }, ticks),
  ]);

  if (motionOK) {
    if (line) gsap.set(line, { attr: { 'stroke-dasharray': '1 1', 'stroke-dashoffset': 1 } });
    if (area) gsap.set(area, { opacity: 0 });
    gsap.set(dots, { opacity: 0, scale: 0.4 });
    onFirstView(node, () => {
      const tl = gsap.timeline({ delay: 0.15 });
      if (line) tl.to(line, { attr: { 'stroke-dashoffset': 0 }, duration: 1.6, ease: 'power2.inOut' }, 0);
      if (area) tl.to(area, { opacity: 1, duration: 1.4, ease: 'power2.out' }, 0.5);
      tl.to(dots, { opacity: 1, scale: 1, duration: 0.7, ease: 'back.out(2.2)', stagger: 1.4 / Math.max(1, k) }, 0.1);
    }, { threshold: 0.3 });
  } else if (line) {
    line.setAttribute('stroke-dasharray', 'none');
  }
  return node;
}

// ----- backlogs

function backlogCard(backlogs) {
  if (!backlogs.length) {
    return el('article', { class: 'card mk-backlogs is-clear', data: { tone: 'excellent' } }, [
      el('header', { class: 'card__head' }, [
        el('p', { class: 'mono card__kicker', text: 'Backlogs' }),
        el('h2', { class: 'card__title', text: 'Nothing to clear' }),
      ]),
      el('p', { class: 'mk-backlogs__text', text: 'You have passed every subject so far.' }),
    ]);
  }
  const sorted = backlogs.slice().sort((a, b) => a.semester - b.semester);
  return el('article', { class: 'card mk-backlogs', data: { tone: 'low' } }, [
    el('header', { class: 'card__head' }, [
      el('p', { class: 'mono card__kicker', text: 'Backlogs' }),
      el('h2', { class: 'card__title', text: `${plural(backlogs.length, 'subject')} to clear` }),
    ]),
    el('ul', { class: 'mk-backlogs__list' }, sorted.map((b) => el('li', {}, [
      el('span', { class: 'mono mk-backlogs__code', text: b.code }),
      el('span', { class: 'mk-backlogs__title', text: b.title }),
      el('span', { class: 'mono mk-backlogs__sem', text: `Sem ${b.semester}` }),
    ]))),
    el('p', { class: 'mk-backlogs__text', text: 'These count against you until they are cleared. Ask your mentor when the next supplementary exam is, and plan for it now.' }),
  ]);
}

