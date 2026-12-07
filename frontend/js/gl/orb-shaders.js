// Signal orb: GLSL ES 3.00 sources. Everything is procedural (no textures).
// Passes: orb (displaced geodesic sphere), rings (screen-space ribbons),
// particles (points), blur (separable gaussian) and composite (bloom +
// shockwave + halo onto the transparent canvas, premultiplied alpha).

const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

const COMMON = `
#define PI 3.14159265359
#define TAU 6.28318530718
float sat(float x) { return clamp(x, 0.0, 1.0); }
float max3(vec3 v) { return max(v.x, max(v.y, v.z)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// smoothstep that is well defined for a > b as well
float sstep(float a, float b, float x) {
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
// interleaved gradient noise (dither)
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 hueShift(vec3 c, float a) {
  const vec3 k = vec3(0.57735027);
  float ca = cos(a);
  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
// Mostly hue-preserving filmic curve (ACES on the max channel) with a little
// per-channel roll-off so only the hottest highlights drift towards white.
vec3 tonemap(vec3 c) {
  c = max(c, 0.0);
  float m = max(max(c.r, max(c.g, c.b)), 1e-5);
  float t = clamp((m * (2.51 * m + 0.03)) / (m * (2.43 * m + 0.59) + 0.14), 0.0, 1.0);
  return mix(c * (t / m), aces(c), 0.22);
}
vec3 toDisplay(vec3 c) { return pow(c, vec3(0.45454545)); }
// Circular fade fitted to the smaller canvas side: nothing reaches the edge.
float edgeFade(vec2 frag, vec4 vp) {
  vec2 p = (frag / vp.xy * 2.0 - 1.0) * vp.zw;
  return 1.0 - sstep(0.84, 0.99, length(p));
}
`;

// 3D simplex noise with analytic gradient (Stefan Gustavson / Ashima Arts,
// MIT, 2022 revision: r^2 = 0.5 kernel, no discontinuities). Range ~[-1, 1].
const NOISE = `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoiseG(vec3 v, out vec3 grad) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  vec4 m2 = m * m;
  vec4 m4 = m2 * m2;
  vec4 pdotx = vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3));
  vec4 temp = m2 * m * pdotx;
  grad = -8.0 * (temp.x * x0 + temp.y * x1 + temp.z * x2 + temp.w * x3);
  grad += m4.x * p0 + m4.y * p1 + m4.z * p2 + m4.w * p3;
  grad *= 105.0;
  return 105.0 * dot(m4, pdotx);
}
`;

// ------------------------------------------------------------------ orb

