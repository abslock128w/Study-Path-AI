// cohort-webgl.js
// WebGL2 renderer: instanced particle quads (one draw, plus an optional floor-reflection draw
// while the columns formation is involved), GL lines for the scatter cube / floor grid,
// one focus quad, HDR accumulation, optional half-res separable bloom and a tone-mapping
// composite into the transparent, premultiplied canvas.
import * as SH from './cohort-shaders.js';

const CTX_ATTRS = {
  alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
  preserveDrawingBuffer: false, powerPreference: 'high-performance',
};

const P_UNI = ['uViewProj', 'uPrevViewProj', 'uEye', 'uViewport', 'uShift', 'uShiftPrev', 'uTrail', 'uTrailV', 'uAspect',
  'uMode', 'uCopy', 'uIdxA', 'uIdxB', 'uIdxC', 'uMix', 'uJump', 'uMixPrev', 'uJumpPrev', 'uTime', 'uTimePrev',
  'uMotion', 'uStreamT', 'uArc', 'uArcC', 'uStreak', 'uMaxStreak', 'uLayerAlpha', 'uSizeScale', 'uMinPx', 'uMaxPx',
  'uDof', 'uFog', 'uNear', 'uClu', 'uCluAxis', 'uCol', 'uFloorY', 'uScatHalf', 'uFormSize', 'uFormBright',
  'uColors', 'uNeutral', 'uColorMix', 'uHi', 'uEnergy'];
const L_UNI = ['uViewProj', 'uShift', 'uScatHalf', 'uFloor', 'uSetW', 'uFog', 'uLineColor', 'uEnergy'];
const F_UNI = ['uViewProj', 'uShift', 'uFocusPos', 'uFocusPx', 'uViewport', 'uFocusColor', 'uTime', 'uFocusAlpha', 'uPulse', 'uEnergy'];
const D_UNI = ['uTex', 'uTexel', 'uUvScale'];
const B_UNI = ['uTex', 'uDir'];
const C_UNI = ['uScene', 'uBloom', 'uBloomAmt', 'uExposure', 'uIntensity', 'uUvScale'];

