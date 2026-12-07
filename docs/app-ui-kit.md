# App UI kit (signed-in pages)

Shared look and components for `/login`, `/join`, `/me` and `/classroom`. Plain ES modules, GSAP only,
no build. Styles: `frontend/css/app.css`. Code: `frontend/js/app/`. Every component is shown working in
`frontend/dev/app-kit.html` (served only with `STUDYPATH_DEV_PAGES=1`; `?user=teacher` switches the person).

## Page skeleton

```html
<head>
  ...
  <link rel="stylesheet" href="/css/tokens.css">
  <link rel="stylesheet" href="/css/base.css">
  <link rel="stylesheet" href="/css/app.css">
  <script src="/js/app/preboot.js"></script>          <!-- classic script, in <head> -->
</head>
<body>
  <div class="grain" aria-hidden="true"></div>
  <script src="/vendor/gsap/gsap.min.js" defer></script>
  <script type="module" src="/js/me.js"></script>
</body>
```

```js
import { requireRole, call } from './core/session.js';
import { bootPage, mountShell, when, skeleton, el } from './app/ui.js';

bootPage(async () => {
  const me = await requireRole(['student']);
  const shell = mountShell({
    user: me,
    nav: [
      { id: 'overview', label: 'Overview', icon: 'home' },
      { id: 'journeys', label: 'Journeys', icon: 'path' },
      { id: 'assignments', label: 'Assignments', icon: 'clipboard' },
    ],
    onNavigate: (id) => sections[id](),        // return a Node (or a Promise of one)
    backdrop: { formation: 'nebula', intensity: 0.22 },
  });
});
```

What the plumbing does:

- `preboot.js` hides `[data-intro]` elements until the page animates them in (3.5 s failsafe), and blocks
  native form posts until `window.__appReady` is set. `mountShell` and `bootPage` set it; a page that
  builds its own forms without either must set it itself.
- `bootPage(fn)` runs your start-up; if it throws, everything is shown without animation (never blank).
- Imports: `./app/ui.js` re-exports the whole kit (plus `el`, `$`, `$$` from `core/env.js`). Use
  `core/session.js` for every API call (`call`, `requireRole`, `logout`); the kit does not duplicate it.

## Rules (measured, not taste)

- CSP: no inline script or handlers, nothing external. Inline `style` is allowed but prefer classes.
- Server strings only through `el(tag, { text })` / `textContent`. Never `innerHTML`.
- No `backdrop-filter`, no `mix-blend-mode`, no endless CSS animation (fixed iteration counts only).
  Animate `transform`/`opacity` (and `scale`/`translate`). Never measure layout per frame.
- Reduced motion: every helper checks `motionOK`; content simply appears.
- Copy: plain, short, sentence case, no exclamation marks, no em dashes. Errors say what happened and what to do.

## Shell

`mountShell({ user, nav, onNavigate, backdrop?, home? })` builds the skip link, the fixed top bar
(mark, section links, avatar + name + role, sign out) and `<main id="app-main">`. On phones (<= 760 px)
the links become a bottom tab bar. Sections live in the hash (`#journeys`): Back/Forward work.
Returns `{ main, header, backdrop, show(node), navigate(id), setActive(id), setBadge(id, n), current }`.

- `onNavigate(id, { main, initial })` returns a Node, or renders itself with `shell.show(node)`.
- `show(node, { focus })` swaps `<main>` with the animated hand-over and, after a user switch, focuses the
  first `h1`/`h2` (it adds `tabindex="-1"`).
- Sign out calls `session.logout()` and leaves through a dark curtain to `/login`.
- Page headings: `el('header', { class: 'page-head' }, [kicker p.mono.page-head__kicker, h1.display.page-head__title, p.page-head__text])`;
  use `lines(['Your', el('em', { class: 'serif', text: 'journeys.' })])` inside the `h1` for the masked reveal.
  Layout helper: `.grid` (auto-fill, set `--min` via `el(..., { vars: { '--min': '220px' } })`).

## Motion (`motion.js`)

| Call | Does |
|---|---|
| `staggerIn(nodes, { y, delay, stagger })` | fade and rise one after another |
| `swap(container, node, { axis: 'x', direction })` | old content out, new in; children of a `[data-stagger]` node stagger |
| `revealLines(h1)` / `lines(parts)` | masked line reveal for display headings |
| `intro(root)` | page-load choreography for `[data-intro="lines|rise|fade|panel|stagger"]` |
| `shake(node)` | subtle refusal shake |
| `leave(url)` | curtain to black, then navigate |
| `magnetic(button)` | button leans towards the pointer (desktop) |
| `onFirstView(node, fn)` | run once when it scrolls into view |

## Forms (`forms.js`)

