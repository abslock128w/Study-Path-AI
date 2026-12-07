// frame-clock.js
// One shared view of the screen's refresh rate for the WebGL scenes.
//
// Very fast screens (144 Hz and up) call requestAnimationFrame more often than a heavy 3D scene
// should draw. Drawing on every second frame of a 240 Hz screen gives a perfectly even 120 fps,
// which looks smoother than an uneven higher rate. The scenes use different phases, so on such a
// screen the cohort field and the signal orb draw on alternate frames instead of the same one.

const MAX_HZ = 120;

let frameNo = 0;
let lastStamp = -1;
let interval = 1 / 60; // seconds between screen refreshes (estimated)
let every = 1; // draw on every n-th refresh

function advance(now) {
  if (now === lastStamp) return; // another scene already counted this frame
  const gap = lastStamp >= 0 ? (now - lastStamp) / 1000 : 0;
  lastStamp = now;
  frameNo += 1;
  // Quick to follow shorter gaps, slow to follow longer ones: a dropped frame must not look like a slower screen.
  if (gap > 0.0015 && gap < 0.05) interval += (gap - interval) * (gap < interval ? 0.2 : 0.02);
  every = Math.max(1, Math.round(1 / (MAX_HZ * interval)));
}

/** Call once per requestAnimationFrame callback with its timestamp. True when this scene should draw. */
export function due(now, phase = 0) {
  advance(now);
  return (frameNo + phase) % every === 0;
}

/** Seconds between two draws of one scene when everything keeps up. */
export const drawInterval = () => interval * every;

/** Seconds between two screen refreshes. */
export const refreshInterval = () => interval;

export const drawEvery = () => every;