export const ORB_VS = HEADER + NOISE + `
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat3 uRot;      // object -> world
uniform vec4 uCenter;   // world centre xyz, radius
uniform vec4 uShape;    // amplitude, frequency, spikiness, flow warp
uniform vec4 uShape2;   // liquid waves, uncertainty wobble, pointer ripple, shock amplitude
uniform vec4 uShape3;   // smooth octave gain, turbulent octave gain, peak sharpening, wave frequency
uniform vec4 uPhase;    // noise, waves, wobble, ripple phases
uniform vec4 uPointer;  // object-space pointer direction, amount
uniform vec4 uShock;    // object-space impact direction, wave-front angle (rad)
out vec3 vNormal;
out vec3 vWorld;
out vec3 vObj;
out float vH;
out float vDent;
invariant gl_Position;

void main() {
  vec3 u = normalize(aPos);
  float t = uPhase.x;
  float f0 = uShape.y;

  // --- three octaves of simplex noise, flowing in different directions
  vec3 g0; vec3 g1; vec3 g2;
  float n0 = snoiseG(u * f0 + vec3(0.0, 0.6, 0.25) * t, g0);
  g0 *= f0;
  vec3 w = g0 * (0.09 * uShape.w);
  float f1 = f0 * 2.03;
  float n1 = snoiseG((u + w) * f1 + vec3(0.9, -0.4, 0.0) * t + vec3(31.7, 7.3, 11.1), g1);
  g1 *= f1;
  float f2 = f0 * 4.11;
  float n2 = snoiseG((u + w) * f2 + vec3(-1.3, 0.0, 1.1) * t + vec3(73.1, 41.9, 5.7), g2);
  g2 *= f2;

  // smooth fbm vs. ridged (sharp crests) blended by spikiness; the octave
  // gains decide how much fine structure each look carries
  float gA = uShape3.x;
  float gA2 = gA * gA * 0.6;
  float sm = n0 + gA * n1 + gA2 * n2;
  vec3 gsm = g0 + gA * g1 + gA2 * g2;
  // turbulent mode: sharp ridged crests on the base octave (flares), billowy
  // boiling cells above it (|n|: rounded tops, creased lanes)
  float gR = uShape3.y;
  float gR2 = gR * gR * 0.6;
  float a0 = 1.0 - abs(n0);
  float rd = a0 * a0 - 0.554 + gR * (abs(n1) - 0.288) + gR2 * (abs(n2) - 0.288);
  vec3 grd = -2.0 * a0 * sign(n0) * g0 + gR * sign(n1) * g1 + gR2 * sign(n2) * g2;
  // peak sharpening: crest junctions shoot up into spikes
  float pk = max(rd, 0.0);
  rd += uShape3.z * pk * pk * 2.2;
  grd *= 1.0 + uShape3.z * 4.4 * pk;
  float shapeN = mix(sm, rd * 1.3, uShape.z);
  vec3 gShape = mix(gsm, grd * 1.3, uShape.z);
  float h = uShape.x * shapeN;
  vec3 grad = uShape.x * gShape;

  // --- liquid travelling waves
  if (uShape2.x > 0.0005) {
    float tw = uPhase.y;
    float wk = max(uShape3.w, 0.3);
    const vec3 d1 = vec3(0.0, 1.0, 0.0);
    const vec3 d2 = vec3(0.8, 0.28, 0.53);
    const vec3 d3 = vec3(-0.6, 0.35, 0.72);
    float p1 = dot(u, d1) * 2.6 * wk - tw;
    float p2 = dot(u, d2) * 3.4 * wk - tw * 1.3 + 1.7;
    float p3 = dot(u, d3) * 4.3 * wk + tw * 0.8 + 4.1;
    float wv = sin(p1) * 0.5 + sin(p2) * 0.32 + sin(p3) * 0.22;
    vec3 gw = (cos(p1) * 1.3 * d1 + cos(p2) * 1.088 * d2 + cos(p3) * 0.946 * d3) * wk;
    float wa = uShape2.x * 0.08 / sqrt(wk);
    h += wa * wv;
    grad += wa * gw;
  }

  // --- low-confidence wobble: a large, slowly morphing deformation
  if (uShape2.y > 0.0005) {
    vec3 gu;
    float nu = snoiseG(u * 0.9 + vec3(0.25, 0.6, -0.45) * uPhase.z + vec3(11.0, 23.0, 3.0), gu);
    h += uShape2.y * nu;
    grad += uShape2.y * 0.9 * gu;
  }

  // --- pointer dent with concentric ripples
  float dent = 0.0;
  if (uPointer.w > 0.001) {
    vec3 P = uPointer.xyz;
    float s = 1.0 - dot(u, P);
    float e = exp(-s * 11.0);
    dent = e * uPointer.w;
    float dd = 0.12 * dent;
    h -= dd;
    grad -= dd * 11.0 * P;
    float dist = sqrt(2.0 * s + 1e-4);
    float rph = dist * 24.0 - uPhase.w;
    float re = exp(-s * 4.0) * uPointer.w * uShape2.z;
    float rp = sin(rph);
    h += 0.016 * rp * re;
    grad += 0.016 * re * (cos(rph) * 24.0 * (-P / dist) + rp * 4.0 * P);
  }

  // --- arrival shockwave travelling across the surface
  if (uShape2.w > 0.0005) {
    float cs = clamp(dot(u, uShock.xyz), -1.0, 1.0);
    float ang = acos(cs);
    float x = (ang - uShock.w) * 4.5;
    float env = exp(-x * x);
    float c22 = cos(x * 2.2);
    h += uShape2.w * env * c22;
    float dsw = 4.5 * env * (-2.0 * x * c22 - 2.2 * sin(x * 2.2));
    grad += uShape2.w * dsw * (-uShock.xyz / max(sqrt(1.0 - cs * cs), 0.06));
  }

  // radial heightfield normal: n = normalize(u - surfaceGrad(h) / (1 + h))
  vec3 gs = grad - dot(grad, u) * u;
  vec3 n = normalize(u - gs / (1.0 + h));
  vec3 world = uCenter.xyz + uRot * (u * (1.0 + h) * uCenter.w);
  vNormal = uRot * n;
  vWorld = world;
  vObj = u;
  vH = shapeN;
  vDent = dent;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

export const ORB_DEPTH_FS = HEADER + `
out vec4 outColor;
void main() { outColor = vec4(0.0); }
`;

export const ORB_FS = HEADER + COMMON + NOISE + `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vObj;
in float vH;
in float vDent;
uniform vec3 uCamPos;
uniform mat3 uRot;
uniform vec4 uViewport;  // w, h, aspect fit x, aspect fit y
uniform vec4 uCenter;
uniform vec3 uBase;      // class colour (linear)
uniform vec3 uScanCol;
uniform vec4 uMat;       // gloss, iridescence, rim, hot plasma
uniform vec4 uMat2;      // detail height, detail frequency, core glow, min alpha
uniform vec4 uMat3;      // saturation, brightness, scan, flash
uniform vec4 uMat4;      // resolved (confidence), override, pointer glow, -
uniform vec4 uTimes;     // detail phase, flicker phase, scan position, film phase
uniform vec4 uPass;      // bloom pass, threshold, bloom gain, exposure
out vec4 outColor;

