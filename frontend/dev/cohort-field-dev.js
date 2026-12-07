// Dev harness for frontend/js/gl/cohort-field.js (served at /dev/cohort-field.html).
import { createCohortField } from '../js/gl/cohort-field.js';

const $ = (id) => document.getElementById(id);
const canvas = $('field');
const CLASS_NAMES = ['Low', 'Average', 'Good', 'Excellent'];
const COLORS = {
  low: '#ff5a4f', average: '#ffb238', good: '#35e0d0', excellent: '#c8ff4d',
  neutral: '#cfd6e4', focus: '#ffffff',
};
const CLASS_HEX = [COLORS.low, COLORS.average, COLORS.good, COLORS.excellent];

const [bin, meta] = await Promise.all([
  fetch('../assets/data/cohort.bin').then((r) => r.arrayBuffer()),
  fetch('../assets/data/cohort.json').then((r) => r.json()),
]);
const data = new Uint8Array(bin);
const stride = meta.stride || 7;
const count = Math.min(Number.isFinite(meta.count) ? meta.count : Infinity, Math.floor(data.length / stride));

const state = { progress: 0, colorMix: 1, intensity: 1, offsetX: 0, highlight: null, focus: null, reduced: false, running: true };
let field = null;
let dragging = false;

function create() {
  if (field) field.destroy();
  field = createCohortField(canvas, {
    data, stride, count, colors: COLORS, maxDpr: 2, reducedMotion: state.reduced, measureGpu: true,
    initial: { progress: state.progress, colorMix: state.colorMix, intensity: state.intensity, offset: [state.offsetX, 0] },
  });
  field.setHighlight(state.highlight);
  if (state.focus) field.setFocus(state.focus);
  field.onFrame = onFrame;
  if (!state.running) field.stop();
  window.field = field; // for console debugging
}

// ------------------------------------------------------------------ controls
field = null;
create();

const formWrap = $('formations');
field.formations.forEach((name) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = name;
  b.addEventListener('click', () => {
    field.setFormation(name, { duration: 1.6 }).then((done) => console.log('[harness] setFormation', name, '->', done));
  });
  formWrap.appendChild(b);
});

$('progress').addEventListener('pointerdown', () => { dragging = true; });
window.addEventListener('pointerup', () => { dragging = false; });
$('progress').addEventListener('input', (e) => {
  state.progress = +e.target.value;
  $('progressVal').textContent = state.progress.toFixed(3);
  field.setProgress(state.progress);
});
$('colorMix').addEventListener('input', (e) => {
  state.colorMix = +e.target.value;
  $('colorMixVal').textContent = state.colorMix.toFixed(2);
  field.setColorMix(state.colorMix);
});
$('intensity').addEventListener('input', (e) => {
  state.intensity = +e.target.value;
  $('intensityVal').textContent = state.intensity.toFixed(2);
  field.setIntensity(state.intensity);
});
$('offset').addEventListener('input', (e) => {
  state.offsetX = +e.target.value;
  $('offsetVal').textContent = state.offsetX.toFixed(2);
  field.setOffset(state.offsetX, 0);
});
$('highlight').addEventListener('change', (e) => {
  state.highlight = e.target.value === '' ? null : +e.target.value;
  field.setHighlight(state.highlight);
});

function randomStudent() {
  const n = Math.floor(data.length / stride);
  const i = Math.floor(Math.random() * n), o = i * stride;
  return {
    attendance: data[o], previous_marks: data[o + 1], study_hours: data[o + 2] / 10,
    assignment_score: data[o + 3], internal_score: data[o + 4], backlogs: data[o + 5], classIndex: Math.min(3, data[o + 6]),
  };
}
$('focusRandom').addEventListener('click', () => {
  state.focus = randomStudent();
  field.setFocus(state.focus);
  const s = state.focus;
  $('focusInfo').textContent = `att ${s.attendance} · marks ${s.previous_marks} · ${s.study_hours}h · ${CLASS_NAMES[s.classIndex]}`;
});
$('focusClear').addEventListener('click', () => { state.focus = null; field.setFocus(null); $('focusInfo').textContent = ''; });
$('reduced').addEventListener('change', (e) => { state.reduced = e.target.checked; create(); });
$('overlay').addEventListener('change', (e) => { $('anchors').style.display = e.target.checked ? 'block' : 'none'; });
$('text').addEventListener('change', (e) => { $('copy').style.display = e.target.checked ? 'block' : 'none'; });
$('anchors').style.display = 'none';

let loseExt = null;
$('loseCtx').addEventListener('click', () => {
  const gl = canvas.getContext('webgl2');
  loseExt = gl && gl.getExtension('WEBGL_lose_context');
  if (loseExt) loseExt.loseContext();
});
$('restoreCtx').addEventListener('click', () => { if (loseExt) loseExt.restoreContext(); });
$('toggleRun').addEventListener('click', (e) => {
  state.running = !state.running;
  if (state.running) field.start(); else field.stop();
  e.target.textContent = state.running ? 'stop' : 'start';
});

