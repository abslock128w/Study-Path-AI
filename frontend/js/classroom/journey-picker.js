// A searchable checklist of students with risk and weak-area chips. Used to give a journey to
// hand-picked students and to set an assignment for chosen students.
//
//   const picker = studentPicker({ students, selected: [12, 14], locked: new Map([[3, 'Has it']]), area: 'mathematics' });
//   form.append(picker.node);  picker.selected -> [12, 14]

import { el, riskChip, avatar } from '../app/ui.js';
import { areaName, jbIcon, announce } from './journey-common.js';

let pickerId = 0;

export function studentPicker({ students: all = [], selected = [], locked = new Map(), area = null, label = 'Students', onChange } = {}) {
  const id = `jb-pick-${(pickerId += 1)}`;
  // Students chosen elsewhere (ctx.params.assignTo) come first, so the teacher sees them.
  const first = new Set(selected);
  const students = [...all.filter((s) => first.has(s.id)), ...all.filter((s) => !first.has(s.id))];
  const chosen = new Set(selected.filter((sid) => students.some((s) => s.id === sid)));
  let lockedMap = locked;
  let query = '';

  const search = el('input', {
    type: 'search', id: `${id}-q`, class: 'jb-pick__search', placeholder: 'Name, USN or weak area', autocomplete: 'off',
    spellcheck: 'false', maxlength: '80', 'aria-controls': `${id}-list`,
  });
  const status = el('p', { class: 'jb-pick__status mono', 'aria-live': 'polite' });
  const list = el('ul', { class: 'jb-pick__list', id: `${id}-list`, 'aria-label': label });
  const live = el('p', { class: 'sr-only', 'aria-live': 'polite' });

  const high = students.filter((s) => s.risk === 'high');
  const weak = area ? students.filter((s) => (s.weak_areas || []).includes(area)) : [];
  const quick = el('div', { class: 'jb-pick__quick', role: 'group', 'aria-label': 'Quick select' });
  const quickButton = (text, group) => {
    const b = el('button', { type: 'button', class: 'jb-chip-btn' }, [jbIcon('plus'), el('span', { text })]);
    b.addEventListener('click', () => {
      let added = 0;
      for (const s of group) {
        if (!lockedMap.has(s.id) && !chosen.has(s.id)) {
          chosen.add(s.id);
          added += 1;
        }
      }
      render();
      announce(live, added ? `${added} added. ${chosen.size} selected.` : 'They are all selected already.');
      changed();
    });
    return b;
  };
  if (high.length) quick.append(quickButton(`High risk (${high.length})`, high));
  if (weak.length) quick.append(quickButton(`Weak in ${areaName(area)} (${weak.length})`, weak));
  const clear = el('button', { type: 'button', class: 'jb-chip-btn' }, [jbIcon('close'), el('span', { text: 'Clear' })]);
  clear.addEventListener('click', () => {
    chosen.clear();
    render();
    announce(live, 'Selection cleared.');
    changed();
  });
  quick.append(clear);

  function matches(s) {
    if (!query) return true;
    const hay = [s.name, s.usn, ...(s.weak_areas || []).map(areaName)].join(' ').toLowerCase();
    return hay.includes(query);
  }

  function row(s) {
    const isLocked = lockedMap.has(s.id);
    const box = el('input', { type: 'checkbox', class: 'jb-pick__box', value: String(s.id), id: `${id}-s${s.id}` });
    box.checked = isLocked || chosen.has(s.id);
    box.disabled = isLocked;
    box.addEventListener('change', () => {
      if (box.checked) chosen.add(s.id);
      else chosen.delete(s.id);
      updateStatus();
      changed();
    });
    const areas = (s.weak_areas || []);
    const chips = areas.slice(0, 3).map((a) => el('span', { class: 'jb-area-chip mono', text: areaName(a) }));
    if (areas.length > 3) chips.push(el('span', { class: 'jb-area-chip jb-area-chip--more mono', text: `+${areas.length - 3}`, title: areas.slice(3).map(areaName).join(', ') }));
    return el('li', { class: 'jb-pick__item', data: { locked: String(isLocked) } }, el('label', { class: 'jb-pick__row', for: box.id }, [
      box,
      el('span', { class: 'jb-pick__check', 'aria-hidden': 'true' }, jbIcon('check')),
      avatar(s.name, { size: 32 }),
      el('span', { class: 'jb-pick__who' }, [
        el('span', { class: 'jb-pick__name', text: s.name }),
        el('span', { class: 'jb-pick__usn mono', text: s.usn }),
      ]),
      el('span', { class: 'jb-pick__chips' }, [
        isLocked ? el('span', { class: 'tag mono jb-has', data: { tone: 'accent' } }, [jbIcon('check'), el('span', { text: lockedMap.get(s.id) })]) : null,
        riskChip(s.risk),
        ...chips,
      ]),
    ]));
  }

  function updateStatus() {
    const shown = students.filter(matches).length;
    const parts = [`${chosen.size} selected`];
    if (query) parts.push(`${shown} of ${students.length} shown`);
    status.textContent = parts.join(' · ');
  }

  function render() {
    const rows = students.filter(matches).map(row);
    list.replaceChildren(...(rows.length ? rows : [el('li', { class: 'jb-pick__none', text: query ? 'Nobody matches. Try fewer letters.' : 'No students yet.' })]));
    updateStatus();
  }

  let timer = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      query = search.value.trim().toLowerCase();
      render();
    }, 100);
  });

  function changed() {
    if (onChange) onChange(Array.from(chosen));
  }

  render();

  const node = el('div', { class: 'jb-pick' }, [
    el('div', { class: 'jb-pick__bar' }, [
      el('label', { class: 'jb-pick__label', for: search.id }, [jbIcon('search'), el('span', { class: 'sr-only', text: `Search ${label.toLowerCase()}` })]),
      search,
    ]),
    quick,
    status,
    list,
    live,
  ]);

  return {
    node,
    get selected() {
      return Array.from(chosen);
    },
    setLocked(map) {
      lockedMap = map;
      for (const sid of map.keys()) chosen.delete(sid);
      render();
    },
    focus() {
      search.focus();
    },
  };
}
