// Focus: where you stand in each subject area (weak / watch / steady / strong), and the forecast of
// the subjects coming up, each with the reason in one sentence and how the estimate is made.
// Data: GET /api/me (profile.areas, profile.forecast, profile.semesters, profile.overall).

import { gsap, el } from '../core/env.js';
import {
  tag, levelChip, riskChip, when, skeleton, emptyState, motionOK, onFirstView, areaLabel, formatPercent, plural, icon,
  LEVELS,
} from '../app/ui.js';
import { EASE } from '../app/motion.js';
import { store } from './store.js';
import { pageHead, blockHead, toneFor } from './util.js';

export function renderFocus() {
  const body = el('div', { class: 'fc__body' });
  const root = el('section', { class: 'fc' }, [
    pageHead({
      kicker: 'Focus',
      title: ['What to', el('em', { class: 'serif', text: 'work on.' })],
      text: 'Your subject areas side by side, and the subjects coming up that may need extra time.',
    }),
    body,
  ]);
  when(() => store.profile(), {
    into: body,
    loading: () => el('div', {}, [skeleton({ kind: 'table', rows: 6 }), skeleton({ kind: 'cards', count: 3 })]),
    isEmpty: (profile) => !profile || ((!profile.areas || !profile.areas.length) && (!profile.forecast || !profile.forecast.length)),
    empty: () => emptyState({
      icon: 'spark',
      title: 'Nothing to show yet',
      text: 'Your teacher has not uploaded marks yet. Once they do, this page shows your strong and weak areas and what is coming up.',
    }),
    render: (profile) => build(profile),
  });
  return { node: root };
}

function build(profile) {
  const parts = [];
  if (profile.areas && profile.areas.length) parts.push(areasBlock(profile));
  parts.push(forecastBlock(profile));
  return el('div', { class: 'fc__layout', 'data-stagger': '' }, parts);
}

// ----- areas: a diverging chart around the student's own overall average

function subjectsIn(profile, area) {
  const out = [];
  for (const s of profile.semesters || []) {
    for (const subject of s.subjects || []) {
      if ((subject.areas || []).includes(area)) out.push({ ...subject, semester: s.semester });
    }
  }
  return out.sort((a, b) => a.semester - b.semester);
}

function areasBlock(profile) {
  const overall = profile.overall && profile.overall.average !== null && profile.overall.average !== undefined
    ? Number(profile.overall.average) : null;
  const areas = profile.areas.slice();
  if (overall !== null) areas.sort((a, b) => Math.abs(b.average - overall) - Math.abs(a.average - overall));
  const counts = { weak: 0, watch: 0, steady: 0, strong: 0 };
  for (const a of areas) if (a.level in counts) counts[a.level] += 1;
  const summary = Object.entries(counts).filter(([, c]) => c).map(([level, c]) => `${c} ${LEVELS[level].label.toLowerCase()}`).join(', ');

  // The scale spans the student's own range (plus a margin), so a few points of difference show.
  const values = areas.map((a) => Number(a.average)).concat(overall !== null ? [overall] : []);
  const lo = Math.max(0, Math.floor((Math.min(...values) - 6) / 5) * 5);
  const hi = Math.min(100, Math.ceil((Math.max(...values) + 6) / 5) * 5);
  const scale = (v) => ((Math.max(lo, Math.min(hi, v)) - lo) / Math.max(1, hi - lo)) * 100;
  const rows = areas.map((area, i) => areaRow(area, overall, subjectsIn(profile, area.area), i, scale));
  const list = el('ol', { class: 'fa-list' }, rows.map((r) => r.node));
  const node = el('section', { class: 'fc-block', 'aria-labelledby': 'fc-areas' }, [
    blockHead('Where you stand', 'Your subject areas', { id: 'fc-areas' }),
    el('p', { class: 'fc__explain' }, [
      overall !== null ? `Each area against your overall average of ${formatPercent(overall)}, furthest from it first. ` : '',
      summary ? `${summary.charAt(0).toUpperCase()}${summary.slice(1)}.` : '',
    ]),
    el('div', { class: 'fa-legend mono', 'aria-hidden': 'true' }, [
      el('span', { text: `${lo}%` }),
      overall !== null ? el('span', { class: 'fa-legend__mid', vars: { '--at-n': String(scale(overall) / 100) }, text: `Your average ${formatPercent(overall)}` }) : null,
      el('span', { text: `${hi}%` }),
    ]),
    list,
  ]);
  if (motionOK) {
    for (const r of rows) gsap.set(r.fill, { scaleX: 0 });
    onFirstView(list, () => {
      gsap.to(rows.map((r) => r.fill), { scaleX: 1, duration: 1.2, ease: EASE.out, stagger: 0.06 });
    }, { threshold: 0.1 });
  }
  return node;
}