export function createWebGLRenderer(canvas, model, hooks = {}) {
  let gl = null;
  try { gl = canvas.getContext('webgl2', CTX_ATTRS); } catch (e) { gl = null; }
  if (!gl || gl.isContextLost()) return null;

  const R = { gl, hdr: false, lost: false, res: null, error: '', gpuMs: 0, maxSize: 4096 };
  const shiftTmp = new Float32Array(2);
  const dofTmp = new Float32Array(3);
  // Dynamic resolution: the scene is drawn into the lower-left `px` fraction of its framebuffer
  // and stretched back to full size by the composite pass. Changing `px` costs nothing (no
  // reallocation), so it can follow the motion frame by frame.
  let px = 1;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      const log = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error('shader compile failed: ' + log);
    }
    return s;
  }

  function link(vsSrc, fsSrc, names) {
    const vs = compile(gl.VERTEX_SHADER, vsSrc), fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = gl.getProgramInfoLog(p);
      gl.deleteProgram(p);
      throw new Error('program link failed: ' + log);
    }
    const u = {};
    for (const n of names) u[n] = gl.getUniformLocation(p, n);
    return { p, u };
  }

  function makeTarget(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (R.fmt === 'r11') gl.texImage2D(gl.TEXTURE_2D, 0, gl.R11F_G11F_B10F, w, h, 0, gl.RGB, gl.HALF_FLOAT, null);
    else if (R.fmt === 'rgba16f') gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, ok };
  }

  function freeTarget(t) {
    if (!t) return;
    gl.deleteTexture(t.tex);
    gl.deleteFramebuffer(t.fbo);
  }

  function allocTargets(w, h) {
    const res = R.res;
    freeTarget(res.scene); freeTarget(res.bloomA); freeTarget(res.bloomB);
    res.scene = makeTarget(w, h);
    while (!res.scene.ok && R.fmt !== 'rgba8') { // packed / half float not renderable: step down
      freeTarget(res.scene);
      R.fmt = R.fmt === 'r11' ? 'rgba16f' : 'rgba8';
      res.scene = makeTarget(w, h);
    }
    R.hdr = R.fmt !== 'rgba8';
    if (!res.scene.ok) throw new Error('scene framebuffer incomplete');
    res.bw = Math.max(1, w >> 2); res.bh = Math.max(1, h >> 2); // quarter-res bloom
    res.bloomA = makeTarget(res.bw, res.bh);
    res.bloomB = makeTarget(res.bw, res.bh);
    if (!res.bloomA.ok || !res.bloomB.ok) { freeTarget(res.bloomA); freeTarget(res.bloomB); res.bloomA = res.bloomB = null; }
    res.w = w; res.h = h;
  }

  function init() {
    const cbf = gl.getExtension('EXT_color_buffer_float');
    const cbh = !cbf && gl.getExtension('EXT_color_buffer_half_float');
    R.fmt = cbf ? 'r11' : cbh ? 'rgba16f' : 'rgba8'; // packed float halves the scene bandwidth
    R.hdr = R.fmt !== 'rgba8';
    R.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), 8192);
    R.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    R.queries = []; R.gpuMs = 0;
    const res = { w: 0, h: 0, bA: -1, bB: -1, bC: -1 };
    res.part = link(SH.PARTICLE_VS, SH.PARTICLE_FS, P_UNI);
    res.line = link(SH.LINE_VS, SH.LINE_FS, L_UNI);
    res.focus = link(SH.FOCUS_VS, SH.FOCUS_FS, F_UNI);
    res.down = link(SH.QUAD_VS, SH.DOWN_FS, D_UNI);
    res.blur = link(SH.QUAD_VS, SH.BLUR_FS, B_UNI);
    res.comp = link(SH.QUAD_VS, SH.COMP_FS, C_UNI);

    res.formBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, res.formBuf);
    gl.bufferData(gl.ARRAY_BUFFER, model.forms.length ? model.forms : new Float32Array(4), gl.STATIC_DRAW);
    res.metaBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, res.metaBuf);
    gl.bufferData(gl.ARRAY_BUFFER, model.meta.length ? model.meta : new Float32Array(4), gl.STATIC_DRAW);
    res.cornerBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, res.cornerBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    res.partVao = gl.createVertexArray();
    gl.bindVertexArray(res.partVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, res.formBuf);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 16, 0);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, res.metaBuf);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 16, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, res.cornerBuf);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(4, 0);

    res.lineBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, res.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, model.lines, gl.STATIC_DRAW);
    res.lineCount = model.lines.length / 4;
    res.lineVao = gl.createVertexArray();
    gl.bindVertexArray(res.lineVao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    res.emptyVao = gl.createVertexArray();
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    R.res = res;
  }

  function bindForms(a, b, c) {
    const res = R.res, sz = model.n * 16;
    if (a === res.bA && b === res.bB && c === res.bC) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, res.formBuf);
    if (a !== res.bA) { gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, a * sz); res.bA = a; }
    if (b !== res.bB) { gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, b * sz); res.bB = b; }
    if (c !== res.bC) { gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 16, c * sz); res.bC = c; }
  }

  function camUniforms(u, cam, sx, sy) {
    gl.uniformMatrix4fv(u.uViewProj, false, cam.vp);
    shiftTmp[0] = sx; shiftTmp[1] = sy;
    gl.uniform2fv(u.uShift, shiftTmp);
  }

  function drawLines(F) {
    const w0 = F.setW[0], w1 = F.setW[1];
    if (w0 < 0.002 && w1 < 0.002) return;
    const { p, u } = R.res.line, L = F.L;
    gl.useProgram(p);
    gl.bindVertexArray(R.res.lineVao);
    gl.uniform1f(u.uScatHalf, L.scatHalf);
    gl.uniform4fv(u.uFloor, L.floor);
    gl.uniform3fv(u.uLineColor, F.lineColor);
    gl.uniform1f(u.uEnergy, R.hdr ? 1 : 0.25);
    if (F.mode === 0) {
      camUniforms(u, F.cam, F.shift[0], F.shift[1]);
      gl.uniform2fv(u.uFog, F.cam.fog);
      gl.uniform2f(u.uSetW, w0, w1);
      gl.drawArrays(gl.LINES, 0, R.res.lineCount);
    } else {
      for (let s = 0; s < 2; s++) {
        const w = F.setW[s];
        if (w < 0.002) continue;
        const cam = F.statCams[s === 0 ? 1 : 3];
        camUniforms(u, cam, F.pageOff[0] + cam.shift[0], F.pageOff[1] + cam.shift[1]);
        gl.uniform2fv(u.uFog, cam.fog);
        gl.uniform2f(u.uSetW, s === 0 ? w : 0, s === 1 ? w : 0);
        gl.drawArrays(gl.LINES, 0, R.res.lineCount);
      }
    }
  }

  function particleCam(u, cam, sx, sy) {
    camUniforms(u, cam, sx, sy);
    gl.uniform3fv(u.uEye, cam.eye);
    gl.uniform1f(u.uSizeScale, cam.sizeScale * px);
    dofTmp[0] = cam.dof[0]; dofTmp[1] = cam.dof[1] * px; dofTmp[2] = cam.dof[2] * px;
    gl.uniform3fv(u.uDof, dofTmp);
    gl.uniform2fv(u.uFog, cam.fog);
  }

  function drawParticles(F) {
    const n = model.n;
    if (n <= 0) return;
    const { p, u } = R.res.part, L = F.L;
    gl.useProgram(p);
    gl.bindVertexArray(R.res.partVao);
    gl.uniform2f(u.uViewport, F.bufW * px, F.bufH * px);
    gl.uniform1f(u.uAspect, F.aspect);
    gl.uniform4fv(u.uTrail, F.trail);
    gl.uniform2fv(u.uTrailV, F.trailV);
    gl.uniform1f(u.uTime, F.time);
    gl.uniform1f(u.uTimePrev, F.timePrev);
    gl.uniform1f(u.uMotion, F.motion);
    gl.uniform1f(u.uStreamT, F.streamT);
    gl.uniform1f(u.uMinPx, F.minPx * px);
    gl.uniform1f(u.uMaxPx, F.maxPx * px);
    gl.uniform1f(u.uNear, F.near);
    gl.uniform4fv(u.uClu, L.clu);
    gl.uniform4fv(u.uCluAxis, L.cluAxis);
    gl.uniform4fv(u.uCol, L.col);
    gl.uniform1f(u.uFloorY, L.floorY);
    gl.uniform1f(u.uScatHalf, L.scatHalf);
    gl.uniform1fv(u.uFormSize, L.formSize);
    gl.uniform1fv(u.uFormBright, L.formBright);
    gl.uniform3fv(u.uColors, F.colors);
    gl.uniform3fv(u.uNeutral, F.neutral);
    gl.uniform1f(u.uColorMix, F.colorMix);
    gl.uniform4fv(u.uHi, F.hi);
    gl.uniform1f(u.uEnergy, R.hdr ? 1 : 0.25);
    gl.uniform1f(u.uMaxStreak, F.maxStreak * px);
    if (F.mode === 0) {
      bindForms(F.idxA, F.idxB, F.idxC);
      gl.uniform1i(u.uMode, 0);
      gl.uniform1i(u.uIdxA, F.idxA); gl.uniform1i(u.uIdxB, F.idxB); gl.uniform1i(u.uIdxC, F.idxC);
      gl.uniform1f(u.uMix, F.mix); gl.uniform1f(u.uJump, F.jump);
      gl.uniform1f(u.uMixPrev, F.mixPrev); gl.uniform1f(u.uJumpPrev, F.jumpPrev);
      gl.uniform4fv(u.uArc, F.arc); gl.uniform4fv(u.uArcC, F.arcC);
      gl.uniform1f(u.uStreak, F.streak);
      gl.uniform1f(u.uLayerAlpha, 1);
      gl.uniformMatrix4fv(u.uPrevViewProj, false, F.prevVP);
      gl.uniform2fv(u.uShiftPrev, F.shiftPrev);
      particleCam(u, F.cam, F.shift[0], F.shift[1]);
      gl.uniform1i(u.uCopy, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      if (F.reflect) {
        gl.uniform1i(u.uCopy, 1);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      }
    } else {
      gl.uniform1i(u.uMode, 1);
      gl.uniform1i(u.uCopy, 0);
      gl.uniform1f(u.uStreak, 0);
      gl.uniform1f(u.uMix, 0); gl.uniform1f(u.uJump, 0);
      for (let i = 0; i < F.layerCount; i++) {
        const fi = F.layerIdx[i], cam = F.statCams[fi];
        bindForms(fi, R.res.bB < 0 ? 0 : R.res.bB, R.res.bC < 0 ? 0 : R.res.bC);
        gl.uniform1i(u.uIdxA, fi); gl.uniform1i(u.uIdxB, fi); gl.uniform1i(u.uIdxC, fi);
        gl.uniform1f(u.uLayerAlpha, F.layerAlpha[i]);
        particleCam(u, cam, F.pageOff[0] + cam.shift[0], F.pageOff[1] + cam.shift[1]);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      }
    }
  }

  function drawFocus(F) {
    if (!F.focusOn || F.focusAlpha < 0.003) return;
    const { p, u } = R.res.focus;
    gl.useProgram(p);
    gl.bindVertexArray(R.res.emptyVao);
    const cam = F.mode === 0 ? F.cam : F.statCams[F.focusCam];
    const sx = F.mode === 0 ? F.shift[0] : F.pageOff[0] + cam.shift[0];
    const sy = F.mode === 0 ? F.shift[1] : F.pageOff[1] + cam.shift[1];
    camUniforms(u, cam, sx, sy);
    gl.uniform3fv(u.uFocusPos, F.focusPos);
    gl.uniform1f(u.uFocusPx, F.focusPx * px);
    gl.uniform2f(u.uViewport, F.bufW * px, F.bufH * px);
    gl.uniform3fv(u.uFocusColor, F.focusColor);
    gl.uniform1f(u.uTime, F.time);
    gl.uniform1f(u.uFocusAlpha, F.focusAlpha);
    gl.uniform1f(u.uPulse, F.pulse);
    gl.uniform1f(u.uEnergy, R.hdr ? 1 : 0.25);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function pass(prog, target, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.p);
  }

  function pollTimer() {
    const q = R.queries;
    while (q.length && gl.getQueryParameter(q[0], gl.QUERY_RESULT_AVAILABLE)) {
      const ns = gl.getQueryParameter(q[0], gl.QUERY_RESULT);
      if (!gl.getParameter(R.timer.GPU_DISJOINT_EXT)) R.gpuMs = R.gpuMs * 0.9 + (ns / 1e6) * 0.1;
      gl.deleteQuery(q.shift());
    }
  }

  function render(F) {
    if (R.lost || !R.res) return false;
    const res = R.res;
    if (F.bufW !== res.w || F.bufH !== res.h) allocTargets(F.bufW, F.bufH);
    let query = null;
    if (R.timer && F.measureGpu && R.queries.length < 2) {
      query = gl.createQuery();
      gl.beginQuery(R.timer.TIME_ELAPSED_EXT, query);
    }
    const want = F.drs > 0 && F.drs < 1 ? F.drs : 1;
    const sw = Math.max(1, Math.round(res.w * want)), sh = Math.max(1, Math.round(res.h * want));
    px = sw / res.w;
    const us = sw / res.w, vs = sh / res.h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.scene.fbo);
    gl.viewport(0, 0, sw, sh);
    gl.clearColor(0, 0, 0, 0);
    // Clear a two-pixel margin as well, so filtering at the edge never picks up an older, larger frame.
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, Math.min(res.w, sw + 2), Math.min(res.h, sh + 2));
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    drawLines(F);
    drawParticles(F);
    drawFocus(F);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(res.emptyVao);
    const bloom = F.bloom > 0.002 && res.bloomA ? F.bloom : 0;
    gl.activeTexture(gl.TEXTURE0);
    if (bloom > 0) {
      pass(res.down, res.bloomA, res.bw, res.bh);
      gl.bindTexture(gl.TEXTURE_2D, res.scene.tex);
      gl.uniform1i(res.down.u.uTex, 0);
      gl.uniform2f(res.down.u.uTexel, 1 / res.w, 1 / res.h);
      gl.uniform2f(res.down.u.uUvScale, us, vs);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      pass(res.blur, res.bloomB, res.bw, res.bh);
      gl.bindTexture(gl.TEXTURE_2D, res.bloomA.tex);
      gl.uniform1i(res.blur.u.uTex, 0);
      gl.uniform2f(res.blur.u.uDir, 1.25 / res.bw, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      pass(res.blur, res.bloomA, res.bw, res.bh);
      gl.bindTexture(gl.TEXTURE_2D, res.bloomB.tex);
      gl.uniform2f(res.blur.u.uDir, 0, 1.25 / res.bh);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    pass(res.comp, null, F.bufW, F.bufH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.scene.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloom > 0 ? res.bloomA.tex : res.scene.tex);
    gl.uniform1i(res.comp.u.uScene, 0);
    gl.uniform1i(res.comp.u.uBloom, 1);
    gl.uniform1f(res.comp.u.uBloomAmt, bloom);
    gl.uniform1f(res.comp.u.uExposure, R.hdr ? 1 : 4);
    gl.uniform1f(res.comp.u.uIntensity, F.intensity);
    gl.uniform2f(res.comp.u.uUvScale, us, vs);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    if (query) { gl.endQuery(R.timer.TIME_ELAPSED_EXT); R.queries.push(query); }
    if (R.timer && R.queries.length) pollTimer();
    return true;
  }

  function onLost(e) {
    e.preventDefault();
    R.lost = true;
    R.res = null;
    if (hooks.onLost) hooks.onLost();
  }

  function onRestored() {
    R.lost = false;
    try {
      init();
      if (hooks.onRestored) hooks.onRestored();
    } catch (err) {
      R.error = String(err && err.message || err);
      if (hooks.onFail) hooks.onFail(err);
    }
  }

  function destroy() {
    canvas.removeEventListener('webglcontextlost', onLost, false);
    canvas.removeEventListener('webglcontextrestored', onRestored, false);
    const res = R.res;
    R.res = null;
    if (!res || gl.isContextLost()) return;
    for (const k of ['part', 'line', 'focus', 'down', 'blur', 'comp']) gl.deleteProgram(res[k].p);
    gl.deleteBuffer(res.formBuf); gl.deleteBuffer(res.metaBuf); gl.deleteBuffer(res.cornerBuf); gl.deleteBuffer(res.lineBuf);
    gl.deleteVertexArray(res.partVao); gl.deleteVertexArray(res.lineVao); gl.deleteVertexArray(res.emptyVao);
    freeTarget(res.scene); freeTarget(res.bloomA); freeTarget(res.bloomB);
    for (const q of R.queries) gl.deleteQuery(q);
    R.queries.length = 0;
    // leave the default framebuffer transparent
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  try {
    init();
  } catch (err) {
    R.error = String(err && err.message || err);
    if (typeof console !== 'undefined') console.warn('[cohort-field] WebGL2 init failed, using 2D fallback:', R.error);
    try { destroy(); } catch (e) { /* ignore */ }
    return null;
  }
  canvas.addEventListener('webglcontextlost', onLost, false);
  canvas.addEventListener('webglcontextrestored', onRestored, false);

  return {
    get lost() { return R.lost; },
    get hdr() { return R.hdr; },
    get format() { return R.fmt; },
    get error() { return R.error; },
    get gpuMs() { return R.gpuMs; },

    get maxSize() { return R.maxSize; },
    gl,
    render,
    destroy,
  };
}
