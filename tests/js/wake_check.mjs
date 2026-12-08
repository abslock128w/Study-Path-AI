// Checks of the cursor wake (frontend/js/gl/cohort-wake.js). Run by tests/test_wake.py:
//   node wake_check.mjs <path to a .mjs copy of cohort-wake.js>
// Prints one JSON object of measurements; the Python test asserts on it.
import { pathToFileURL } from 'node:url';

const { createWake, stepWake, WAKE_SAMPLES: N, WAKE_RADIUS } = await import(pathToFileURL(process.argv[2]).href);
const ASPECT = 1.6;

function run(hz, eventHz, seconds, cursor) {
  const w = createWake(), T = new Float32Array(N * 4), V = new Float32Array(N * 2);
  const dt = 1 / hz;
  let presence = 0, prev = null, prev2 = null, fade = 0, jerk = 0, lag = 0, tx = 0, ty = 0;
  for (let f = 0; f < seconds * hz; f++) {
    const t = f * dt;
    [tx, ty] = cursor(Math.floor(t * eventHz) / eventHz);      // the last pointer event before this frame
    presence += (1 - presence) * (1 - Math.exp(-3.5 * dt));
    stepWake(w, T, V, true, tx, ty, ASPECT, presence, dt);
    if (prev2 && t > 1.5) {
      for (let i = 0; i < N; i++) {
        const k = i * 4, z = T[k + 2];
        // change of strength per 1/60 s, and change of velocity per (1/60 s)^2 weighted by strength
        fade = Math.max(fade, Math.abs(z - prev[k + 2]) * hz / 60);
        const ax = (T[k] - 2 * prev[k] + prev2[k]) * ASPECT, ay = T[k + 1] - 2 * prev[k + 1] + prev2[k + 1];
        jerk = Math.max(jerk, Math.hypot(ax, ay) * z * hz * hz / 3600);
      }
      lag = Math.max(lag, Math.hypot((T[0] - tx) * ASPECT, T[1] - ty));
    }
    prev2 = prev; prev = T.slice();
  }
  return { fade, jerk, lag, T, V };
}

const circle = (t) => [0.45 * Math.cos(t * 2.4), 0.45 * Math.sin(t * 2.4)];   // about 1 ndc per second
const still = () => [0.2, -0.1];
const stop = (t) => (t < 2 ? circle(t) : circle(2));

const moving = [[240, 125], [120, 60], [60, 125]].map(([hz, ev]) => run(hz, ev, 5, circle));
const rest = run(120, 125, 5, still);
const stopped = run(120, 125, 6, stop);
const finite = [...moving, rest, stopped].every((r) => [...r.T, ...r.V].every(Number.isFinite));
console.log(JSON.stringify({
  finite,
  movingFade: Math.max(...moving.map((r) => r.fade)),
  movingJerk: Math.max(...moving.map((r) => r.jerk)),
  movingLag: Math.max(...moving.map((r) => r.lag)),
  movingTail: Math.min(...moving.map((r) => r.T[7 * 4 + 2])),
  restHead: rest.T[2],
  restChain: Math.max(...Array.from({ length: N - 1 }, (_, i) => rest.T[(i + 1) * 4 + 2])),
  stoppedChain: Math.max(...Array.from({ length: N - 1 }, (_, i) => stopped.T[(i + 1) * 4 + 2])),
  radius: WAKE_RADIUS,
}));