function areaRow(area, overall, subjects, index, scale) {
  const avg = Number(area.average);
  const tone = (LEVELS[area.level] || {}).tone || toneFor(avg);
  const mid = overall === null ? scale(0) : scale(overall);
  const at = scale(avg);
  const lo = Math.min(at, mid);
  const width = Math.abs(at - mid);
  const fill = el('span', { class: 'fa__fill' });
  fill.style.left = `${lo}%`;
  fill.style.width = `${Math.max(width, 0.6)}%`;
  fill.style.transformOrigin = at >= mid ? 'left center' : 'right center';
  const delta = overall === null ? null : Math.round((avg - overall) * 10) / 10;
  const detailId = `fa-d-${area.area}-${index}`;
  const toggle = el('button', { type: 'button', class: 'fa__row', 'aria-expanded': 'false', 'aria-controls': detailId }, [
    el('span', { class: 'fa__name' }, [el('span', { class: 'fa__label', text: area.label || areaLabel(area.area) }), levelChip(area.level)]),
    el('span', { class: 'fa__track', 'aria-hidden': 'true' }, [
      overall !== null ? el('span', { class: 'fa__mid', vars: { '--at': `${mid}%` } }) : null,
      fill,
      el('span', { class: 'fa__dot', vars: { '--at': `${at}%` } }),
    ]),
    el('span', { class: 'fa__avg display', text: formatPercent(avg) }),
    el('span', { class: 'fa__delta mono', text: delta === null ? '' : `${delta > 0 ? '+' : delta < 0 ? '−' : '±'}${Math.abs(delta).toFixed(1)} pts` }),
    icon('chevron', { className: 'fa__chev' }),
  ]);
  const detail = el('div', { class: 'fa__detail', id: detailId, hidden: '' }, [
    el('p', { class: 'fa__message', text: area.message || '' }),
    subjects.length ? el('ul', { class: 'fa__subjects' }, subjects.map((s) => el('li', { class: s.result === 'fail' ? 'is-fail' : '' }, [
      el('span', { class: 'mono fa__code', text: s.code }),
      el('span', { class: 'fa__title', text: s.title }),
      el('span', { class: 'mono fa__sem', text: `Sem ${s.semester}` }),
      el('span', { class: 'fa__total', text: s.result === 'pending' ? `${formatPercent(s.total)} CIE` : formatPercent(s.total) }),
      s.result === 'fail' ? tag('Not cleared', { tone: 'low' })
        : s.result === 'pending' ? el('span', { class: 'tag mono mk__pending-tag', data: { tone: 'neutral', risk: 'none' } }, [el('i', { 'aria-hidden': 'true' }), el('span', { text: 'SEE pending' })])
          : el('span', { class: 'fa__ok mono', text: 'Passed' }),
    ]))) : null,
  ]);
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    detail.hidden = !open;
    if (open && motionOK) gsap.fromTo(detail.children, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.6, ease: EASE.out, stagger: 0.05, clearProps: 'transform,opacity' });
  });
  const node = el('li', { class: 'fa', data: { tone, level: area.level } }, [toggle, detail]);
  return { node, fill };
}

// ----- forecast

