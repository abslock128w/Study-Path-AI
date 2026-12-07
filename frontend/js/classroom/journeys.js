// Staff workspace, section "Journeys": every journey of the classroom, a quick start for the
// areas where the class is weakest, creating (template, blank, copy), the builder, giving a
// journey to students and following their progress.
//
//   const section = mount(host, ctx);   section.refresh();   section.destroy();
//
// ctx: { user, classroom, isClassTeacher, students(), refreshStudents(), openStudent(id),
//        navigate(section, params), params, on(event, fn), emit(event, payload) }
// ctx.params.assignTo = [studentId, ...] opens "give a journey to these students".
//
// API: GET /api/journey-templates, GET/POST /api/classrooms/:id/journeys, GET/PATCH/DELETE
// /api/journeys/:jid, PUT /api/journeys/:jid/steps, POST /api/journeys/:jid/assign,
// DELETE /api/journeys/:jid/assign/:sid, POST /api/classrooms/:id/files.

import { gsap } from '../core/env.js';
import {
  el, icon, tag, toast, modal, confirmDialog, when, skeleton, errorState, describeError, tabs, progressBar,
  motionOK, staggerIn, swap, formAlert,
} from '../app/ui.js';
import {
  api, areaName, rememberAreaLabels, studentsWord, sectionHead, button, jbIcon, svg, limited, liveRegion, announce, AREAS,
  attachedSegmented,
} from './journey-common.js';
import { openCreate } from './journey-create.js';
import { openAssign } from './journey-assign.js';
import { mountBuilder } from './journey-builder.js';
import { mountProgress } from './journey-progress.js';

const SOURCE = 'journeys';

