// The UI kit for the signed-in pages, in one import:
//   import { mountShell, toast, modal, field, dataTable, when, ... } from './app/ui.js';
// Reference and usage: docs/app-ui-kit.md. Styles: css/app.css.

export { el, $, $$ } from '../core/env.js';
export { icon, ICONS } from './icons.js';
export {
  formatDate, formatDue, daysFromToday, formatPercent, formatNumber, formatBytes, formatTrend, initials, plural, NONE,
  ROLE_LABEL, AREA_LABEL, areaLabel, LEVELS, RISKS, STEP_KIND_LABEL,
} from './format.js';
export { motionOK, staggerIn, revealLines, lines, intro, swap, shake, leave, magnetic, onFirstView, endBoot } from './motion.js';
export {
  field, input, passwordInput, enhancePassword, setFieldError, setFieldErrors, clearFieldErrors, formAlert, busy,
  buttonDone, describeError, controlOf,
} from './forms.js';
export { toast, modal, drawer, confirmDialog } from './overlays.js';
export {
  card, stat, progressBar, progressRing, tag, levelChip, riskChip, avatar, emptyState, errorState, skeleton, when,
  tabs, segmented, dropZone,
} from './data.js';
export { dataTable } from './table.js';
export { mountShell } from './shell.js';
export { mountBackdrop } from './backdrop.js';
export { bootPage, revealAll } from './page.js';