float softbox(vec3 r, vec3 c, vec2 size, float blur) {
  vec3 t = normalize(cross(c, vec3(0.0, 1.0, 0.0)));
  vec3 b = cross(t, c);
  float d = dot(r, c);
  vec2 q = abs(vec2(dot(r, t), dot(r, b)) / max(d, 0.05));
  float e = sstep(size.x + blur, size.x - blur, q.x) * sstep(size.y + blur, size.y - blur, q.y);
  return e * sstep(0.0, 0.2, d);
}

// Procedural studio: dark gradient, a large key softbox, a cool strip light
// and a dim back strip that gives the silhouette its reflected edge.
vec3 environment(vec3 r, float rough) {
  float blur = 0.03 + rough * 0.75;
  vec3 col = mix(vec3(0.004, 0.005, 0.008), vec3(0.03, 0.034, 0.046), sstep(-0.5, 0.9, r.y));
  col += vec3(5.4, 5.2, 4.9) * softbox(r, vec3(-0.451, 0.752, 0.481), vec2(0.6, 0.28), blur);
  col += vec3(1.1, 1.3, 1.6) * softbox(r, vec3(0.925, 0.12, 0.36), vec2(0.08, 0.95), blur);
  col += vec3(0.2, 0.21, 0.25) * softbox(r, vec3(0.1, -0.2, -0.975), vec2(1.3, 0.22), blur);
  return col;
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorld);
  vec3 o = normalize(vObj);
  float resolved = uMat4.x;
  // geometric facing, used for analytic silhouette anti-aliasing when the
  // canvas has no MSAA (high-DPR screens)
  float NdVg = dot(N, V);
  float silW = fwidth(NdVg);

  // fragment-stage micro detail (bump from an extra noise octave)
  vec3 gd;
  float nd = snoiseG(o * uMat2.y + vec3(0.35, -0.5, 0.4) * uTimes.x, gd);
  vec3 gw = uRot * (gd * (uMat2.x * uMat2.y));
  gw -= dot(gw, N) * N;
  N = normalize(N - gw);

  float NdV = sat(dot(N, V));
  float facing = 1.0 - NdV;
  float fres = facing * facing * facing * facing * facing;

  const vec3 Lk = vec3(-0.451, 0.752, 0.481);
  const vec3 Lf = vec3(0.874, -0.36, 0.326);
  const vec3 Lb = vec3(0.5, 0.25, -0.829);

  float gloss = uMat.x;
  float rough = mix(0.62, 0.07, gloss);
  float F0 = mix(0.035, 0.085, gloss);
  float F = F0 + (1.0 - F0) * fres;
  vec3 base = uBase;

  // key-lit body; wrapped diffuse keeps the terminator soft (subsurface feel)
  float wk = sat((dot(N, Lk) + 0.25) / 1.25);
  float wf = sat((dot(N, Lf) + 0.25) / 1.25);
  vec3 body = base * (0.012 + 0.32 * wk * wk + 0.045 * wf);

  // inner light, concentrated where the body is thickest (facing the viewer)
  float ic = 0.16 * NdV * NdV + 0.6 * pow(NdV, 5.0 + 7.0 * resolved);
  vec3 inner = base * ic * uMat2.z * (0.82 + 0.36 * nd);

  // translucency: back light leaking through thin silhouette regions
  vec3 Lt = normalize(Lb + N * 0.5);
  float trans = pow(sat(dot(V, -Lt)), 3.0) * (0.3 + 0.7 * facing);
  vec3 sss = base * trans * 0.65;

  // GGX key highlight + environment reflection
  vec3 H = normalize(Lk + V);
  float NdH = sat(dot(N, H));
  float NdL = sat(dot(N, Lk));
  float a = rough * rough;
  float a2 = a * a;
  float dd = NdH * NdH * (a2 - 1.0) + 1.0;
  float spec = min(a2 / (PI * dd * dd) * NdL * 0.25, 30.0);
  vec3 R = reflect(-V, N);
  vec3 refl = environment(R, rough) * F * (0.12 + 0.88 * gloss) + vec3(spec) * (F0 + 0.03) * 1.2;

  // clean rim with a restrained thin-film (iridescent) hue drift; a rim
  // light from behind-right makes it asymmetric, which sells the volume
  float rimPow = mix(2.0, 3.4, resolved);
  const vec3 Lr = vec3(0.76, 0.3, -0.576);
  float rim = pow(facing, rimPow) * (0.4 + 0.75 * sat(dot(N, Lr) * 0.8 + 0.45));
  float iri = uMat.y;
  vec3 film = hueShift(base, ((facing - 0.45) * 1.5 + sin(uTimes.w) * 0.25) * iri);
  vec3 rimCol = mix(base, film, iri) * 1.1 + vec3(0.6) * pow(facing, 8.0) * (0.3 + iri);
  vec3 rimL = rimCol * rim * uMat.z * 1.2;

  // distressed star: dark crust cells split by flickering lanes of hot
  // plasma (zero-crossings of the detail noise), glowing deeper valleys and
  // white-hot flare tips
  float hot = uMat.w;
  float flick = 0.55 + 0.45 * sin(uTimes.y + nd * 3.5);
  float lane = 1.0 - sstep(0.0, 0.2, abs(nd));
  float crev = sstep(0.05, -0.7, vH);
  float tip = sstep(0.55, 1.2, vH);
  vec3 hotCol = mix(base, vec3(1.0, 0.7, 0.32), 0.5);
  vec3 plasma = hotCol * (lane * 1.1 * flick + crev * 0.45 + tip * 0.9) * hot;
  body *= 1.0 - hot * 0.55;
  inner *= 1.0 - hot * 0.45;

  // pointer glow
  vec3 touch = (base * 1.1 + vec3(0.12)) * vDent * vDent * uMat4.z;

  // thinking: scan band sweeping down, with a fading trail above it
  float yRel = (vWorld.y - uCenter.y) / uCenter.w;
  float sd = yRel - uTimes.z;
  float band = exp(-sd * sd * 70.0) + exp(-sd * sd * 900.0) * 1.5;
  float trail = exp(-max(sd, 0.0) * 3.5) * step(0.0, sd) * 0.4;
  vec3 scan = uScanCol * (band * 1.8 + trail) * uMat3.z * (0.45 + 0.55 * NdV);

  // limb darkening: a darker band just inside the bright rim makes the
  // sphere read as a lit, glassy volume instead of a flat disc
  float limb = mix(1.0, 0.32, pow(facing, 1.5) * (0.55 + 0.45 * resolved));
  vec3 L = (body + inner) * limb + sss + refl + rimL + plasma + touch;
  L += (base * 1.6 + vec3(0.3)) * uMat3.w * (0.25 + 0.75 * NdV);

  // override: the surface is literally ruled (hard latitude lines)
  if (uMat4.y > 0.001) {
    float ly = o.y * 7.0;
    float fy = 0.5 - abs(fract(ly) - 0.5);
    float wy = fwidth(ly);
    float ruled = 1.0 - sstep(wy * 0.6, wy * 1.7, fy);
    L = mix(L, L * 0.5 + vec3(0.85, 0.88, 0.95) * 0.6, ruled * uMat4.y * 0.75);
  }

  float lum = luma(L);
  L = mix(vec3(lum), L, uMat3.x) * uMat3.y;
  L += scan; // the scan keeps its colour while the body is desaturated

  float alpha = mix(uMat2.w, 1.0, sat(pow(facing, 1.2) * 1.3));
  alpha = max(alpha, sat(max3(L) * 0.8));
  if (uMat4.w > 0.5) alpha *= sat(NdVg / max(silW * 1.2, 1e-4));
  float edge = edgeFade(gl_FragCoord.xy, uViewport);

  if (uPass.x > 0.5) {
    vec3 b = max(L * uPass.w - uPass.y, 0.0) * uPass.z;
    outColor = vec4(b * alpha, alpha) * edge;
  } else {
    vec3 c = toDisplay(tonemap(L * uPass.w));
    c = clamp(c + (ign(gl_FragCoord.xy) - 0.5) / 255.0, 0.0, 1.0);
    outColor = vec4(c * alpha, alpha) * edge;
  }
}
`;

// ------------------------------------------------------------------ rings

export const RING_VS = HEADER + `
layout(location = 0) in vec2 aSeg;   // t along the ring (0..1), side (-1/+1)
uniform mat4 uViewProj;
uniform vec4 uViewport;
uniform vec3 uCenter;
uniform float uPxScale;
uniform int uFirst;
uniform mat3 uRingRot[8];
uniform vec4 uRingA[8];  // radius, line width px, arc fraction, arc start (0..1)
uniform vec4 uRingB[8];  // colour rgb (linear, includes intensity), opacity
uniform vec4 uRingC[8];  // hard style, head radius px, track alpha, clamp count
out vec2 vAcross;
out float vT;
out float vSide;
out vec3 vRadial;
flat out vec4 vA;
flat out vec4 vB;
flat out vec4 vC;