export function mount(host, ctx) {
  const cid = ctx.classroom.id;
  const openKey = `jb-open:${cid}`;
  const root = el('div', { class: 'jb' });
  const live = liveRegion();
  host.replaceChildren(root, live);

  let destroyed = false;
  let view = 'list';
  let journeys = null; // list rows
  let templates = null;
  let filterArea = '';
  let filterMine = 'all';
  let builder = null;
  let progress = null;
  let current = null; // journey detail in the journey view
  let listFilters = null;
  const details = new Map(); // jid -> Promise<detail> for card progress
  const queue = limited(3);
  const offs = [];

  const emit = (event, payload = {}) => ctx.emit(event, { ...payload, source: SOURCE });
  const ctxOut = { ...ctx, emit };

  // ---------- Data ----------

  async function loadTemplates() {
    if (templates) return templates;
    try {
      const data = await api.templates();
      templates = data.templates || [];
      rememberAreaLabels(templates);
    } catch {
      templates = [];
    }
    return templates;
  }

  function detailOf(jid) {
    if (!details.has(jid)) {
      const promise = queue(() => api.journey(jid).then((d) => d.journey));
      promise.catch(() => details.delete(jid));
      details.set(jid, promise);
    }
    return details.get(jid);
  }

  async function students() {
    try {
      return await ctx.students();
    } catch {
      return [];
    }
  }

  // ---------- List view ----------

  async function showList({ focus = false } = {}) {
    view = 'list';
    teardownJourney();
    try {
      sessionStorage.removeItem(openKey);
    } catch {
      // ignore
    }
    const page = el('div', { class: 'jb-list' });
    await swap(root, page);
    const newButton = button('New journey', { kind: 'primary', iconName: 'plus' });
    newButton.addEventListener('click', () => create({ mode: 'template' }));
    const head = sectionHead({
      kicker: ctx.isClassTeacher ? ctx.classroom.name : `${ctx.classroom.name} · your mentees`,
      title: 'Journeys',
      text: 'Step-by-step routes for students who need help. Build one, then give it to a student, to everyone weak in an area, or to the whole class.',
      actions: [newButton],
    });
    const suggestBox = el('div', { class: 'jb-suggest-box' });
    const body = el('div', { class: 'jb-list__body' });
    page.append(head, suggestBox, body);
    if (focus) head.querySelector('h1').focus({ preventScroll: true });

    const data = await when(async () => {
      const [list] = await Promise.all([api.journeys(cid), loadTemplates()]);
      return list.journeys || [];
    }, {
      into: body,
      loading: () => skeleton({ kind: 'cards', count: 3, label: 'Loading journeys' }),
      render: (rows) => renderCards(rows),
      isEmpty: (rows) => !rows.length,
      empty: () => emptyJourneys(),
      error: (err, retry) => errorState(err, retry),
    });
    if (destroyed || view !== 'list') return;
    if (listFilters) listFilters.refresh();
    if (data) {
      journeys = data;
      renderSuggestions(suggestBox);
    }
  }

  function emptyJourneys() {
    const fromTemplate = button('Start from a template', { kind: 'primary', iconName: 'path' });
    const blank = button('Start blank', { iconName: 'plus' });
    fromTemplate.addEventListener('click', () => create({ mode: 'template' }));
    blank.addEventListener('click', () => create({ mode: 'blank' }));
    return el('div', { class: 'empty-state jb-empty' }, [
      el('span', { class: 'empty-state__icon' }, icon('path')),
      el('h3', { class: 'empty-state__title', text: 'No journeys yet' }),
      el('p', { class: 'empty-state__text', text: 'A journey is a short route of steps, each with something to read, watch or solve.' }),
      el('p', { class: 'empty-state__text', text: 'Start from a ready-made one for a subject area, or build your own.' }),
      el('div', { class: 'jb-empty__actions' }, [fromTemplate, blank]),
    ]);
  }

  async function renderSuggestions(box) {
    const list = await students();
    if (destroyed || view !== 'list' || !list.length) return;
    const counts = AREAS.map((area) => ({ area, n: list.filter((s) => (s.weak_areas || []).includes(area)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 3);
    const tpl = new Set((templates || []).map((t) => t.area));
    const usable = counts.filter((x) => tpl.has(x.area));
    if (!usable.length) {
      box.replaceChildren();
      return;
    }
    const cards = usable.map(({ area, n }) => {
      const has = (journeys || []).filter((j) => j.area === area);
      const go = button(`Make a journey for all ${n}`, { kind: 'ghost', iconName: 'spark' });
      go.addEventListener('click', () => quickJourney(area));
      return el('li', { class: 'jb-suggest' }, [
        el('p', { class: 'mono jb-suggest__area', text: areaName(area) }),
        el('p', { class: 'jb-suggest__count' }, [el('strong', { class: 'display', text: String(n) }), el('span', { text: n === 1 ? ' student weak' : ' students weak' })]),
        el('p', { class: 'jb-suggest__note', text: has.length
          ? `${has.length} ${has.length === 1 ? 'journey' : 'journeys'} for this area already. This makes a fresh one from the template.`
          : 'No journey for this area yet.' }),
        go,
      ]);
    });
    const node = el('section', { class: 'jb-suggest-wrap', 'aria-labelledby': 'jb-suggest-title' }, [
      el('div', { class: 'jb-suggest-wrap__head' }, [
        el('h2', { class: 'jb-sub', id: 'jb-suggest-title', text: ctx.isClassTeacher ? 'Where the class is weakest' : 'Where your mentees are weakest' }),
        el('p', { class: 'jb-suggest-wrap__text', text: 'From the marks uploaded so far. One click makes a journey from the template and gives it to every student weak in that area.' }),
      ]),
      el('ul', { class: 'jb-suggest-list' }, cards),
    ]);
    box.replaceChildren(node);
    staggerIn(node.querySelectorAll('.jb-suggest'), { y: 16 });
  }

  function renderCards(rows) {
    const areas = Array.from(new Set(rows.map((j) => j.area).filter(Boolean)));
    const areaSelect = el('select', { class: 'jb-select', id: 'jb-filter-area', 'aria-label': 'Subject area' }, [
      el('option', { value: '', text: 'All areas' }),
      ...areas.map((a) => el('option', { value: a, text: areaName(a) })),
    ]);
    areaSelect.value = areas.includes(filterArea) ? filterArea : '';
    const mine = attachedSegmented({
      label: 'Whose journeys', name: 'jb-filter-mine', value: filterMine,
      options: [{ value: 'all', label: 'All' }, { value: 'mine', label: 'Made by me' }],
      onChange: (value) => {
        filterMine = value;
        paint(true);
      },
    });
    const count = el('p', { class: 'mono jb-filters__count', 'aria-live': 'polite' });
    const grid = el('ul', { class: 'jb-cards', 'aria-label': 'Journeys' });
    areaSelect.addEventListener('change', () => {
      filterArea = areaSelect.value;
      paint(true);
    });

    function paint(animate) {
      const shown = rows.filter((j) => (!filterArea || j.area === filterArea) && (filterMine === 'all' || j.mine));
      grid.replaceChildren(...shown.map((j) => el('li', { class: 'jb-cards__item' }, card(j))));
      count.textContent = shown.length === rows.length ? `${rows.length} ${rows.length === 1 ? 'journey' : 'journeys'}` : `${shown.length} of ${rows.length} shown`;
      if (!shown.length) {
        grid.append(el('li', { class: 'jb-cards__none' }, el('p', { text: filterMine === 'mine' ? 'You have not made a journey yet with these filters.' : 'No journeys match these filters.' })));
      }
      if (animate) staggerIn(grid.children, { y: 14, stagger: 0.04 });
    }
    paint(false);
    listFilters = mine;

    return el('div', { class: 'jb-list__wrap' }, [
      el('h2', { class: 'sr-only', text: 'All journeys' }),
      el('div', { class: 'jb-filters', role: 'group', 'aria-label': 'Filter journeys' }, [
        el('label', { class: 'sr-only', for: 'jb-filter-area', text: 'Subject area' }),
        areaSelect,
        mine.node,
        count,
      ]),
      grid,
    ]);
  }

  function miniRoute(n) {
    const count = Math.max(1, Math.min(n, 20));
    const w = 120;
    const h = 28;
    const node = svg('svg', { class: 'jb-card__mini', viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true', focusable: 'false' });
    const pts = Array.from({ length: count }, (_, i) => [count === 1 ? w / 2 : 6 + (i * (w - 12)) / (count - 1), i % 2 ? 8 : 20]);
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length; i += 1) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      d += ` C${(x0 + x1) / 2} ${y0} ${(x0 + x1) / 2} ${y1} ${x1} ${y1}`;
    }
    node.append(svg('path', { d, class: 'jb-card__mini-path' }));
    for (const [x, y] of pts) node.append(svg('circle', { cx: x, cy: y, r: 2.6, class: 'jb-card__mini-dot' }));
    return node;
  }

  function card(j) {
    const open = el('button', { type: 'button', class: 'jb-card__open' }, j.title);
    open.addEventListener('click', () => showJourney(j.id));
    const progressBox = el('div', { class: 'jb-card__progress' });
    const who = el('p', { class: 'jb-card__who' });
    const finishedText = j.completed ? `, ${j.completed} finished` : '';
    who.textContent = j.assigned
      ? `${studentsWord(j.assigned)}${ctx.isClassTeacher ? '' : ' of yours'}${finishedText}`
      : ctx.isClassTeacher ? 'Not given to anyone yet' : 'None of your mentees have it';
    if (j.assigned) {
      progressBox.append(el('span', { class: 'jb-card__bar-skel', 'aria-hidden': 'true' }));
      detailOf(j.id).then((d) => {
        if (destroyed || !progressBox.isConnected) return;
        const rows = d.assignments || [];
        const done = rows.reduce((sum, a) => sum + Math.min(a.done, a.total), 0);
        const total = rows.reduce((sum, a) => sum + a.total, 0);
        progressBox.replaceChildren(progressBar({
          value: total ? Math.round((done / total) * 100) : 0, max: 100, label: 'Steps done, all students together',
          valueText: total ? `${Math.round((done / total) * 100)}%` : '0%', tone: 'excellent',
        }));
      }).catch(() => {
        progressBox.replaceChildren();
      });
    }
    return el('article', { class: 'jb-card', data: { source: j.source, mine: String(Boolean(j.mine)) } }, [
      el('div', { class: 'jb-card__tags' }, [
        j.area ? tag(areaName(j.area), { tone: 'neutral' }) : tag('No area', { tone: 'neutral' }),
        j.source === 'auto' ? tag('Built-in', { tone: 'good', title: 'StudyPath gives this to weak students who have no journey for the area' }) : null,
        j.mine ? tag('Yours', { tone: 'accent' }) : null,
      ]),
      el('h3', { class: 'jb-card__title' }, open),
      el('p', { class: 'jb-card__meta mono', text: `${j.steps} ${j.steps === 1 ? 'step' : 'steps'} · by ${j.created_by || 'a former member of staff'}` }),
      miniRoute(j.steps),
      who,
      progressBox,
      el('span', { class: 'jb-card__go', 'aria-hidden': 'true' }, icon('arrow')),
    ]);
  }

  // ---------- Create ----------

  async function create({ mode = 'template', area, copyFrom, then } = {}) {
    const [tpls] = await Promise.all([loadTemplates()]);
    let list = journeys;
    if (!list) {
      try {
        list = (await api.journeys(cid)).journeys || [];
      } catch {
        list = [];
      }
    }
    await openCreate({
      ctx: ctxOut, templates: tpls, journeys: list, mode, area, copyFrom,
      onCreated: (journey) => {
        details.clear();
        showJourney(journey.id, { detail: journey, then });
      },
    });
  }

  /** One click from a suggestion: template copy, given to everyone weak in the area. */
  async function quickJourney(area) {
    const list = (await students()).filter((s) => (s.weak_areas || []).includes(area));
    const tpl = (templates || []).find((t) => t.area === area);
    if (!tpl || !list.length) return;
    const alert = formAlert();
    const dialog = modal({
      kicker: areaName(area),
      title: `A journey for everyone weak in ${areaName(area).toLowerCase()}`,
      size: 'md',
      content: [
        alert.node,
        el('p', { class: 'dlg__text', text: `This makes "${tpl.title}" (${tpl.steps.length} steps, from the template) and gives it to these ${studentsWord(list.length)}. You can change the steps afterwards.` }),
        el('ul', { class: 'jb-who jb-who--dialog', 'aria-label': 'Who gets it' }, list.map((s) => el('li', { class: 'jb-who__item' }, [
          el('span', { class: 'jb-who__name', text: s.name }),
          el('span', { class: 'jb-who__usn mono', text: s.usn }),
        ]))),
      ],
      actions: [
        { label: 'Cancel', value: undefined },
        {
          label: `Make it and give it to ${list.length}`,
          kind: 'primary',
          onClick: async (close) => {
            alert.clear();
            let made = null;
            try {
              made = (await api.createJourney(cid, { template: area })).journey;
              const result = await api.assign(made.id, { weak_area: area });
              toast(`"${made.title}" given to ${studentsWord(result.assigned)}.`, { kind: 'ok' });
              emit('journeys:changed', { journeyId: made.id, reason: 'created' });
              if (ctx.refreshStudents) ctx.refreshStudents().catch(() => {});
              details.clear();
              close(made);
              showJourney(made.id, { tab: 'students' });
            } catch (error) {
              if (made) {
                alert.show(`The journey was made, but it was not given to the students: ${describeError(error)}`);
                emit('journeys:changed', { journeyId: made.id, reason: 'created' });
              } else {
                alert.show(describeError(error, 'The journey was not made. Try again.'));
              }
            }
          },
        },
      ],
    });
    dialog.node.classList.add('jb-dialog');
  }

  // ---------- Journey view ----------

  function teardownJourney() {
    if (builder) builder.destroy();
    if (progress) progress.destroy();
    builder = null;
    progress = null;
    current = null;
    hooks = null;
  }

  async function showJourney(jid, { detail, tab = 'route', then } = {}) {
    teardownJourney();
    view = 'journey';
    try {
      sessionStorage.setItem(openKey, String(jid));
    } catch {
      // ignore
    }
    const page = el('div', { class: 'jb-journey' });
    const back = el('button', { type: 'button', class: 'jb-back' }, [icon('back'), el('span', { text: 'All journeys' })]);
    back.addEventListener('click', leaveJourney);
    const holder = el('div', { class: 'jb-journey__holder' });
    page.append(back, holder);
    await swap(root, page);
    window.scrollTo({ top: Math.min(window.scrollY, root.getBoundingClientRect().top + window.scrollY - 90), behavior: 'auto' });

    const data = await when(() => (detail ? Promise.resolve(detail) : api.journey(jid).then((d) => d.journey)), {
      into: holder,
      loading: () => skeleton({ kind: 'text', lines: 6, label: 'Loading the journey' }),
      render: (j) => journeyView(j, tab),
      error: (err, retry) => (err.status === 404 ? goneState() : errorState(err, retry)),
    });
    if (destroyed || !data) return;
    if (then) then(data);
  }

  function goneState() {
    const node = errorState({ status: 404, message: 'This journey no longer exists. Someone may have deleted it.' }, null);
    const go = button('Back to all journeys', { iconName: 'back' });
    go.addEventListener('click', () => showList({ focus: true }));
    node.append(go);
    return node;
  }

  async function leaveJourney() {
    if (builder && !(await builder.confirmLeave())) return;
    showList({ focus: true });
  }

  function journeyView(j, startTab) {
    current = j;
    const canEdit = ctx.isClassTeacher || j.mine;
    const readOnlyReason = canEdit ? '' : `Only ${j.source === 'auto' ? 'the class teacher' : `${j.created_by || 'the person who made it'} and the class teacher`} can change this journey. You can still give it to your mentees and follow their progress.`;

    const title = el('h1', { class: 'display jb-journey__title', tabindex: '-1', text: j.title });
    const kicker = el('p', { class: 'mono jb-journey__kicker' });
    const meta = el('p', { class: 'jb-journey__meta' });
    const dirtyMark = el('span', { class: 'jb-dirty mono', hidden: '' }, [el('span', { class: 'jb-dirty__dot', 'aria-hidden': 'true' }), el('span', { text: 'Unsaved' })]);
    function paintHead(d, metaDraft) {
      const area = metaDraft ? metaDraft.area : d.area;
      title.textContent = (metaDraft ? metaDraft.title : d.title).trim() || 'Untitled journey';
      kicker.textContent = [area ? areaName(area) : 'No area', d.source === 'auto' ? 'Built-in' : `Made by ${d.created_by || 'staff'}`, d.mine ? 'Yours' : null].filter(Boolean).join(' · ');
      const rows = d.assignments || [];
      const finished = rows.filter((a) => a.total && a.done >= a.total).length;
      meta.textContent = `${d.steps.length} ${d.steps.length === 1 ? 'step' : 'steps'} · ${studentsWord(rows.length)}${ctx.isClassTeacher ? '' : ' of yours'} on it · ${finished} finished`;
    }
    paintHead(j);

    const give = button('Give to students', { kind: 'primary', iconName: 'users' });
    give.addEventListener('click', () => assign());
    const copy = button('Duplicate', { iconName: 'copy' });
    copy.addEventListener('click', async () => {
      if (builder && builder.dirty) {
        toast('Save or discard your changes first. The copy is made from the saved journey.', { kind: 'info' });
        return;
      }
      create({ mode: 'copy', copyFrom: j.id });
    });
    const del = canEdit ? button('Delete', { kind: 'ghost', iconName: 'trash', className: 'jb-danger-ghost' }) : null;
    if (del) del.addEventListener('click', () => deleteJourney());

    const head = el('header', { class: 'jb-journey__head' }, [
      el('div', { class: 'jb-journey__copy' }, [kicker, el('div', { class: 'jb-journey__line' }, [title, dirtyMark]), meta]),
      el('div', { class: 'jb-journey__actions' }, [give, copy, del]),
    ]);
    if (j.source === 'auto') {
      head.append(el('p', { class: 'jb-journey__auto' }, [icon('info'), el('span', {
        text: `StudyPath gives this built-in journey to students weak in ${areaName(j.area).toLowerCase()} who have no other ${areaName(j.area).toLowerCase()} journey.${canEdit ? ' Your changes reach all of them.' : ''}`,
      })]));
    }

    const routeHost = el('div', { class: 'jb-tabhost' });
    const studentsHost = el('div', { class: 'jb-tabhost' });
    builder = mountBuilder(routeHost, {
      ctx: ctxOut, detail: j, canEdit, readOnlyReason,
      onMeta: (m) => paintHead(current, m),
      onDirty: (d) => {
        dirtyMark.hidden = !d;
      },
      onSaved: (next) => {
        current = { ...current, ...next };
        details.delete(j.id);
        paintHead(current);
        if (progress) progress.setDetail(current);
        updateCount();
      },
      onGone: () => {
        toast('This journey was deleted.', { kind: 'error' });
        emit('journeys:changed', { journeyId: j.id, reason: 'deleted' });
      },
    });
    progress = mountProgress(studentsHost, {
      ctx: ctxOut, detail: j,
      onAssign: () => assign(),
      onChanged: (next) => {
        current = { ...current, assignments: next.assignments };
        details.delete(j.id);
        paintHead(current);
        if (builder) builder.setDetail(current);
        updateCount();
      },
    });

    const t = tabs({
      label: 'Journey',
      items: [
        { id: 'route', label: 'Route' },
        { id: 'students', label: ctx.isClassTeacher ? 'Students' : 'Your mentees', count: (j.assignments || []).length },
      ],
      active: startTab,
      onChange: (id, panel) => {
        panel.replaceChildren(id === 'route' ? routeHost : studentsHost);
        const part = id === 'route' ? builder : progress;
        if (part && part.shown) part.shown();
        if (motionOK) gsap.fromTo(panel.firstChild, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.5, ease: 'expo.out', clearProps: 'transform,opacity' });
      },
    });
    function updateCount() {
      const c = t.node.querySelector('.tabs__tab:last-of-type .tabs__count');
      if (c && current) c.textContent = String((current.assignments || []).length);
    }

    async function assign(preselect = []) {
      if (!current) return;
      const result = await openAssign({ ctx: ctxOut, journey: current, preselect });
      if (!result || destroyed) return;
      await reloadCurrent();
      t.select('students', { focus: false });
      announce(live, `Journey given to ${studentsWord(result.assigned)}.`);
    }
    hooks = { assign, paintHead, updateCount };

    async function deleteJourney() {
      const n = (current.assignments || []).length;
      const ok = await confirmDialog({
        title: `Delete "${current.title}"?`,
        text: n
          ? `${studentsWord(n)}${ctx.isClassTeacher ? '' : ' of yours'} lose this journey and their progress on it. This cannot be undone.`
          : 'Nobody has it yet. This cannot be undone.',
        confirmLabel: 'Delete journey',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteJourney(current.id);
        try {
          sessionStorage.removeItem(`jb-draft:${cid}:${current.id}`);
        } catch {
          // ignore
        }
        toast(`"${current.title}" deleted.`, { kind: 'ok' });
        emit('journeys:changed', { journeyId: current.id, reason: 'deleted' });
        if (ctx.refreshStudents) ctx.refreshStudents().catch(() => {});
        details.clear();
        teardownJourney();
        showList({ focus: true });
      } catch (error) {
        toast(error.status === 403 ? describeError(error) : describeError(error, 'The journey was not deleted. Try again.'), { kind: 'error' });
      }
    }

    requestAnimationFrame(() => title.focus({ preventScroll: true }));
    return el('div', { class: 'jb-journey__inner' }, [head, t.node]);
  }

  let hooks = null; // { assign, paintHead, updateCount } of the open journey

  async function reloadCurrent() {
    if (!current) return;
    details.delete(current.id);
    try {
      const fresh = (await api.journey(current.id)).journey;
      if (destroyed || !current || current.id !== fresh.id) return;
      current = fresh;
      if (builder) builder.setDetail(fresh);
      if (progress) progress.setDetail(fresh);
      if (hooks) {
        hooks.paintHead(fresh);
        hooks.updateCount();
      }
    } catch (error) {
      if (error.status === 404) showList();
    }
  }

  // ---------- "Give a journey to these students" (ctx.params.assignTo) ----------

  async function pickJourneyFor(ids) {
    const everyone = await students();
    const chosen = everyone.filter((s) => ids.includes(s.id));
    if (!chosen.length) {
      toast('Those students are not in your list.', { kind: 'error' });
      return;
    }
    let list = journeys;
    if (!list) {
      try {
        list = (await api.journeys(cid)).journeys || [];
      } catch (error) {
        toast(describeError(error, 'The journeys did not load.'), { kind: 'error' });
        return;
      }
    }
    // The area most of them are weak in, to suggest a template.
    const tally = new Map();
    for (const s of chosen) for (const a of s.weak_areas || []) tally.set(a, (tally.get(a) || 0) + 1);
    const topArea = Array.from(tally.entries()).sort((a, b) => b[1] - a[1])[0];
    const sorted = list.slice().sort((a, b) => (topArea && b.area === topArea[0]) - (topArea && a.area === topArea[0]));

    const radios = sorted.map((j, i) => {
      const id = `jb-pick-j${j.id}`;
      const input = el('input', { type: 'radio', name: 'jb-pick-journey', value: String(j.id), id });
      if (i === 0) input.checked = true;
      return el('div', { class: 'jb-radio-card' }, [
        input,
        el('label', { for: id, class: 'jb-radio-card__label' }, [
          el('span', { class: 'jb-radio-card__dot', 'aria-hidden': 'true' }),
          el('span', { class: 'jb-radio-card__text' }, [
            el('span', { text: j.title }),
            el('span', { class: 'mono jb-radio-card__meta', text: `${j.area ? areaName(j.area) : 'No area'} · ${j.steps} steps` }),
          ]),
        ]),
      ]);
    });
    const makeNew = button(topArea ? `Make a new ${areaName(topArea[0]).toLowerCase()} journey for them` : 'Make a new journey for them', { iconName: 'plus' });
    const dialog = modal({
      kicker: 'Give a journey',
      title: `Give a journey to ${chosen.length === 1 ? chosen[0].name : studentsWord(chosen.length)}`,
      content: [
        el('ul', { class: 'jb-who jb-who--chips', 'aria-label': 'Chosen students' }, chosen.map((s) => el('li', { class: 'jb-who__item' }, [
          el('span', { class: 'jb-who__name', text: s.name }), el('span', { class: 'jb-who__usn mono', text: s.usn }),
        ]))),
        sorted.length
          ? el('fieldset', { class: 'jb-pick-journey' }, [el('legend', { class: 'mono jb-legend', text: 'Which journey' }), ...radios])
          : el('p', { class: 'dlg__text', text: 'There are no journeys yet. Make one for them.' }),
        el('div', { class: 'jb-pick-journey__new' }, makeNew),
      ],
      actions: sorted.length ? [{ label: 'Cancel', value: undefined }, { label: 'Continue', value: 'continue', kind: 'primary' }] : [{ label: 'Cancel', value: undefined }],
    });
    dialog.node.classList.add('jb-dialog');
    makeNew.addEventListener('click', () => dialog.close('new'));
    const answer = await dialog.closed;
    if (destroyed) return;
    if (answer === 'continue') {
      const picked = dialog.node.querySelector('input[name="jb-pick-journey"]:checked');
      const jid = picked ? Number(picked.value) : sorted[0].id;
      showJourney(jid, { tab: 'students', then: () => hooks && hooks.assign(ids) });
    } else if (answer === 'new') {
      create({ mode: 'template', area: topArea ? topArea[0] : undefined, then: () => hooks && hooks.assign(ids) });
    }
  }

  // ---------- Events from other sections ----------

  // Another section changed journeys: reload. The roster or marks changed: only the
  // suggestions depend on them (ctx.refreshStudents() emits 'students:changed' too, also
  // after our own assigning, so this must stay cheap).
  function onJourneys(payload) {
    if (payload && payload.source === SOURCE) return;
    refresh();
  }
  function onRoster() {
    if (destroyed || view !== 'list') return;
    const box = root.querySelector('.jb-suggest-box');
    if (box && journeys) renderSuggestions(box);
  }
  const subscriptions = [['journeys:changed', onJourneys], ['students:changed', onRoster], ['marks:changed', onRoster]];
  for (const [event, handler] of subscriptions) {
    const off = ctx.on ? ctx.on(event, handler) : null;
    if (typeof off === 'function') offs.push(off);
  }

  async function refresh() {
    if (destroyed) return;
    details.clear();
    if (view === 'journey' && current) {
      await reloadCurrent();
    } else {
      journeys = null;
      await showList();
    }
  }

  // ---------- Start ----------

  const assignTo = ctx.params && Array.isArray(ctx.params.assignTo) ? ctx.params.assignTo.map(Number).filter(Number.isInteger) : [];
  let reopen = null;
  try {
    reopen = Number(sessionStorage.getItem(openKey)) || null;
  } catch {
    reopen = null;
  }
  if (assignTo.length) {
    showList().then(() => pickJourneyFor(assignTo));
  } else if (reopen) {
    showJourney(reopen);
  } else {
    showList();
  }

  return {
    refresh,
    destroy() {
      destroyed = true;
      teardownJourney();
      for (const off of offs) off();
      if (gsap) gsap.killTweensOf(root.querySelectorAll('*'));
    },
  };
}
