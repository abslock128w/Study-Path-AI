// Today: who you are, the server's headline, three numbers, the next step of your journey, what is
// due soon and which subjects coming up need attention.
// Data: GET /api/me (profile), GET /api/me/journeys, GET /api/me/assignments (all via the store).

import {
  el, icon, tag, stat, riskChip, when, staggerIn, skeleton, lines, revealLines, motionOK, formatDue, daysFromToday, plural,
} from '../app/ui.js';
import { store } from './store.js';
import { currentIndex, kindLabel } from './map.js';
import { toneFor, firstName, greeting, sectionLink, pad2, pickJourney, countWord } from './util.js';

const dayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

export function renderToday(ctx) {
  const name = (ctx.user && (ctx.user.display_name || ctx.user.username)) || '';
  const h1 = el('h1', { class: 'display td__title' }, lines([`${greeting()},`, el('em', { class: 'serif', text: `${firstName(name)}.` })]));
  if (motionOK) revealLines(h1, { delay: 0.22 });
  const facts = el('div', { class: 'td__facts' });
  const said = el('div', { class: 'td__said' });
  const body = el('div', { class: 'td__body' });
  const root = el('section', { class: 'td' }, [
    el('header', { class: 'td__hero' }, [
      el('div', { class: 'td__hello' }, [
        el('p', { class: 'mono td__date', text: dayFormat.format(new Date()) }),
        h1,
        facts,
      ]),
      said,
    ]),
    body,
  ]);

  when(() => store.profile(), {
    into: body,
    loading: () => el('div', { class: 'td__loading' }, [
      skeleton({ kind: 'text', lines: 2, label: 'Loading your page' }),
      skeleton({ kind: 'stats', count: 3, label: 'Loading your numbers' }),
    ]),
    render: (profile) => {
      facts.replaceChildren(...factList(profile));
      const hasMarks = Array.isArray(profile.semesters) && profile.semesters.length > 0;
      const line = el('p', { class: 'td__statement' }, statement(profile.headline || (hasMarks ? '' : 'No marks yet.')));
      said.replaceChildren(el('p', { class: 'mono td__said-kicker', text: 'Where you are' }), line);
      if (motionOK) staggerIn(said.children, { y: 18, delay: 0.3 });
      return build(profile, ctx);
    },
  });

  return { node: root };
}

function factList(profile) {
  const s = profile.student || {};
  const c = s.classroom || {};
  const items = [
    s.usn ? ['USN', s.usn] : null,
    c.name ? ['Class', c.semester ? `${c.name} · Semester ${c.semester}` : c.name] : null,
    ['Mentor', s.mentor && s.mentor.name ? s.mentor.name : 'Not assigned yet'],
  ].filter(Boolean);
  return [el('dl', { class: 'td__facts-list' }, items.map(([k, v]) => el('div', {}, [
    el('dt', { class: 'mono', text: k }), el('dd', { text: v }),
  ])))];
}

/** "Mathematics is holding you back: 43% ..." -> the part before the colon is set apart. */
function statement(headline) {
  const text = String(headline || '').trim();
  const cut = text.indexOf(': ');
  if (cut > 0 && cut < 70) {
    return [el('em', { text: text.slice(0, cut + 1) }), ' ', text.slice(cut + 2)];
  }
  return [text];
}

function riskReason(profile) {
  const o = profile.overall || {};
  const weak = (profile.areas || []).filter((a) => a.level === 'weak').length;
  if (!o.risk) return 'Your risk shows here once your marks are in.';
  const reasons = [];
  if (o.risk === 'high') {
    if (o.backlogs) reasons.push(plural(o.backlogs, 'backlog'));
    if (o.average !== null && o.average < 50) reasons.push('an average under 50%');
    if (weak >= 2) reasons.push(`${countWord(weak)} weak areas`);
  } else if (o.risk === 'medium') {
    if (weak === 1) reasons.push('one weak area');
    if (o.average !== null && o.average < 60) reasons.push('an average under 60%');
  } else return 'No backlogs and no weak area. Keep it that way.';
  if (!reasons.length) return 'Based on your marks so far.';
  const last = reasons.pop();
  return `Because of ${reasons.length ? `${reasons.join(', ')} and ${last}` : last}.`;
}

function riskTile(profile) {
  const risk = (profile.overall || {}).risk;
  const word = { high: 'High', medium: 'Medium', low: 'Low' }[risk] || 'None yet';
  const tone = { high: 'low', medium: 'average', low: 'excellent' }[risk] || 'neutral';
  return el('div', { class: 'stat td__risk', data: { tone } }, [
    el('p', { class: 'mono stat__label', text: 'Risk this semester' }),
    el('p', { class: 'stat__value display td__risk-word', text: word }),
    el('div', { class: 'td__risk-foot' }, [riskChip(risk || null), el('p', { class: 'stat__hint', text: riskReason(profile) })]),
  ]);
}

