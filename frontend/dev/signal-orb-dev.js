// Dev harness for js/gl/signal-orb.js (no inline script: strict CSP friendly).
import { createSignalOrb } from '../js/gl/signal-orb.js';

const COLORS = { low: '#ff5a4f', average: '#ffb238', good: '#35e0d0', excellent: '#c8ff4d', idle: '#8792a8' };
const NAMES = ['Low', 'Average', 'Good', 'Excellent'];
const PRESETS = [
  { classIndex: 0, confidence: 0.62, probabilities: [0.62, 0.3, 0.07, 0.01] },
  { classIndex: 1, confidence: 0.55, probabilities: [0.12, 0.55, 0.28, 0.05] },
  { classIndex: 2, confidence: 0.71, probabilities: [0.03, 0.18, 0.71, 0.08] },
  { classIndex: 3, confidence: 0.93, probabilities: [0.0, 0.01, 0.06, 0.93] },
];

const $ = (sel) => document.querySelector(sel);
const ui = {
  stateTag: $('#stateTag'),
  label: $('#resultLabel'),
  prob: $('#probText'),
  overrideTag: $('#overrideTag'),
  conf: $('#confidence'),
  confValue: $('#confValue'),
  override: $('#override'),
  reduced: $('#reduced'),
  fallback: $('#fallback'),
  size: $('#size'),
  mode: $('#rMode'),
  fps: $('#rFps'),
  frame: $('#rFrame'),
  quality: $('#rQuality'),
  buffer: $('#rBuffer'),
  bench: $('#rBench'),
};

let orb = null;
let state = 'idle';
let current = null; // last prediction sent to the orb
let simTimer = 0;
let lastReadout = 0;

function mount() {
  if (orb) orb.destroy();
  // A fresh canvas lets us switch between WebGL2 and the 2D fallback.
  const old = $('#orb');
  const canvas = document.createElement('canvas');
  canvas.id = 'orb';
  canvas.className = 'orb-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Prediction signal orb');
  const px = Number(ui.size.value);
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  old.replaceWith(canvas);

  const params = new URLSearchParams(location.search);
  orb = createSignalOrb(canvas, {
    colors: COLORS,
    maxDpr: 2,
    reducedMotion: ui.reduced.checked,
    cursor: true,
    forceFallback: ui.fallback.checked,
    // dev-only overrides: ?dpr=2 forces the pixel ratio, ?aa=0|1 forces MSAA
    pixelRatio: Number(params.get('dpr')) || undefined,
    antialias: params.has('aa') ? params.get('aa') !== '0' : undefined,
  });
  orb.onFrame = onFrame;
  if (state === 'result' && current) orb.setPrediction(current, { impact: 0 });
  else orb.setState(state);
  orb.setOverride(ui.override.checked);
  window.orb = orb; // console access while developing
  ui.mode.textContent = orb.mode;
  syncButtons();
}

function onFrame(info) {
  const now = performance.now();
  if (now - lastReadout < 250) return;
  lastReadout = now;
  ui.fps.textContent = info.fps ? info.fps.toFixed(0) : '-';
  ui.frame.textContent = info.frameMs ? `${info.frameMs.toFixed(1)} ms (rAF interval)` : '-';
  ui.quality.textContent = String(orb.quality);
  const c = $('#orb');
  ui.buffer.textContent = `${c.width}×${c.height} @ dpr ${(c.width / c.clientWidth).toFixed(2)}`;
}

function setState(next) {
  clearTimeout(simTimer);
  state = next;
  if (next === 'result' && !current) current = PRESETS[3];
  if (next === 'result') orb.setPrediction(current);
  else orb.setState(next);
  syncButtons();
}

function sendPrediction(pred, opts) {
  clearTimeout(simTimer);
  current = { classIndex: pred.classIndex, confidence: pred.confidence, probabilities: pred.probabilities.slice() };
  state = 'result';
  orb.setPrediction(current, opts);
  ui.conf.value = String(current.confidence);
  syncButtons();
}