void main() {
  int ri = uFirst + gl_InstanceID;
  vec4 A = uRingA[ri];
  vec4 C = uRingC[ri];
  mat3 R = uRingRot[ri];
  float ang = aSeg.x * 6.28318530718;
  float ca = cos(ang);
  float sa = sin(ang);
  vec3 radial = R * vec3(ca, sa, 0.0);
  vec3 tangent = R * vec3(-sa, ca, 0.0);
  vec3 world = uCenter + radial * A.x;
  vec4 c0 = uViewProj * vec4(world, 1.0);
  vec4 c1 = uViewProj * vec4(world + tangent * (A.x * 0.02), 1.0);
  vec2 hv = uViewport.xy * 0.5;
  vec2 d = c1.xy / c1.w * hv - c0.xy / c0.w * hv;
  float dl = length(d);
  d = dl > 1e-6 ? d / dl : vec2(1.0, 0.0);
  vec2 nrm = vec2(-d.y, d.x);
  float lw = A.y * uPxScale;
  float headR = C.y * uPxScale;
  float halfExt = C.x > 0.5
    ? lw * 0.5 * (C.w > 0.0 ? 2.5 : 1.0) + 1.5
    : max(lw * 2.2, headR * 2.2) + 1.5;
  c0.xy += nrm * (aSeg.y * halfExt) / hv * c0.w;
  gl_Position = c0;
  vAcross = vec2(aSeg.y * halfExt, halfExt);
  vT = aSeg.x;
  vSide = world.z - uCenter.z;
  vRadial = radial;
  vA = vec4(A.x, lw, A.z, A.w);
  vB = uRingB[ri];
  vC = vec4(C.x, headR, C.z, C.w);
}
`;

export const RING_FS = HEADER + COMMON + `
in vec2 vAcross;
in float vT;
in float vSide;
in vec3 vRadial;
flat in vec4 vA;
flat in vec4 vB;
flat in vec4 vC;
uniform vec4 uPass;      // side (+1 front / -1 back), bloom pass, threshold, bloom gain
uniform vec4 uViewport;
uniform float uExposure;
uniform float uSat;
out vec4 outColor;