// pointer -> NDC (relative to the canvas box)
window.addEventListener('pointermove', (e) => {
  if (e.target.closest && e.target.closest('#panel')) { field.setPointer(null); return; }
  const r = canvas.getBoundingClientRect();
  field.setPointer(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
});
document.documentElement.addEventListener('pointerleave', () => field.setPointer(null));

// ------------------------------------------------------------------ anchors overlay (pooled DOM)
const layer = $('anchors');
const pool = new Map();
function el(key, css) {
  let d = pool.get(key);
  if (!d) {
    d = document.createElement('div');
    d.style.cssText = 'position:absolute;left:0;top:0;box-sizing:border-box;font:11px/1.2 ui-monospace,Menlo,monospace;white-space:nowrap;' + css;
    layer.appendChild(d);
    pool.set(key, d);
  }
  return d;
}
function line(key, a, b, color) {
  const d = el(key, `height:0;border-top:1px dashed ${color};transform-origin:0 0;`);
  const dx = b.x - a.x, dy = b.y - a.y;
  d.style.width = Math.hypot(dx, dy) + 'px';
  d.style.transform = `translate(${a.x}px,${a.y}px) rotate(${Math.atan2(dy, dx)}rad)`;
}
function label(key, x, y, text, color) {
  const d = el(key, `color:${color};text-shadow:0 0 4px #000;`);
  d.textContent = text;
  d.style.transform = `translate(${x}px,${y}px)`;
}
function drawAnchors(a) {
  const s = a.scatter;
  line('sx', s.origin, s.xAxisEnd, '#ffffffaa');
  line('sy', s.origin, s.yAxisEnd, '#ffffffaa');
  line('sz', s.zAxisStart, s.zAxisEnd, '#ffffff66');
  label('sxl', s.xAxisEnd.x + 6, s.xAxisEnd.y - 6, `Attendance ${s.xRange[1]} →`, '#fff');
  label('syl', s.yAxisEnd.x - 4, s.yAxisEnd.y - 16, `↑ Prev. marks ${s.yRange[1]}`, '#fff');
  label('szl', s.zAxisEnd.x + 6, s.zAxisEnd.y + 2, `Study ${s.zRange[1]}h`, '#fff');
  label('so', s.origin.x - 22, s.origin.y + 4, `${s.xRange[0]}`, '#aab');
  a.clusters.forEach((c, i) => {
    const d = el('c' + i, 'border-radius:50%;');
    d.style.border = `1px solid ${CLASS_HEX[i]}`;
    d.style.width = d.style.height = 2 * c.r + 'px';
    d.style.transform = `translate(${c.x - c.r}px,${c.y - c.r}px)`;
    label('cl' + i, c.x - 30, c.y + c.r + 6, `${CLASS_NAMES[i]} ${c.count}`, CLASS_HEX[i]);
  });
  a.columns.forEach((c, i) => {
    const d = el('k' + i, '');
    d.style.border = `1px solid ${CLASS_HEX[i]}`;
    d.style.width = Math.max(1, c.w) + 'px';
    d.style.height = Math.max(1, c.yBottom - c.yTop) + 'px';
    d.style.transform = `translate(${c.x - c.w / 2}px,${c.yTop}px)`;
    label('kl' + i, c.x - 24, c.yBottom + 8, `${CLASS_NAMES[i]} ${c.count}`, CLASS_HEX[i]);
  });
  const f = el('focus', 'width:18px;height:18px;border:1px solid #fff;');
  if (a.focus) { f.style.display = 'block'; f.style.transform = `translate(${a.focus.x - 9}px,${a.focus.y - 9}px)`; } else f.style.display = 'none';
}

// ------------------------------------------------------------------ per-frame UI
let uiTick = 0;
function onFrame(info) {
  if (!dragging) {
    $('progress').value = info.progress;
    $('progressVal').textContent = info.progress.toFixed(3);
  }
  if ((uiTick++ & 7) === 0) {
    const d = field.debug;
    $('fps').textContent = `${info.fps} fps`;
    $('dbg').textContent = `${d.mode}${d.hdr ? ' · hdr' : ''}${d.bloom ? ' · bloom' : ''} · q${d.level} (${d.scale})\n` +
      `${d.bufW}×${d.bufH} @${d.dpr.toFixed(2)} · ${d.frameMs}ms${d.gpuMs != null ? ' · gpu ' + d.gpuMs + 'ms' : ''}\n` +
      `${d.count} students · ${d.classCounts.join('/')}`;
  }
  if (layer.style.display !== 'none') drawAnchors(field.getAnchors());
}
