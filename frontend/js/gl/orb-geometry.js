// Signal orb: procedural geometry (built once per quality level, never per frame).

// Geodesic sphere: each of the 20 icosahedron faces is cut into an n x n
// triangular grid and projected onto the unit sphere. n = 64 gives 81,920
// triangles (about an icosphere of level 6) with 42,900 vertices, which still
// fits 16-bit indices. Shared edge vertices are duplicated per face; they are
// computed in double precision first, so both copies round to the same float32
// and the displaced surface stays watertight.
export function buildGeodesicSphere(n) {
  const t = (1 + Math.sqrt(5)) / 2;
  const V = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const F = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const perFace = ((n + 1) * (n + 2)) / 2;
  const vertexCount = 20 * perFace;
  const positions = new Float32Array(vertexCount * 3);
  const IndexArray = vertexCount > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(20 * n * n * 3);
  const rowStart = (i) => i * (n + 1) - (i * (i - 1)) / 2;

  let vi = 0;
  let ii = 0;
  for (let f = 0; f < 20; f++) {
    const A = V[F[f][0]], B = V[F[f][1]], C = V[F[f][2]];
    const base = f * perFace;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n - i; j++) {
        const u = i / n, w = j / n;
        let x = A[0] + (B[0] - A[0]) * u + (C[0] - A[0]) * w;
        let y = A[1] + (B[1] - A[1]) * u + (C[1] - A[1]) * w;
        let z = A[2] + (B[2] - A[2]) * u + (C[2] - A[2]) * w;
        const inv = 1 / Math.hypot(x, y, z);
        positions[vi++] = x * inv;
        positions[vi++] = y * inv;
        positions[vi++] = z * inv;
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n - i; j++) {
        const a = base + rowStart(i) + j;
        const b = base + rowStart(i + 1) + j;
        const c = a + 1;
        indices[ii++] = a; indices[ii++] = b; indices[ii++] = c;
        if (j < n - i - 1) {
          const d = b + 1;
          indices[ii++] = b; indices[ii++] = d; indices[ii++] = c;
        }
      }
    }
  }
  return { positions, indices, indexType: IndexArray === Uint32Array ? 'u32' : 'u16', count: ii };
}

// One ring as a triangle strip: (t along the circle 0..1, side -1/+1).
// Rings are expanded to screen-space ribbons in the vertex shader.
export function buildRingStrip(segments) {
  const data = new Float32Array((segments + 1) * 4);
  for (let k = 0; k <= segments; k++) {
    const t = k / segments;
    data[k * 4] = t; data[k * 4 + 1] = -1;
    data[k * 4 + 2] = t; data[k * 4 + 3] = 1;
  }
  return { data, count: (segments + 1) * 2 };
}

// Deterministic per-particle seeds (mulberry32), four floats in [0, 1).
export function buildParticleSeeds(count, seed = 0x5eed) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  const data = new Float32Array(count * 4);
  for (let i = 0; i < data.length; i++) data[i] = rnd();
  return data;
}