void main() {
  // derivatives first: they are undefined after a non-uniform discard
  float gT = max(length(vec2(dFdx(vT), dFdy(vT))), 1e-6);
  if (vSide * uPass.x < 0.0) discard;
  float d = abs(vAcross.x);
  float pxT = 1.0 / gT;                  // pixels per unit of t
  float frac = vA.z;
  float s = fract(vT - vA.w);            // position from the arc tail, 0..1
  float sdIn = min(s, frac - s) * pxT;
  float sdOut = min(s - frac, 1.0 - s) * pxT;
  float sd = s <= frac ? sdIn : -sdOut;   // signed px distance to the arc ends
  float arc = frac >= 0.999 ? 1.0 : sat(sd + 0.5) * step(0.0015, frac);
  float edge = edgeFade(gl_FragCoord.xy, uViewport);
  vec3 col;
  float alpha;

  if (vC.x > 0.5) {
    // ---- hard, opaque cage band (override): crisp edges, clamp blocks
    float hw = vA.y * 0.5;
    float blk = 0.0;
    if (vC.w > 0.0) {
      float q = abs(fract(vT * vC.w + 0.5) - 0.5) / vC.w;
      blk = sat((0.022 - q) * pxT + 0.5);
    }
    float w = mix(hw, hw * 2.5, blk);
    float cov = sat(w + 0.5 - d);
    vec3 Nr = normalize(vRadial);
    const vec3 Lk = vec3(-0.451, 0.752, 0.481);
    float lam = 0.32 + 0.68 * sat(dot(Nr, Lk) * 0.5 + 0.5);
    float spec = pow(sat(dot(reflect(vec3(0.0, 0.0, -1.0), Nr), Lk)), 20.0);
    float border = sat(1.0 - abs(d - (w - 1.1)));
    float stripe = sat(0.85 - d) * (1.0 - blk);
    vec3 steel = vec3(0.78, 0.81, 0.86) * lam + spec * 0.9;
    col = mix(steel, vB.rgb * 1.5, stripe);
    col *= 1.0 - border * 0.5;
    alpha = cov * vB.a * edge;
    if (uPass.y > 0.5) {
      vec3 b = max(vB.rgb * stripe * 1.5 * uExposure - uPass.z, 0.0) * uPass.w;
      outColor = vec4(b * alpha, alpha);
    } else {
      vec3 c = toDisplay(tonemap(col * uExposure));
      outColor = vec4(c * alpha, alpha);
    }
    return;
  }

  // ---- glowing probability arc on a faint full track
  float hw = max(vA.y * 0.5, 0.35);
  float core = sat(hw + 0.5 - d);
  float tube = sqrt(sat(1.0 - (d * d) / (hw * hw + 0.3)));
  float halo = exp(-d * d / (hw * hw * 5.0 + 1.5)) * 0.4;
  float line = (core * (0.5 + 0.5 * tube) + halo) * arc;
  float track = sat(0.85 - d) * vC.z * (1.0 - arc);
  float tk = (0.5 - abs(fract(vT * 10.0) - 0.5)) * 0.1 * pxT;
  float tick = sat(1.0 - tk) * sat(2.6 - d) * vC.z * 0.9;
  float ds = s - frac;
  ds -= floor(ds + 0.5);
  float hd = length(vec2(d, ds * pxT));
  float hr = max(vC.y, 0.5);
  float head = (sat(hr + 0.5 - hd) * 1.5 + exp(-hd * hd / (hr * hr * 3.0)) * 0.8) * step(0.004, frac);
  vec3 c0 = mix(vec3(luma(vB.rgb)), vB.rgb, uSat);
  col = c0 * (line + head) + c0 * (track + tick) * 0.7;
  col *= vB.a * edge;

  if (uPass.y > 0.5) {
    vec3 b = max(col * uExposure - uPass.z, 0.0) * uPass.w;
    outColor = vec4(b, max3(b));
  } else {
    vec3 c = toDisplay(tonemap(col * uExposure));
    outColor = vec4(c, max3(c));
  }
}
`;

// ------------------------------------------------------------------ particles

export const PART_VS = HEADER + `
layout(location = 0) in vec4 aSeed;
uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform mat3 uSysRot;
uniform vec4 uPart;     // time, eject (0..1), size px, intensity
uniform vec4 uPart2;    // radius min, radius max, orbit phase, twinkle speed
uniform float uPxScale;
out float vAlpha;
out float vSide;
void main() {
  float t = uPart.x;
  float inc = (aSeed.y - 0.5) * 2.6;
  float node = aSeed.z * 6.28318530718;
  // orbit speeds are quantised to {0.5, 0.75, 1} so the orbit clock can wrap
  // (at 4000 pi) without any particle jumping
  float dir = aSeed.x > 0.5 ? 1.0 : -1.0;
  float ang = aSeed.w * 43.98 + uPart2.z * (0.5 + 0.25 * floor(aSeed.w * 2.999)) * dir;
  float r = mix(uPart2.x, uPart2.y, aSeed.x);
  float life = fract(t * (0.22 + 0.35 * aSeed.y) + aSeed.z * 3.0);
  r += uPart.y * life * 1.0;
  vec3 p = vec3(cos(ang), 0.0, sin(ang)) * r;
  float ci = cos(inc), si = sin(inc);
  p = vec3(p.x, p.y * ci - p.z * si, p.y * si + p.z * ci);
  float cn = cos(node), sn = sin(node);
  p = vec3(p.x * cn + p.z * sn, p.y, -p.x * sn + p.z * cn);
  vec3 world = uCenter + uSysRot * p;
  gl_Position = uViewProj * vec4(world, 1.0);
  float tw = 0.5 + 0.5 * sin(t * uPart2.w * (1.0 + aSeed.y * 2.0) + aSeed.z * 40.0);
  float ej = mix(1.0, (1.0 - life) * clamp(life / 0.08, 0.0, 1.0), uPart.y);
  vAlpha = (0.35 + 0.65 * tw) * ej * uPart.w * (0.5 + 0.5 * aSeed.w);
  vSide = world.z - uCenter.z;
  gl_PointSize = max(uPart.z * uPxScale * (0.55 + 0.9 * aSeed.y) * (12.0 / gl_Position.w), 1.0);
}
`;

export const PART_FS = HEADER + COMMON + `
in float vAlpha;
in float vSide;
uniform vec4 uPass;     // side, bloom pass, threshold, bloom gain
uniform vec3 uColor;
uniform vec4 uViewport;
uniform float uExposure;
out vec4 outColor;
void main() {
  if (vSide * uPass.x < 0.0) discard;
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  float a = exp(-r2 * 3.5) * (1.0 - r2) * vAlpha * edgeFade(gl_FragCoord.xy, uViewport);
  vec3 col = uColor * a;
  if (uPass.y > 0.5) {
    vec3 b = max(col * uExposure - uPass.z, 0.0) * uPass.w;
    outColor = vec4(b, max3(b));
  } else {
    vec3 c = toDisplay(tonemap(col * uExposure));
    outColor = vec4(c, max3(c));
  }
}
`;

// ------------------------------------------------------------------ post

export const FULLSCREEN_VS = HEADER + `
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

