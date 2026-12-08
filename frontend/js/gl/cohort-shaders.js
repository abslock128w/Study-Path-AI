// cohort-shaders.js
// GLSL ES 3.00 sources. All particle motion (formation decode, idle drift, staggered curved
// morphs, turbulence, streaks, depth of field) happens in PARTICLE_VS.

export const PARTICLE_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec4 aA;     // encoded formation A
layout(location = 1) in vec4 aB;     // encoded formation B
layout(location = 2) in vec4 aC;     // encoded jump target C
layout(location = 3) in vec4 aMeta;  // class, hash, study, score
layout(location = 4) in vec2 aCorner; // quad corner (-1..1), divisor 0

uniform mat4 uViewProj;
uniform mat4 uPrevViewProj;
uniform vec3 uEye;
uniform vec2 uViewport;
uniform vec2 uShift;
uniform vec2 uShiftPrev;
uniform vec4 uTrail[8];              // cursor wake: ndc xy, strength, radius ([0] is the live cursor)
uniform vec2 uTrailV[8];             // cursor velocity when each wake sample was dropped (aspect-corrected ndc)
uniform float uAspect;

uniform int uMode;                   // 0 morph, 1 static layer (reduced motion)
uniform int uCopy;                   // 1 = floor reflection pass
uniform int uIdxA;
uniform int uIdxB;
uniform int uIdxC;
uniform float uMix;
uniform float uJump;
uniform float uMixPrev;
uniform float uJumpPrev;
uniform float uTime;
uniform float uTimePrev;
uniform float uMotion;
uniform float uStreamT;
uniform vec4 uArc;
uniform vec4 uArcC;
uniform float uStreak;
uniform float uMaxStreak;
uniform float uLayerAlpha;

uniform float uSizeScale;
uniform float uMinPx;
uniform float uMaxPx;
uniform vec3 uDof;                   // focal distance, near aperture px, far aperture px
uniform vec2 uFog;
uniform float uNear;

uniform vec4 uClu[4];
uniform vec4 uCluAxis[4];
uniform vec4 uCol[4];
uniform float uFloorY;
uniform float uScatHalf;
uniform float uFormSize[5];
uniform float uFormBright[5];

uniform vec3 uColors[4];
uniform vec3 uNeutral;
uniform float uColorMix;
uniform vec4 uHi;
uniform float uEnergy;

out vec3 vColor;
out vec2 vLocal;
out float vHalf;
out float vDefocus;

const float PI = 3.14159265359;

vec3 abc(vec3 p) {
  return vec3(sin(p.z) + cos(p.y), sin(p.x) + cos(p.z), sin(p.y) + cos(p.x));
}

// divergence-free turbulence: an ABC flow plus a rotated, finer copy of itself
vec3 curlish(vec3 p) {
  vec3 a = abc(p);
  vec3 q = vec3(0.8 * p.x - 0.6 * p.z, p.y, 0.6 * p.x + 0.8 * p.z) * 1.9 + 1.7;
  vec3 b = abc(q);
  b = vec3(0.8 * b.x + 0.6 * b.z, b.y, -0.6 * b.x + 0.8 * b.z);
  return (a + 0.5 * b) * 0.5;
}