function build(profile, ctx) {
  const o = profile.overall || {};
  const hasMarks = Array.isArray(profile.semesters) && profile.semesters.length > 0;
  const nextBody = el('div', { class: 'td__next-body' });
  const dueBody = el('div', { class: 'td__due-body' });

  const nextCard = el('article', { class: 'card td__next', 'aria-labelledby': 'td-next-title' }, [
    el('header', { class: 'card__head' }, [
      el('p', { class: 'mono card__kicker', text: 'Next up' }),
      el('h2', { class: 'sr-only', id: 'td-next-title', text: 'Your journey' }),
    ]),
    nextBody,
  ]);
  const dueCard = el('article', { class: 'card td__due', 'aria-labelledby': 'td-due-title' }, [
    el('header', { class: 'td__card-head' }, [
      el('div', { class: 'card__head' }, [
        el('p', { class: 'mono card__kicker', text: 'Assignments' }),
        el('h2', { class: 'card__title', id: 'td-due-title', text: 'Due soon' }),
      ]),
      sectionLink('All', 'assignments'),
    ]),
    dueBody,
  ]);

  const node = el('div', { class: 'td__grid' }, [
    el('div', { class: 'td__stats' }, [
      stat({ label: 'Overall average', value: o.average ?? null, decimals: 1, suffix: '%', hint: o.subjects ? `Across ${plural(o.subjects, 'subject')}` : 'No marks yet', tone: toneFor(o.average) }),
      stat({ label: 'Backlogs', value: hasMarks ? (o.backlogs || 0) : null, hint: [o.backlogs ? 'Subjects still to clear.' : hasMarks ? 'Nothing to clear.' : 'No marks yet.', Number(o.pending) > 0 ? `${plural(Number(o.pending), 'result')} awaiting SEE.` : null].filter(Boolean).join(' '), tone: !hasMarks ? 'neutral' : o.backlogs ? 'low' : 'excellent' }),
      riskTile(profile),
    ]),
    nextCard,
    dueCard,
    forecastTeaser(profile, hasMarks),
  ]);

  when(() => store.journeys(), {
    into: nextBody,
    loading: () => skeleton({ kind: 'text', lines: 3, label: 'Loading your journey' }),
    render: (data) => nextUp(data.journeys || [], ctx, profile),
  });
  when(() => store.assignments(), {
    into: dueBody,
    loading: () => skeleton({ kind: 'text', lines: 3, label: 'Loading assignments' }),
    render: (data) => dueSoon(data.assignments || []),
  });
  return node;
}

function nextUp(journeys, ctx, profile) {
  if (!journeys.length) {
    const hasMarks = profile && Array.isArray(profile.semesters) && profile.semesters.length > 0;
    const weak = profile && (profile.areas || []).some((a) => a.level === 'weak');
    const text = hasMarks && !weak
      ? 'Nothing to rebuild right now: your marks show no weak area. If your teacher or mentor gives you a journey, its first step shows here.'
      : 'No journey yet. When your teacher or mentor gives you one, its first step shows here.';
    return el('div', { class: 'td__next-empty' }, [
      el('p', { class: 'td__next-empty-text', text }),
      sectionLink(hasMarks && !weak ? 'See your strongest areas' : 'See what to focus on', 'focus'),
    ]);
  }
  const journey = pickJourney(journeys);
  const c = currentIndex(journey.steps || []);
  if (c < 0) {
    return el('div', { class: 'td__next-empty' }, [
      el('p', { class: 'td__muted', text: 'Every step of your journeys is done. Well walked.' }),
      sectionLink('See your journeys', 'journey'),
    ]);
  }
  const step = journey.steps[c];
  const n = journey.steps.length;
  const dots = journey.steps.map((s) => el('i', { data: { status: s.status } }));
  const go = el('button', { type: 'button', class: 'btn btn--primary td__go' }, [el('span', { text: 'Continue your journey' }), icon('arrow')]);
  go.addEventListener('click', () => {
    store.intent = { journeyId: journey.id, stepId: step.id, open: true };
    ctx.go('journey');
  });
  return el('div', { class: 'td__next-inner' }, [
    el('p', { class: 'td__journey' }, [el('span', { class: 'td__journey-name', text: journey.title }), el('span', { class: 'mono td__journey-src', text: journey.source === 'auto' ? 'Made for you by StudyPath' : `From ${journey.assigned_by || 'your teacher'}` })]),
    el('div', { class: 'td__step' }, [
      el('p', { class: 'td__step-no', 'aria-hidden': 'true' }, [
        el('span', { class: 'td__step-big', text: pad2(c + 1) }),
        el('span', { class: 'td__step-of', text: `/${pad2(n)}` }),
      ]),
      el('div', {}, [
        el('p', { class: 'mono td__step-kind', text: `Step ${c + 1} of ${n} · ${kindLabel(step.kind)}` }),
        el('h3', { class: 'td__step-title', text: step.title }),
      ]),
    ]),
    el('div', { class: 'td__dots', role: 'img', 'aria-label': `${journey.done} of ${n} steps done`, vars: { '--n': String(n) } }, dots),
    el('div', { class: 'td__next-foot' }, [go, journeys.length > 1 ? el('p', { class: 'mono td__more', text: `${journeys.length} journeys in all` }) : null]),
  ]);
}