// 9-tap gaussian in 5 bilinear fetches. When the target is smaller than the
// source this also performs the downsample.
export const BLUR_FS = HEADER + `
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uStep;
out vec4 outColor;
void main() {
  vec4 c = texture(uTex, vUv) * 0.2270270270;
  c += texture(uTex, vUv + uStep * 1.3846153846) * 0.3162162162;
  c += texture(uTex, vUv - uStep * 1.3846153846) * 0.3162162162;
  c += texture(uTex, vUv + uStep * 3.2307692308) * 0.0702702703;
  c += texture(uTex, vUv - uStep * 3.2307692308) * 0.0702702703;
  outColor = c;
}
`;

export const COMPOSITE_FS = HEADER + COMMON + `
in vec2 vUv;
uniform sampler2D uBloom0;
uniform sampler2D uBloom1;
uniform sampler2D uBloom2;
uniform vec4 uBloomW;    // level weights, gain
uniform vec4 uViewport;
uniform vec4 uOrb;       // centre (ndc xy), radius (fitted units), time
uniform vec4 uShockC;    // radius, intensity, width, chroma
uniform vec3 uShockCol;
uniform vec4 uHalo;      // colour, strength
uniform float uDecode;
out vec4 outColor;

void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uViewport.zw;
  vec2 dv = p - uOrb.xy * uViewport.zw;
  float r = length(dv);
  vec2 dir = dv / max(r, 1e-4);

  // shock front: refract the bloom lookup and add a chromatic ring
  float sw = max(uShockC.z, 1e-3);
  float sx = (r - uShockC.x) / sw;
  float sxe = exp(-sx * sx);
  vec2 uv = vUv - dir * (sx * sxe) * uShockC.y * 0.01 / uViewport.zw;

  vec2 ca = dir * (0.0018 + 0.003 * uShockC.w) * r / uViewport.zw;
  vec3 b0 = texture(uBloom0, uv).rgb;
  vec3 b1 = vec3(texture(uBloom1, uv + ca).r, texture(uBloom1, uv).g, texture(uBloom1, uv - ca).b);
  vec3 b2 = vec3(texture(uBloom2, uv + ca * 1.7).r, texture(uBloom2, uv).g, texture(uBloom2, uv - ca * 1.7).b);
  vec3 light = (b0 * uBloomW.x + b1 * uBloomW.y + b2 * uBloomW.z) * uDecode * uBloomW.w;

  float rn = r / max(uOrb.z, 1e-3);
  light += uHalo.rgb * uHalo.w * exp(-rn * rn * 0.5);

  float sr = (r - uShockC.x * 1.006) / sw;
  float sb = (r - uShockC.x * 0.994) / sw;
  vec3 sh = vec3(exp(-sr * sr), sxe, exp(-sb * sb));
  light += uShockCol * sh * uShockC.y;

  // hue-preserving soft roll-off, then a mild lift so the tail reads as light
  float lm = max(max3(light), 1e-5);
  vec3 col = light * ((1.0 - exp(-lm)) / lm);
  col = mix(col, 1.0 - exp(-light), 0.25);
  col = pow(col, vec3(0.8));
  col *= 1.0 - sstep(0.8, 0.985, length(p));
  float m = max3(col);
  col += (ign(gl_FragCoord.xy + fract(uOrb.w * 13.0) * 61.0) - 0.5) * (2.0 / 255.0) * sstep(0.0, 0.03, m);
  col = max(col, 0.0);
  outColor = vec4(col, max3(col));
}
`;

// Used only by the fallback path when shaders fail: draws a 2D canvas as a texture.
export const BLIT_FS = HEADER + `
in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
void main() { outColor = texture(uTex, vec2(vUv.x, 1.0 - vUv.y)); }
`;