```js
const form = el('form', { novalidate: '' }, [
  field('Journey title', input({ name: 'title', maxlength: 160 }), { hint: 'Up to 160 characters.' }),
  field('New password', passwordInput({ name: 'new_password', autocomplete: 'new-password' })),
  submit,
]);
const alert = formAlert(); form.prepend(alert.node);
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const done = busy(submit, 'Saving');
  try { await call(url, { method: 'POST', json }); buttonDone(submit, 'Saved'); }
  catch (error) {
    done();
    const { unmatched } = setFieldErrors(form, error.fields);   // API `fields` -> inputs (by name)
    alert.show(Object.values(unmatched).join(' ') || describeError(error));
    shake(form);
  }
});
```

- `field(label, control, { hint, error, optional })`: label `for`, hint and error linked by `aria-describedby`,
  error line is `aria-live`. `control` may be an input/select/textarea or a `passwordInput()` wrapper.
- `setFieldError(control, msg)` / `clearFieldErrors(root)`; `setFieldErrors` matches names like `steps[2].resource_url`
  (or `[data-field]`), focuses the first, returns `{ first, unmatched }`.
- `busy(button, label)` returns `done()`; `buttonDone(button, label)` draws a check. `describeError(err)` explains offline.
- `formAlert(existingNode?)` -> `{ node, show(msg, { kind: 'error'|'info'|'ok', action: { label, href|onClick } }), clear() }`.
- Fields written in HTML follow the same markup (see `login.html`) and get the same helpers.

## Overlays (`overlays.js`)

- `toast(message, { kind: 'ok'|'error'|'info' })` -> `{ dismiss }`. Errors use an assertive live region.
- `confirmDialog({ title, text, confirmLabel, danger })` -> `Promise<boolean>`. With `danger`, Cancel has focus.
- `modal({ title, kicker, content, actions: [{ label, kind, value, onClick(close) }], size: 'sm'|'md'|'lg' })`
  -> `{ node, body, close(value), closed }`. Native `<dialog>`: Esc, inert page, Tab kept inside, focus returns.
  An `onClick` may return a Promise; the button is busy until it settles.
- `drawer(options)`: same API, a side panel (a bottom sheet on phones) for detail views.

## Data display (`data.js`, `table.js`)

| Builder | Notes |
|---|---|
| `card({ kicker, title, body, foot, tone })` | `tone` adds a coloured edge |
| `stat({ label, value, decimals, suffix, hint, tone })` | counts up on first view; `null` shows "–" |
| `progressBar({ value, max, label, tone })` | `role="progressbar"`, fills once on view |
| `progressRing({ value, max, size, label, center, tone })` | SVG, stroke-dashoffset once on view |
| `levelChip('weak'|'watch'|'steady'|'strong')` | word + colour + dot shape |
| `riskChip('high'|'medium'|'low'|null)` | `null` = "No marks yet" |
| `tag(text, { tone })` | tones: `low`, `average`, `good`, `excellent`, `neutral`, `accent` |
| `avatar(name, { size })` | initials, stable colour |
| `emptyState({ title, text, action, icon })`, `errorState(err, retry)` | 401 offers sign-in |
| `skeleton({ kind: 'text'|'cards'|'stats'|'table' })` | shimmer runs 5 times, then rests |
| `tabs({ label, items: [{ id, label, count }], active, onChange(id, panel) })` | ARIA tabs, arrows/Home/End |
| `segmented({ label, name, options, value, onChange })` | native radios underneath |
| `dropZone({ accept: ['.csv'], maxBytes, title, onFile })` | click or drop; checks type, size, empty |
| `dataTable({ columns, rows, filter, onRowClick, empty, maxHeight, sort })` | sticky header, `aria-sort`, filter; `.setRows()` |

`when(() => call('/api/me/journeys'), { into, loading, render, isEmpty, empty, error })` shows a skeleton
(after 120 ms), then the rendered node, the empty state or an error with "Try again".

Formatting (`format.js`): `formatDate`, `formatDue` ("Due in 3 days", "2 days late"), `formatPercent`,
`formatNumber`, `formatBytes`, `formatTrend`, `initials`, `plural`, and the contract's labels `AREA_LABEL`/`areaLabel`,
`LEVELS`, `RISKS`, `STEP_KIND_LABEL`, `ROLE_LABEL`. Icons: `icon(name)`, names in `ICONS`.

## Backdrop (`backdrop.js`)

`mountBackdrop(canvas, { formation, intensity, offset, pointer })` -> `{ field, ready, setFormation(name, { duration }), setIntensity(v), setOffset(x, y), destroy() }`.
Returns at once; loads `/assets/data/cohort.*` and the WebGL module in the background and fades in.
Without WebGL2 or data it does nothing (plain dark page). Formations: `nebula`, `scatter`, `clusters`,
`columns`, `orbit`. The shell mounts one for you with `backdrop: {...}`; keep intensity around 0.2 behind content.