function dueSoon(assignments) {
  const open = assignments.filter((a) => !a.done);
  if (!open.length) {
    return el('p', { class: 'td__muted td__clear' }, [icon('check'), el('span', { text: assignments.length ? 'All done. Nothing is waiting for you.' : 'No assignments yet.' })]);
  }
  open.sort((a, b) => {
    const da = a.due_date ? daysFromToday(a.due_date) : 9999;
    const db = b.due_date ? daysFromToday(b.due_date) : 9999;
    return da - db;
  });
  const rows = open.slice(0, 4).map((a) => {
    const days = a.due_date ? daysFromToday(a.due_date) : null;
    const tone = days === null ? 'neutral' : days < 0 ? 'low' : days <= 2 ? 'average' : 'good';
    return el('li', { class: 'td__due-row' }, [
      el('div', {}, [
        el('p', { class: 'td__due-title', text: a.title }),
        a.subject ? el('p', { class: 'mono td__due-sub', text: `${a.subject.code} · ${a.subject.title}` }) : el('p', { class: 'mono td__due-sub', text: `Set by ${a.created_by || 'your teacher'}` }),
      ]),
      tag(formatDue(a.due_date), { tone }),
    ]);
  });
  const more = open.length > 4 ? el('p', { class: 'mono td__more', text: `${open.length - 4} more to do` }) : null;
  return el('div', {}, [el('ul', { class: 'td__due-list' }, rows), more]);
}

function forecastTeaser(profile, hasMarks) {
  const forecast = Array.isArray(profile.forecast) ? profile.forecast : [];
  const semester = profile.student && profile.student.classroom ? profile.student.classroom.semester : null;
  const head = el('header', { class: 'td__card-head' }, [
    el('div', { class: 'card__head' }, [
      el('p', { class: 'mono card__kicker', text: semester ? `Semester ${semester} forecast` : 'Forecast' }),
      el('h2', { class: 'card__title', text: 'Subjects coming up that need attention' }),
    ]),
    sectionLink('Full forecast', 'focus'),
  ]);
  if (!forecast.length) {
    return el('article', { class: 'card td__forecast' }, [head, el('p', { class: 'td__muted', text: hasMarks
      ? 'There are no upcoming subjects to forecast for your class right now.'
      : 'The forecast appears once your teacher uploads your marks.' })]);
  }
  const high = forecast.filter((f) => f.risk === 'high').length;
  const medium = forecast.filter((f) => f.risk === 'medium').length;
  let summary = 'None of your upcoming subjects looks risky. Keep your rhythm.';
  if (high || medium) {
    summary = [high ? `${plural(high, 'subject')} at high risk` : null, medium ? `${plural(medium, 'subject')} to watch` : null]
      .filter(Boolean).join(' and ');
    summary = `${summary.charAt(0).toUpperCase()}${summary.slice(1)}. Start on them early.`;
  }
  const rows = forecast.slice(0, 3).map((f) => el('li', { class: 'td__fc-row', data: { tone: toneFor(f.expected) } }, [
    el('div', { class: 'td__fc-main' }, [
      el('p', { class: 'td__fc-title', text: f.title }),
      el('p', { class: 'td__muted td__fc-why', text: f.because || '' }),
    ]),
    el('p', { class: 'td__fc-num display' }, [String(f.expected ?? '–'), el('small', { text: '%' })]),
    riskChip(f.risk),
  ]));
  return el('article', { class: 'card td__forecast' }, [
    head,
    el('p', { class: 'td__fc-summary', text: summary }),
    el('ul', { class: 'td__fc-list' }, rows),
    el('p', { class: 'mono td__fine', text: 'Expected scores are estimates from your past marks, not a verdict.' }),
  ]);
}