vec3 rotAxis(vec3 v, vec3 k, float a) {
  float c = cos(a), s = sin(a);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

vec3 decodeForm(int fi, vec4 e, int cls, float h, float t, float m, out float sz, out float br, out float fd) {
  sz = 1.0; br = 1.0; fd = 1.0;
  if (fi == 0) {
    float r = length(e.xz);
    float ang = m * (t * 0.014 + 0.22 * sin(t * 0.031 + r * 0.45));
    float c = cos(ang), s = sin(ang);
    vec3 p = vec3(c * e.x - s * e.z, e.y, s * e.x + c * e.z);
    p *= 1.0 + m * 0.016 * sin(t * 0.3 + r * 0.6);
    p += m * curlish(p * 0.32 + vec3(0.0, t * 0.025, t * 0.018)) * 0.16;
    sz = 0.55 + 0.45 * e.w;
    br = e.w;
    return p;
  } else if (fi == 1) {
    vec3 p = vec3(e.x * 2.0 - 1.0, e.y * 2.0 - 1.0, 1.0 - e.z * 2.0) * uScatHalf; // study hours recede
    p += m * 0.006 * vec3(sin(t * 0.9 + h * 31.0), sin(t * 0.7 + h * 17.0), sin(t * 0.8 + h * 23.0));
    sz = e.w;
    return p;
  } else if (fi == 2) {
    vec4 cl = uClu[cls];
    vec4 ax = uCluAxis[cls];
    vec3 local = rotAxis(e.xyz, ax.xyz, m * t * ax.w);
    float R = cl.w * (1.0 + m * 0.025 * sin(t * 0.8 + float(cls) * 1.9));
    float lit = dot(local, vec3(-0.45, 0.65, 0.61)) / max(length(local), 1e-3);
    br = (0.85 + 0.3 * e.w) * (0.42 + 0.9 * smoothstep(-0.45, 1.0, lit));
    return cl.xyz + local * R;
  } else if (fi == 3) {
    vec4 co = uCol[cls];
    float v = e.y;
    if (e.w < 0.5) {
      v = fract(v + uStreamT * (0.018 + 0.03 * h));
      fd = smoothstep(0.0, 0.04, v) * (1.0 - smoothstep(0.96, 1.0, v));
    } else {
      br = e.w > 1.5 ? 1.5 : 1.25;
    }
    return vec3(co.x + e.x * co.w, uFloorY + v * co.z, co.y + e.z * co.w);
  }
  float rho = max(e.x, 0.05);
  float th = e.y + m * t * 0.2 / (rho * sqrt(rho));
  sz = 0.8 + 0.2 * e.w;
  br = e.w * (1.0 + 0.7 * (1.0 - smoothstep(0.9, 2.6, rho)));
  return vec3(rho * cos(th), e.z, rho * sin(th));
}

float easeK(float tt) {
  float s = tt * tt * tt * (tt * (tt * 6.0 - 15.0) + 10.0);
  return s + 0.42 * s * sin(PI * s);        // slight overshoot, settles exactly at 1
}

vec3 morph(vec3 a, vec3 b, float t, float ha, float hb, float hc, vec4 arc, float tm, out float k, out float pulse) {
  const float D = 0.42;                     // max per-particle delay
  float sweep = clamp(0.5 + 0.11 * (a.x + b.x), 0.0, 1.0);
  float d = mix(ha, sweep, 0.45) * D;
  float tt = clamp((t - d) / (1.0 - D), 0.0, 1.0);
  k = easeK(tt);
  pulse = sin(PI * tt);
  vec3 p = mix(a, b, k);
  if (pulse > 0.0) {
    vec3 dir = b - a;
    float L = min(length(dir), 6.0);
    vec3 side = cross(dir, vec3(0.0, 1.0, 0.0));
    float sl = length(side);
    side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
    vec3 mid = 0.5 * (a + b);
    vec3 tc = uEye - mid;
    float dc = length(tc);
    vec3 off = side * ((hb - 0.3) * arc.x * L)
             + vec3(0.0, (hc - 0.2) * arc.y * L, 0.0)
             + tc / max(dc, 1e-3) * min(arc.z * L * (0.35 + 0.65 * hb), 0.4 * dc);
    off += curlish(p * 0.55 + vec3(ha * 4.0, hb * 4.0, tm * 0.35)) * arc.w * (0.25 + 0.3 * L);
    p += off * pulse;
  }
  return p;
}

vec3 statePos(float mixF, float jumpF, float t, int cls, float h, float h2, float h3, float h4,
              out float sz, out float br, out float fd, out float wCol, out float pl) {
  float m = uMotion;
  float szA, brA, fdA, szB, brB, fdB;
  vec3 pA = decodeForm(uIdxA, aA, cls, h, t, m, szA, brA, fdA);
  vec3 pB = decodeForm(uIdxB, aB, cls, h, t, m, szB, brB, fdB);
  float k, pulse;
  vec3 p = morph(pA, pB, mixF, h, h2, h3, uArc, t, k, pulse);
  float kk = clamp(k, 0.0, 1.0);
  sz = mix(szA * uFormSize[uIdxA], szB * uFormSize[uIdxB], kk);
  br = mix(brA * uFormBright[uIdxA], brB * uFormBright[uIdxB], kk);
  fd = mix(fdA, 1.0, kk) * mix(1.0, fdB, kk);
  wCol = (uIdxA == 3 ? 1.0 - kk : 0.0) + (uIdxB == 3 ? kk : 0.0);
  pl = pulse;
  if (jumpF > 0.0) {
    float szC, brC, fdC, k2, pulse2;
    vec3 pC = decodeForm(uIdxC, aC, cls, h, t, m, szC, brC, fdC);
    p = morph(p, pC, jumpF, h3, h4, h2, uArcC, t, k2, pulse2);
    float kc = clamp(k2, 0.0, 1.0);
    sz = mix(sz, szC * uFormSize[uIdxC], kc);
    br = mix(br, brC * uFormBright[uIdxC], kc);
    fd = mix(fd, fdC, kc);
    wCol = mix(wCol, uIdxC == 3 ? 1.0 : 0.0, kc);
    pl = max(pl, pulse2);
  }
  return p;
}

void killVertex() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vColor = vec3(0.0); vLocal = vec2(0.0); vHalf = 0.0; vDefocus = 0.0;
}

