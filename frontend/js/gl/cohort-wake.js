// The cursor wake of the cohort field: where the particles part, and how hard.
// Pure numbers, no DOM and no WebGL, so it can be run and checked outside a browser.
//
// The particle shader has no memory: each frame it moves a particle by a function
// of the wake samples it is given. So the motion on screen is exactly as smooth as
// these samples are over time, and every value here is eased:
//
// - Sample 0, the head, chases the cursor with a critically damped spring. Pointer
//   events arrive in uneven steps (a 125 Hz mouse on a 240 Hz screen moves every
//   other frame); the spring turns those steps into one continuous glide.
// - The other samples form a chain. Each one is reeled towards the sample ahead of
//   it, harder the further it has fallen behind, so the chain stretches out behind
//   a moving cursor and closes up again, tail last, when the cursor rests.
// - A chain sample only pushes particles while it is apart from the one ahead of
//   it. Nothing appears or vanishes at full strength.

export const WAKE_SAMPLES = 8;
export const WAKE_RADIUS = 0.15;       // reach of one sample, in ndc (the screen is 2 high)

const HEAD_OMEGA = 60;                 // spring stiffness of the head, 1/s (about 33 ms behind a moving cursor)
const REEL_REST = 2.4;                 // 1/s: how fast the chain closes up when the cursor rests
const REEL_PULL = 6;                   // extra pull once a sample is further than REEL_SLACK behind
const REEL_SLACK = 0.07;               // ndc
const SPREAD = 0.05;                   // a chain sample reaches full strength this far from the one ahead
const WEIGHT = [0, 0.7, 0.62, 0.54, 0.46, 0.38, 0.3, 0.22];
const DRAG = 0.016;                    // how far particles are carried along the cursor's direction
const DRAG_MAX_SPEED = 4;              // ndc per second; faster movement drags no harder
const PACE_RATE = 8;                   // 1/s: how fast the strength of the gap follows the cursor's speed
const GATE_RATE = 10;                  // 1/s: fade used to move the wake when the cursor comes back somewhere else
const JUMP_DISTANCE = 0.5;             // ndc: further than this, the wake fades out and reappears instead of sweeping across

export function createWake() {
  return {
    on: false, wasActive: false, jump: false, gate: 0, pace: 0,
    hx: { x: 0, v: 0 }, hy: { x: 0, v: 0 },
    px: new Float64Array(WAKE_SAMPLES), py: new Float64Array(WAKE_SAMPLES),
  };
}

function spring(s, target, omega, dt) {          // exact critically damped step, stable for any dt
  const x0 = s.x - target, e = Math.exp(-omega * dt), tmp = (s.v + omega * x0) * dt;
  s.v = (s.v - omega * tmp) * e;
  s.x = target + (x0 + tmp) * e;
}

function smooth01(x) { return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x); }

function place(w, x, y) {
  w.hx.x = x; w.hy.x = y; w.hx.v = w.hy.v = 0; w.pace = 0;
  w.px.fill(x); w.py.fill(y);
}

// Advance the wake by dt seconds and write the shader inputs.
//   trail:  Float32Array(4 n) of x, y, strength, radius      trailV: Float32Array(2 n) of drag x, y
//   active: the cursor is over the page                      tx, ty: cursor position in ndc
//   aspect: width / height                                   presence: 0..1, eased by the caller
export function stepWake(w, trail, trailV, active, tx, ty, aspect, presence, dt) {
  const asp = aspect || 1;
  if (active && !w.wasActive) {
    const dx = (tx - w.hx.x) * asp, dy = ty - w.hy.x;
    if (!w.on || presence < 0.02) { place(w, tx, ty); w.jump = false; w.gate = 1; } else if (dx * dx + dy * dy > JUMP_DISTANCE * JUMP_DISTANCE) w.jump = true;
    w.on = true;
  }
  w.wasActive = active;
  if (!active && presence < 0.02) w.on = false;

  if (w.jump && w.gate < 0.03) { place(w, tx, ty); w.jump = false; }
  if (dt > 0) {
    w.gate += ((w.jump ? 0 : 1) - w.gate) * (1 - Math.exp(-GATE_RATE * dt));
    if (!w.jump) { spring(w.hx, tx, HEAD_OMEGA, dt); spring(w.hy, ty, HEAD_OMEGA, dt); }
    else { spring(w.hx, w.hx.x, HEAD_OMEGA, dt); spring(w.hy, w.hy.x, HEAD_OMEGA, dt); }
  }
  const power = w.on ? presence * w.gate : 0;

  // head
  w.px[0] = w.hx.x; w.py[0] = w.hy.x;
  const hvx = w.hx.v * asp, hvy = w.hy.v;
  const speed = Math.hypot(hvx, hvy);
  const carry = speed > 1e-6 ? DRAG * DRAG_MAX_SPEED * Math.tanh(speed / DRAG_MAX_SPEED) / speed : 0;
  trail[0] = w.px[0]; trail[1] = w.py[0];
  // The gap deepens with speed, but on its own slower clock: speed read from pointer events is uneven.
  if (dt > 0) w.pace += (speed - w.pace) * (1 - Math.exp(-PACE_RATE * dt));
  trail[2] = power * (0.4 + 0.35 * Math.tanh(w.pace * 0.57));
  trail[3] = WAKE_RADIUS;
  trailV[0] = hvx * carry; trailV[1] = hvy * carry;

  // chain
  for (let i = 1; i < WAKE_SAMPLES; i++) {
    let dx = (w.px[i - 1] - w.px[i]) * asp, dy = w.py[i - 1] - w.py[i];
    let d = Math.hypot(dx, dy);
    const stretch = d / REEL_SLACK;
    const rate = REEL_REST + REEL_PULL * stretch * stretch;
    if (dt > 0) {
      const k = 1 - Math.exp(-rate * dt);
      w.px[i] += (w.px[i - 1] - w.px[i]) * k; w.py[i] += (w.py[i - 1] - w.py[i]) * k;
      dx *= 1 - k; dy *= 1 - k; d *= 1 - k;
    }
    const vs = rate * d;                                   // this sample's own speed
    const c = vs > 1e-6 ? 1.6 * DRAG * DRAG_MAX_SPEED * Math.tanh(vs / DRAG_MAX_SPEED) / vs : 0;
    trail[i * 4] = w.px[i]; trail[i * 4 + 1] = w.py[i];
    trail[i * 4 + 2] = power * WEIGHT[i] * smooth01(d / SPREAD);
    trail[i * 4 + 3] = WAKE_RADIUS;
    trailV[i * 2] = dx * rate * c; trailV[i * 2 + 1] = dy * rate * c;
  }
}