function forecastBlock(profile) {
  const forecast = Array.isArray(profile.forecast) ? profile.forecast : [];
  const semester = profile.student && profile.student.classroom ? profile.student.classroom.semester : null;
  const head = blockHead(semester ? `Semester ${semester}` : 'Coming up', 'Subjects coming up', { id: 'fc-forecast' });
  const how = el('div', { class: 'fc-how' }, [
    el('span', { class: 'fc-how__icon' }, icon('info')),
    el('p', {}, [
      el('b', { text: 'How this is worked out. ' }),
      'For each subject, 60% comes from your averages in its areas (your two most recent semesters count double) and 40% from your overall average. The range is 8 points either side. ',
      el('b', { text: 'It is an estimate from past marks, not a verdict.' }),
      ' What you do this semester decides the real result.',
    ]),
  ]);
  if (!forecast.length) {
    return el('section', { class: 'fc-block', 'aria-labelledby': 'fc-forecast' }, [
      head,
      emptyState({ icon: 'calendar', title: 'No forecast yet', text: 'A forecast needs your past marks and the subjects of your current semester. It shows here once both are in.' }),
    ]);
  }
  const important = forecast.filter((f) => f.risk === 'high' || f.risk === 'medium');
  const firstCount = important.length ? important.length : Math.min(5, forecast.length);
  const rows = forecast.map((f) => forecastRow(f));
  const list = el('ul', { class: 'ff-list' }, rows.slice(0, firstCount));
  const rest = rows.slice(firstCount);
  let more = null;
  if (rest.length) {
    more = el('button', { type: 'button', class: 'btn btn--ghost btn--sm fc__more', 'aria-expanded': 'false' }, [
      el('span', { text: `Show ${plural(rest.length, 'more subject')}${important.length ? ' with low risk' : ''}` }), icon('chevron'),
    ]);
    more.addEventListener('click', () => {
      const start = list.children.length;
      list.append(...rest);
      more.remove();
      const target = list.children[start];
      if (target) {
        const focusable = target.querySelector('h3');
        if (focusable) {
          focusable.setAttribute('tabindex', '-1');
          focusable.focus();
        }
      }
      if (motionOK) gsap.fromTo(rest, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.7, ease: EASE.out, stagger: 0.04, clearProps: 'transform,opacity' });
    });
  }
  const high = forecast.filter((f) => f.risk === 'high').length;
  const medium = forecast.filter((f) => f.risk === 'medium').length;
  let summary = `None of your ${plural(forecast.length, 'upcoming subject')} looks risky from your marks so far.`;
  if (high || medium) {
    summary = `${forecast.length} subjects this semester: ${[high ? `${high} at high risk` : null, medium ? `${medium} at medium risk` : null].filter(Boolean).join(', ')}. The riskiest come first.`;
  }
  return el('section', { class: 'fc-block', 'aria-labelledby': 'fc-forecast' }, [
    head,
    el('p', { class: 'fc__explain', text: summary }),
    how,
    list,
    more,
  ]);
}

function forecastRow(f) {
  const low = Math.max(0, Number(f.low));
  const high = Math.min(100, Number(f.high));
  const expected = Number(f.expected);
  const tone = { high: 'low', medium: 'average', low: 'good' }[f.risk] || toneFor(expected);
  const band = el('span', { class: 'ff__band' });
  band.style.left = `${low}%`;
  band.style.width = `${Math.max(1, high - low)}%`;
  return el('li', { class: 'ff', data: { tone, risk: f.risk || 'none' } }, [
    el('div', { class: 'ff__main' }, [
      el('p', { class: 'mono ff__meta' }, [
        el('span', { text: f.code }),
        f.elective ? el('span', { class: 'ff__elective', text: 'Elective' }) : null,
      ]),
      el('h3', { class: 'ff__title', text: f.title }),
      el('p', { class: 'ff__why', text: f.because || '' }),
    ]),
    el('div', { class: 'ff__range', role: 'img', 'aria-label': `Expected ${formatPercent(expected)}, likely between ${formatPercent(low)} and ${formatPercent(high)}.` }, [
      el('span', { class: 'ff__track', 'aria-hidden': 'true' }, [
        el('span', { class: 'ff__pass', title: 'Pass mark' }),
        band,
        el('span', { class: 'ff__mark', vars: { '--at': `${expected}%` } }),
      ]),
      el('span', { class: 'mono ff__range-text', 'aria-hidden': 'true', text: `${formatPercent(low)} to ${formatPercent(high)}` }),
    ]),
    el('div', { class: 'ff__score' }, [
      el('p', { class: 'ff__num display' }, [String(Number.isFinite(expected) ? expected : '–'), el('small', { text: '%' })]),
      el('p', { class: 'mono ff__num-label', text: 'Expected' }),
      riskChip(f.risk),
    ]),
  ]);
}