void main() {
  int cls = int(aMeta.x + 0.5);
  float h = aMeta.y;
  float h2 = fract(h * 7.131 + 0.313);
  float h3 = fract(h * 13.71 + 0.771);
  float h4 = fract(h * 3.317 + 0.531);
  vec2 corner = aCorner;

  float sz, br, fd, wCol, pl;
  vec3 p, pp;
  if (uMode == 1) {
    p = decodeForm(uIdxA, aA, cls, h, uTime, 0.0, sz, br, fd);
    sz *= uFormSize[uIdxA];
    br *= uFormBright[uIdxA] * uLayerAlpha;
    wCol = uIdxA == 3 ? 1.0 : 0.0;
    pl = 0.0;
    pp = p;
  } else {
    p = statePos(uMix, uJump, uTime, cls, h, h2, h3, h4, sz, br, fd, wCol, pl);
    pp = p;
    if (uStreak > 0.0) {
      float s2, b2, f2, w2, p2;
      pp = statePos(uMixPrev, uJumpPrev, uTimePrev, cls, h, h2, h3, h4, s2, b2, f2, w2, p2);
    }
  }
  if (uCopy == 1) {
    if (wCol < 0.01) { killVertex(); return; }
    p.y = 2.0 * uFloorY - p.y;
    pp.y = 2.0 * uFloorY - pp.y;
    br *= 0.2 * wCol * exp(-(uFloorY - p.y) * 1.1);
    sz *= 1.25;
  }
  br *= 1.0 + uMotion * 0.22 * sin(uTime * (1.1 + 2.3 * h2) + h * 60.0) * step(0.55, h3);
  sz *= 1.0 + 0.3 * pl;
  br *= 1.0 + 0.25 * pl;

  vec4 c0 = uViewProj * vec4(p, 1.0);
  if (c0.w < uNear) { killVertex(); return; }
  vec2 ndc = c0.xy / c0.w + uShift;
  // Cursor wake: every sample shoves nearby particles outwards and drags them
  // along the direction it is travelling. The samples are eased on the CPU
  // (cohort-wake.js); here every term is smooth in the particle's position
  // too, so a particle the cursor passes straight over slides across the gap
  // instead of snapping from one side to the other.
  vec2 lens = vec2(0.0);
  float stir = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 t = uTrail[i];
    if (t.z < 0.004) continue;
    vec2 dv = (ndc - t.xy) * vec2(uAspect, 1.0);
    float d2 = dot(dv, dv);
    float f = t.z * exp(-d2 / (t.w * t.w));
    if (f < 0.002) continue;
    vec2 away = dv * inversesqrt(d2 + 0.1 * t.w * t.w);
    // each particle answers a little differently, so the gap has a ragged, living edge
    float turn = (h3 - 0.5) * 1.1;
    away = vec2(away.x * cos(turn) - away.y * sin(turn), away.x * sin(turn) + away.y * cos(turn));
    lens += (away * t.w * 0.56 + uTrailV[i]) * f * (0.55 + 0.9 * h2);
    stir += f;
  }
  if (stir > 0.0) {
    lens *= 0.1 * inversesqrt(dot(lens, lens) + 0.01);  // overlapping samples must not fling particles away (soft limit)
    lens *= clamp(uDof.x / c0.w, 0.55, 1.5);         // nearer particles move further: parallax
    lens *= vec2(1.0 / uAspect, 1.0);
    br *= 1.0 + 0.15 * min(stir, 1.0);
  }
  vec2 s0 = (ndc + lens) * 0.5 * uViewport;

  float depth = c0.w;
  float r0 = min(uSizeScale * sz / depth, uMaxPx * 0.35);
  float coc = depth < uDof.x ? uDof.y * (uDof.x - depth) / depth : uDof.z * (depth - uDof.x) / depth;
  coc = min(coc, uMaxPx);
  float r = max(sqrt(r0 * r0 + coc * coc), uMinPx);
  float energy = clamp((r0 * r0) / (r * r), 0.012, 1.0);
  r = min(r, uMaxPx);
  float defocus = clamp(coc / r, 0.0, 1.0);

  vec2 vel = vec2(0.0);
  if (uStreak > 0.0) {
    vec4 c1 = uPrevViewProj * vec4(pp, 1.0);
    if (c1.w > uNear) {
      vec2 s1 = (c1.xy / c1.w + uShiftPrev + lens) * 0.5 * uViewport;
      vel = (s0 - s1) * uStreak;
    }
  }
  float vl = length(vel);
  float L = min(vl, uMaxStreak);
  vec2 dir = vl > 0.05 ? vel / vl : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float halfL = 0.5 * L;
  vec2 off = dir * (corner.x * (r + halfL) - halfL) + nrm * (corner.y * r);
  gl_Position = vec4((s0 + off) / (0.5 * uViewport) * c0.w, c0.z, c0.w);
  vLocal = vec2(corner.x * (r + halfL) / r, corner.y);
  vHalf = halfL / r;
  energy /= 1.0 + 0.5 * L / r;
  energy *= 1.0 + 0.5 * min(L / (6.0 * r + 1.0), 1.0);

  br *= mix(0.1, 1.0, uHi[cls]);
  float fog = smoothstep(uFog.x, uFog.y, depth);
  br *= (1.0 - fog) * smoothstep(0.35, 1.3, depth);
  vec3 base = mix(uNeutral, uColors[cls], uColorMix);
  base *= mix(vec3(1.0), vec3(0.74, 0.84, 1.1), smoothstep(uDof.x * 0.9, uFog.y, depth) * 0.85); // atmospheric: far = cooler
  vColor = base * (br * energy * fd * uEnergy);
  vDefocus = defocus;
  // cull sprites whose brightest pixel would be invisible: saves most of the fill of big bokeh discs
  float peak = max(vColor.r, max(vColor.g, vColor.b)) * mix(1.3, 0.3, defocus * defocus);
  if (peak < 0.004 * uEnergy) { killVertex(); return; }
}
`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in vec3 vColor;
in vec2 vLocal;
in float vHalf;
in float vDefocus;
out vec4 outColor;
void main() {
  float dx = max(abs(vLocal.x) - vHalf, 0.0);
  float d2 = dx * dx + vLocal.y * vLocal.y;
  if (d2 >= 1.0) discard;
  float sharp = exp(-d2 * 6.0) + 0.3 * exp(-d2 * 2.2) * (1.0 - d2);
  float d = sqrt(d2);
  float bokeh = (1.0 - smoothstep(0.8, 1.0, d)) * (0.7 + 0.4 * smoothstep(0.45, 0.93, d)) * 0.27;
  float a = mix(sharp, bokeh, vDefocus * vDefocus);
  outColor = vec4(vColor * a, 0.0);
}
`;

