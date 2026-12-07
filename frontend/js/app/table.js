// Data table: sticky header, sortable columns, a text filter and an empty state.
//
//   const table = dataTable({
//     caption: 'Roster',
//     columns: [
//       { key: 'usn', label: 'USN', sortable: true, mono: true },
//       { key: 'name', label: 'Name', sortable: true },
//       { key: 'average', label: 'Average', sortable: true, align: 'end', render: (row) => formatPercent(row.average) },
//       { key: 'risk', label: 'Risk', sortable: true, value: (row) => RISK_ORDER[row.risk], render: (row) => riskChip(row.risk) },
//     ],
//     rows: students,
//     filter: { placeholder: 'Name or USN', keys: ['name', 'usn'] },
//     onRowClick: (row) => openStudent(row.id),     // the first cell becomes a button
//     empty: { title: 'No students yet', text: 'Import the roster to get started.' },
//   });
//   section.append(table.node);
//   table.setRows(newRows);
//
// render(row) may return a string (shown as text) or a Node. value(row) is what sorting and
// filtering use (defaults to row[key]).

import { el } from '../core/env.js';
import { icon } from './icons.js';
import { emptyState } from './data.js';
import { staggerIn } from './motion.js';

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compare(a, b) {
  const an = a === null || a === undefined || a === '';
  const bn = b === null || b === undefined || b === '';
  if (an || bn) return an && bn ? 0 : an ? 1 : -1; // empty values always last
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

let tableId = 0;

export function dataTable({ columns, rows = [], caption, filter, onRowClick, empty, rowKey = 'id', maxHeight, sort } = {}) {
  const id = `tbl-${(tableId += 1)}`;
  let data = rows.slice();
  let sortKey = sort ? sort.key : null;
  let sortDir = sort ? sort.dir || 'asc' : 'asc';
  let query = '';

  const valueOf = (column, row) => (column.value ? column.value(row) : row[column.key]);

  // ----- header
  const headCells = columns.map((column) => {
    const th = el('th', { scope: 'col', class: column.align === 'end' ? 'is-end' : '', style: column.width ? `width:${column.width}` : undefined });
    if (column.sortable) {
      const button = el('button', { type: 'button', class: 'tbl__sort' }, [el('span', { text: column.label }), icon('sort', { className: 'tbl__sort-icon' })]);
      button.addEventListener('click', () => {
        if (sortKey === column.key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else {
          sortKey = column.key;
          sortDir = 'asc';
        }
        render(true);
      });
      th.append(button);
    } else th.textContent = column.label;
    return th;
  });
  const thead = el('thead', {}, el('tr', {}, headCells));
  const tbody = el('tbody');
  const table = el('table', { class: 'tbl__table', id }, [caption ? el('caption', { class: 'sr-only', text: caption }) : null, thead, tbody]);
  const scroller = el('div', { class: 'tbl__scroll', tabindex: '0', 'aria-label': caption || 'Table', role: 'region', vars: maxHeight ? { '--tbl-max': maxHeight } : undefined }, table);
  const count = el('p', { class: 'tbl__count mono', 'aria-live': 'polite' });
  const emptyBox = el('div', { class: 'tbl__empty', hidden: '' });

  // ----- filter
  let filterBar = null;
  if (filter) {
    const input = el('input', {
      type: 'search', class: 'tbl__filter-input', placeholder: filter.placeholder || 'Filter', autocomplete: 'off',
      spellcheck: 'false', maxlength: '80', 'aria-controls': id, 'aria-label': filter.label || 'Filter the table',
    });
    let timer = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        query = input.value.trim().toLowerCase();
        render(false);
      }, 120);
    });
    filterBar = el('label', { class: 'tbl__filter' }, [icon('search'), input]);
  }

  function matches(row) {
    if (!query) return true;
    const keys = (filter && filter.keys) || columns.map((column) => column.key);
    return keys.some((key) => {
      const column = columns.find((c) => c.key === key);
      const value = column ? valueOf(column, row) : row[key];
      return value !== null && value !== undefined && String(value).toLowerCase().includes(query);
    });
  }

  function cellFor(column, row, first) {
    let content = column.render ? column.render(row) : valueOf(column, row);
    if (content === null || content === undefined || content === '') content = '–';
    const node = typeof content === 'object' && content.nodeType ? content : document.createTextNode(String(content));
    const td = el('td', { class: [column.align === 'end' ? 'is-end' : '', column.mono ? 'is-mono' : ''].join(' ').trim() || undefined });
    if (first && onRowClick) {
      const open = el('button', { type: 'button', class: 'tbl__open' }, [node, icon('chevron', { className: 'tbl__chev' })]);
      open.addEventListener('click', (event) => {
        event.stopPropagation();
        onRowClick(row);
      });
      td.append(open);
    } else td.append(node);
    return td;
  }

  function render(animate) {
    let list = data.filter(matches);
    if (sortKey) {
      const column = columns.find((c) => c.key === sortKey);
      list = list.slice().sort((a, b) => compare(valueOf(column, a), valueOf(column, b)) * (sortDir === 'asc' ? 1 : -1));
    }
    columns.forEach((column, i) => {
      const th = headCells[i];
      if (!column.sortable) return;
      if (column.key === sortKey) th.setAttribute('aria-sort', sortDir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    const trs = list.map((row) => {
      const tr = el('tr', { data: row[rowKey] !== undefined ? { key: String(row[rowKey]) } : undefined }, columns.map((column, i) => cellFor(column, row, i === 0)));
      if (onRowClick) {
        tr.classList.add('is-clickable');
        tr.addEventListener('click', () => onRowClick(row));
      }
      return tr;
    });
    tbody.replaceChildren(...trs);
    const total = data.length;
    count.textContent = query ? `${list.length} of ${total} shown` : `${total} ${total === 1 ? 'row' : 'rows'}`;
    const isEmpty = list.length === 0;
    emptyBox.hidden = !isEmpty;
    scroller.hidden = isEmpty;
    if (isEmpty) {
      emptyBox.replaceChildren(query
        ? emptyState({ icon: 'search', title: 'Nothing matches', text: 'Try fewer letters, or clear the filter.' })
        : emptyState({ title: 'Nothing here yet', ...(empty || {}) }));
    }
    if (animate) staggerIn(trs.slice(0, 24), { y: 10, stagger: 0.018, duration: 0.6 });
  }

  render(false);

  const node = el('div', { class: 'tbl' }, [
    el('div', { class: 'tbl__bar' }, [filterBar, count]),
    scroller,
    emptyBox,
  ]);

  return {
    node,
    setRows(next, { animate = true } = {}) {
      data = (next || []).slice();
      render(animate);
    },
    get rows() {
      return data.slice();
    },
  };
}
