// Ambient 3D backdrop for the signed-in pages: the same cohort particle field as the public site
// (one particle per student), held in one formation, dimmed, and pushed aside by the cursor.
//
//   const backdrop = mountBackdrop(canvas, { formation: 'nebula', intensity: 0.5 });
//   await backdrop.setFormation('orbit', { duration: 1.4 }); // resolves when the flight lands
//   backdrop.setIntensity(0.2);
//   backdrop.destroy();
//
// mountBackdrop returns at once; the data and the WebGL module load in the background and the field
// fades in when ready. If WebGL, the data or the module is unavailable it fails silently: the canvas
// stays empty over the plain dark page background and every method keeps working as a no-op.
// Formations: 'nebula', 'scatter', 'clusters', 'columns', 'orbit'.

import { reducedMotion, finePointer, token } from '../core/env.js';

let cohortPromise = null;

/** The cohort is fetched once per page, however many backdrops ask for it. */
function loadCohort() {
  if (!cohortPromise) {
    cohortPromise = Promise.all([
      fetch('/assets/data/cohort.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('cohort.json')))),
      fetch('/assets/data/cohort.bin').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('cohort.bin')))),
    ]).then(([meta, buffer]) => ({ meta, data: new Uint8Array(buffer) }));
  }
  return cohortPromise;
}

function hasWebGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    // Free the probe context at once: browsers cap how many can be alive.
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

const FORMATIONS = ['nebula', 'scatter', 'clusters', 'columns', 'orbit'];

export function mountBackdrop(canvas, { formation = 'nebula', intensity = 0.5, offset = [0, 0], colorMix = 1, pointer = true } = {}) {
  let field = null;
  let destroyed = false;
  let wanted = { formation, intensity, offset, colorMix };
  const cleanups = [];

  const handle = {
    get field() {
      return field;
    },
    /** Resolves true once the field is drawing, false if it is unavailable. */
    ready: null,
    setFormation(name, { duration = 1.6 } = {}) {
      wanted.formation = name;
      if (!field || !FORMATIONS.includes(name)) return Promise.resolve(false);
      return field.setFormation(name, { duration: reducedMotion ? 0 : duration });
    },
    setIntensity(value) {
      wanted.intensity = value;
      if (field) field.setIntensity(value);
    },
    setOffset(x, y) {
      wanted.offset = [x, y];
      if (field) field.setOffset(x, y);
    },
    destroy() {
      destroyed = true;
      for (const cleanup of cleanups) cleanup();
      if (field) field.destroy();
      field = null;
    },
  };

  handle.ready = (async () => {
    if (!canvas || !hasWebGL()) return false;
    try {
      const [cohort, module] = await Promise.all([loadCohort(), import('../gl/cohort-field.js')]);
      if (destroyed) return false;
      const index = Math.max(0, FORMATIONS.indexOf(wanted.formation));
      field = module.createCohortField(canvas, {
        data: cohort.data,
        stride: cohort.meta.stride || 7,
        count: cohort.meta.count,
        colors: {
          low: token('--low'),
          average: token('--average'),
          good: token('--good'),
          excellent: token('--excellent'),
          neutral: token('--neutral'),
          focus: '#ffffff',
        },
        maxDpr: 2,
        reducedMotion,
        // Starts dark and fades up to the wanted intensity (the field eases it on its own).
        initial: { progress: index, intensity: reducedMotion ? wanted.intensity : 0, colorMix: wanted.colorMix, offset: wanted.offset },
      });
      // The field can fall back to a CPU-drawn 2D canvas; as a backdrop that is not worth the cost.
      if (field.mode !== 'webgl2') throw new Error(`renderer is ${field.mode}`);
      field.setIntensity(wanted.intensity);
      canvas.classList.add('is-live');
    } catch (error) {
      console.warn('[backdrop] particle field unavailable, using the plain background:', error && error.message);
      if (field) field.destroy();
      field = null;
      return false;
    }

    // The cursor pushes particles aside. Coordinates are -1..1 with y up; the window size is
    // cached on resize so the pointer handler never asks for layout.
    if (pointer && finePointer && !reducedMotion) {
      let w = window.innerWidth;
      let h = window.innerHeight;
      const onResize = () => {
        w = window.innerWidth;
        h = window.innerHeight;
      };
      const onMove = (event) => {
        if (field) field.setPointer((event.clientX / w) * 2 - 1, -((event.clientY / h) * 2 - 1));
      };
      const onLeave = () => {
        if (field) field.setPointer(null);
      };
      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('pointermove', onMove, { passive: true });
      document.documentElement.addEventListener('pointerleave', onLeave);
      cleanups.push(() => {
        window.removeEventListener('resize', onResize);
        window.removeEventListener('pointermove', onMove);
        document.documentElement.removeEventListener('pointerleave', onLeave);
      });
    }
    return true;
  })();

  return handle;
}