export const LINE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPos;
uniform mat4 uViewProj;
uniform vec2 uShift;
uniform float uScatHalf;
uniform vec4 uFloor;      // y, halfX, halfZ, -
uniform vec2 uSetW;
uniform vec2 uFog;
uniform vec3 uLineColor;
uniform float uEnergy;
out vec3 vC;
void main() {
  bool isFloor = aPos.w >= 10.0;
  float b = isFloor ? aPos.w - 10.0 : aPos.w;
  vec3 p;
  float a;
  if (isFloor) {
    p = vec3(aPos.x * uFloor.y, uFloor.x, aPos.z * uFloor.z);
    a = uSetW.y * (1.0 - smoothstep(0.3, 1.0, length(aPos.xz)));
  } else {
    p = aPos.xyz * uScatHalf;
    a = uSetW.x;
  }
  vec4 c = uViewProj * vec4(p, 1.0);
  c.xy += uShift * c.w;
  float fog = smoothstep(uFog.x, uFog.y, c.w);
  vC = uLineColor * (b * a * (1.0 - fog) * uEnergy);
  gl_Position = c;
}
`;

export const LINE_FS = `#version 300 es
precision highp float;
in vec3 vC;
out vec4 outColor;
void main() { outColor = vec4(vC, 0.0); }
`;

export const FOCUS_VS = `#version 300 es
precision highp float;
uniform mat4 uViewProj;
uniform vec2 uShift;
uniform vec3 uFocusPos;
uniform float uFocusPx;
uniform vec2 uViewport;
out vec2 vQ;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  vec4 c = uViewProj * vec4(uFocusPos, 1.0);
  vQ = corner;
  if (c.w < 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  c.xy += uShift * c.w;
  c.xy += corner * (uFocusPx * 2.0 / uViewport) * c.w;
  gl_Position = c;
}
`;

export const FOCUS_FS = `#version 300 es
precision highp float;
uniform vec3 uFocusColor;
uniform float uTime;
uniform float uFocusAlpha;
uniform float uPulse;
uniform float uEnergy;
in vec2 vQ;
out vec4 outColor;
void main() {
  float r = length(vQ);
  if (r >= 1.0) discard;
  float core = exp(-r * r * 220.0) * 7.0 + exp(-r * r * 38.0) * 0.9;
  float ring = exp(-pow((r - 0.36) / 0.022, 2.0)) * 0.55;
  float ph = fract(uTime * 0.42);
  float pr = mix(0.2, 0.95, ph);
  float wave = exp(-pow((r - pr) / 0.035, 2.0)) * (1.0 - ph) * (1.0 - ph) * 0.7 * uPulse;
  float halo = exp(-r * r * 7.0) * 0.18;
  float v = (core + ring + wave + halo) * uFocusAlpha * uEnergy;
  outColor = vec4(uFocusColor * v, 0.0);
}
`;

export const QUAD_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const DOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform vec2 uUvScale;    // the part of the scene texture that was drawn this frame
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 uv = vUv * uUvScale;
  vec3 c = texture(uTex, uv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture(uTex, uv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture(uTex, uv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture(uTex, uv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  outColor = vec4(c * smoothstep(0.04, 0.5, l), 1.0);
}
`;

export const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDir;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 0.2270270270;
  c += texture(uTex, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
  c += texture(uTex, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
  c += texture(uTex, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
  c += texture(uTex, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
  outColor = vec4(c, 1.0);
}
`;

export const COMP_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomAmt;
uniform float uExposure;
uniform float uIntensity;
uniform vec2 uUvScale;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uScene, vUv * uUvScale).rgb;
  if (uBloomAmt > 0.0) c += texture(uBloom, vUv).rgb * uBloomAmt;
  c *= uExposure;
  float m = max(max(c.r, c.g), c.b);
  float t = 1.0 - exp(-m);
  vec3 col = m > 1e-5 ? c * (t / m) : vec3(0.0);
  col = mix(col, vec3(t), smoothstep(2.0, 8.0, m) * 0.3);
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col = max(col + (n - 0.5) / 255.0, 0.0);
  float a = clamp(max(max(col.r, col.g), col.b), 0.0, 1.0);
  outColor = vec4(col, a) * uIntensity;
}
`;
