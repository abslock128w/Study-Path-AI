// Formatting and the fixed labels of the classroom contract (docs/classroom-api.md).
// Every function returns plain text: put it in the page with el(..., { text }) or textContent.

const LOCALE = 'en-IN';
const dateFormat = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Shown wherever a number is missing (an en dash, not an em dash). */
export const NONE = '–';

/** "2026-12-20" is a calendar day: read it as local midnight, not UTC, so it never shifts a day. */
function toDate(value) {
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(value);
}

/** formatDate('2026-12-20') -> "20 Dec 2026"; formatDate(iso, { time: true }) -> "8 Dec 2026, 3:00 pm" */
export function formatDate(value, { time = false } = {}) {
  if (value === null || value === undefined || value === '') return NONE;
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return NONE;
  return (time ? dateTimeFormat : dateFormat).format(date);
}

/** Whole days from today to a date (negative = in the past). */
export function daysFromToday(value) {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date();
  const a = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const b = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((b - a) / 86400000);
}

/** formatDue('2026-12-20') -> "Due in 12 days" | "Due tomorrow" | "Due today" | "3 days late" | "No due date" */
export function formatDue(value) {
  if (!value) return 'No due date';
  const days = daysFromToday(value);
  if (days === null) return 'No due date';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days > 1) return `Due in ${days} days`;
  if (days === -1) return '1 day late';
  return `${-days} days late`;
}

/** formatPercent(61.43) -> "61%"; formatPercent(61.43, { decimals: 1 }) -> "61.4%"; null -> "–" */
export function formatPercent(value, { decimals = 0 } = {}) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return NONE;
  return `${Number(value).toFixed(decimals)}%`;
}

export function formatNumber(value, { decimals = 0 } = {}) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return NONE;
  return new Intl.NumberFormat(LOCALE, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Number(value));
}

/** formatBytes(120133) -> "117 KB" */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** "a trend of -3.5" -> "Falling 3.5 points a semester" */
export function formatTrend(points) {
  const v = Number(points);
  if (!Number.isFinite(v) || Math.abs(v) < 0.05) return 'Holding steady';
  return `${v > 0 ? 'Rising' : 'Falling'} ${Math.abs(v).toFixed(1)} points a semester`;
}

/** "Asha Rao" -> "AR"; "1AB22CS001" -> "1A" */
export function initials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0];
  return letters.toUpperCase();
}

export function plural(count, one, many = `${one}s`) {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

// ---------- Labels from the contract ----------

export const ROLE_LABEL = { student: 'Student', mentor: 'Mentor', teacher: 'Teacher', admin: 'Admin' };

/** Subject areas (section 4 of the contract). */
export const AREA_LABEL = {
  mathematics: 'Mathematics', programming: 'Programming', ai_data: 'AI and data', systems: 'Systems',
  theory: 'Theory', electronics: 'Electronics', electrical: 'Electrical', mechanical: 'Mechanical',
  civil: 'Civil', science: 'Science', language: 'Language', management: 'Management', project: 'Project',
};

export const areaLabel = (area) => AREA_LABEL[area] || String(area || '').replace(/_/g, ' ');

/** Area level: weak / watch / steady / strong. tone picks the colour, label is always shown. */
export const LEVELS = {
  weak: { label: 'Weak', tone: 'low' },
  watch: { label: 'Watch', tone: 'average' },
  steady: { label: 'Steady', tone: 'good' },
  strong: { label: 'Strong', tone: 'excellent' },
};

/** Overall or forecast risk: high / medium / low / null (no marks). */
export const RISKS = {
  high: { label: 'High risk', tone: 'low' },
  medium: { label: 'Medium risk', tone: 'average' },
  low: { label: 'Low risk', tone: 'good' },
  none: { label: 'No marks yet', tone: 'neutral' },
};

/** Journey step kinds. */
export const STEP_KIND_LABEL = {
  read: 'Read', watch: 'Watch', practice: 'Practise', paper: 'Solve a paper',
  assignment: 'Assignment', quiz: 'Quiz', meet: 'Meet',
};