function syncButtons() {
  document.querySelectorAll('[data-state]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.state === state)));
  document.querySelectorAll('[data-class]').forEach((b) =>
    b.setAttribute('aria-pressed', String(state === 'result' && current && Number(b.dataset.class) === current.classIndex)));
  ui.stateTag.textContent = state;
  if (state === 'result' && current) {
    ui.label.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = NAMES[current.classIndex];
    ui.label.append(b, ` · ${Math.round(current.confidence * 100)}% confidence`);
    ui.prob.textContent = `p = ${current.probabilities.map((p) => p.toFixed(2)).join(' · ')}`;
  } else {
    ui.label.textContent = state === 'thinking' ? 'Running the model…' : 'Waiting for a prediction';
    ui.prob.textContent = 'p = 0.25 · 0.25 · 0.25 · 0.25';
  }
  ui.confValue.textContent = Number(ui.conf.value).toFixed(2);
  ui.overrideTag.textContent = ui.override.checked ? 'ruled by academic policy' : '';
}

// Re-weight the probabilities so the predicted class keeps `conf` and the
// others share the rest in their current proportions.
function withConfidence(pred, conf) {
  const p = pred.probabilities.slice();
  const ci = pred.classIndex;
  const restOld = p.reduce((s, v, i) => (i === ci ? s : s + v), 0);
  const rest = 1 - conf;
  for (let i = 0; i < 4; i++) {
    if (i === ci) p[i] = conf;
    else p[i] = restOld > 0 ? (p[i] / restOld) * rest : rest / 3;
  }
  return { classIndex: ci, confidence: conf, probabilities: p.map((v) => Math.round(v * 1000) / 1000) };
}

document.querySelectorAll('[data-state]').forEach((b) => b.addEventListener('click', () => setState(b.dataset.state)));
document.querySelectorAll('[data-class]').forEach((b) =>
  b.addEventListener('click', () => sendPrediction(PRESETS[Number(b.dataset.class)])));

$('#simulate').addEventListener('click', () => {
  clearTimeout(simTimer);
  state = 'thinking';
  orb.setState('thinking');
  syncButtons();
  simTimer = setTimeout(() => sendPrediction(PRESETS[(Math.random() * 4) | 0]), 1700);
});

ui.conf.addEventListener('input', () => {
  const conf = Number(ui.conf.value);
  ui.confValue.textContent = conf.toFixed(2);
  if (!current) current = PRESETS[3];
  sendPrediction(withConfidence(current, conf), { impact: 0 });
});

ui.override.addEventListener('change', () => {
  orb.setOverride(ui.override.checked);
  syncButtons();
});
ui.reduced.addEventListener('change', mount);
ui.fallback.addEventListener('change', mount);

ui.size.addEventListener('change', () => {
  const px = Number(ui.size.value);
  const c = $('#orb');
  c.style.width = `${px}px`;
  c.style.height = `${px}px`;
  orb.resize();
});

$('#bench').addEventListener('click', () => {
  const dev = orb.__dev;
  if (!dev) {
    ui.bench.textContent = 'n/a (fallback)';
    return;
  }
  const ms = dev.renderFrames(120);
  ui.bench.textContent = `${ms.toFixed(2)} ms/frame (cpu+gpu, 120 frames)`;
});

$('#gpu').addEventListener('click', async () => {
  const dev = orb.__dev;
  if (!dev) return;
  ui.bench.textContent = 'measuring…';
  const r = await dev.measureGpu(90);
  ui.bench.textContent = r ? `gpu ${r.median.toFixed(2)} ms median (${r.min.toFixed(2)}–${r.max.toFixed(2)})` : 'timer query unavailable';
});

$('#lose').addEventListener('click', () => {
  const dev = orb.__dev;
  if (!dev) return;
  const ext = dev.loseContext();
  ui.mode.textContent = 'context lost…';
  setTimeout(() => {
    dev.restoreContext(ext);
    ui.mode.textContent = `${orb.mode} (restored)`;
  }, 900);
});

$('#q0').addEventListener('click', () => {
  if (orb.__dev) orb.__dev.setQuality(0);
});

// ---- console helpers for automated visual checks -------------------------
// __snapshot(seconds): steps the simulation synchronously by `seconds` (60 Hz
// steps, deterministic, independent of rAF throttling in background tabs),
// then copies the frame into an <img> laid over the canvas.
window.__snapshot = (seconds = 0) => {
  const c = $('#orb');
  let img = document.getElementById('snapImg');
  if (!img) {
    img = document.createElement('img');
    img.id = 'snapImg';
    img.alt = '';
    img.style.cssText = 'position:absolute;pointer-events:none;z-index:5';
    document.body.append(img);
  }
  const r = c.getBoundingClientRect();
  Object.assign(img.style, { left: `${r.left + scrollX}px`, top: `${r.top + scrollY}px`, width: `${r.width}px`, height: `${r.height}px` });
  if (orb.__dev) orb.__dev.renderFrames(Math.max(1, Math.round(seconds * 60)));
  img.src = c.toDataURL('image/png');
  return `${c.width}x${c.height}`;
};
window.__clearSnapshot = () => document.getElementById('snapImg')?.remove();
// __hardReload(): refresh the module files in the HTTP cache, then reload.
window.__hardReload = async () => {
  const files = ['../js/gl/signal-orb.js', '../js/gl/orb-math.js', '../js/gl/orb-geometry.js', '../js/gl/orb-shaders.js',
    '../js/gl/orb-fallback.js', './signal-orb-dev.js', './signal-orb.html'];
  await Promise.all(files.map((f) => fetch(f, { cache: 'reload' }).then((r) => r.text())));
  location.reload();
};

mount();
