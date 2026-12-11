/* ==========================================================================
   Assimilis Holo Models — realistic 3D holograms from a small scene spec
   A hologram is a SPEC (plain JSON an AI can write in a few hundred tokens):
     { title, palette, model?: 'human'|'armor'|'batsignal'|'sportscar',
       parts: [ … ], labels: [ … ], animate: { spin, scan } }
   Parts are blended into ONE smooth surface (signed distance fields + surface nets), so organic and machined shapes
   look solid and real instead of stick figures:
     ellipsoid {at,size:[rx,ry,rz]}   sphere {at,r}   capsule {from,to,r}   cone {from,to,r,r2}
     box {at,size:[hx,hy,hz],round}   cylinder {at,r,h}   torus {at,R,r}
     common: rot:[degX,degY,degZ], mirror:true (copy at -x), blend:0.03 (smooth join), cut:true (carve away),
             glow:true (separate bright part: lights, reactors, eyes), group:'name'
     shape2d {points:[[x,y]…], holes:[[[x,y]…]], at, rot, scale, depth}   beam {from,to,r,r2}
   Labels: { text, at:[x,y,z] } draw a leader line to the text. Units: about 2 = the model's height.
   Built-ins are written in the same spec format (see BUILTINS) and are the reference for new holograms.
   ========================================================================== */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180;

  // ── signed distance functions ─────────────────────────────────────────────
  const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
  function sdEllipsoid(x, y, z, rx, ry, rz) {
    const k0 = len3(x / rx, y / ry, z / rz), k1 = len3(x / (rx * rx), y / (ry * ry), z / (rz * rz));
    return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
  }
  function sdRoundCone(px, py, pz, ax, ay, az, bx, by, bz, r1, r2) {
    const bax = bx - ax, bay = by - ay, baz = bz - az, l2 = bax * bax + bay * bay + baz * baz;
    const rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
    const pax = px - ax, pay = py - ay, paz = pz - az;
    const y = pax * bax + pay * bay + paz * baz, z = y - l2;
    const xx = pax * l2 - bax * y, xy = pay * l2 - bay * y, xz = paz * l2 - baz * y;
    const x2 = xx * xx + xy * xy + xz * xz, y2 = y * y * l2, z2 = z * z * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
  }
  function sdRoundBox(x, y, z, hx, hy, hz, r) {
    const qx = Math.abs(x) - hx + r, qy = Math.abs(y) - hy + r, qz = Math.abs(z) - hz + r;
    return len3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
  }
  function sdCylinder(x, y, z, r, h) {
    const dx = Math.hypot(x, z) - r, dy = Math.abs(y) - h;
    return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  }
  const sdTorus = (x, y, z, R, r) => Math.hypot(Math.hypot(x, z) - R, y) - r;
  function smin(a, b, k) { if (k <= 0) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
  function smax(a, b, k) { return -smin(-a, -b, k); }

  function rotMatrix(rot) { // world -> local: the transpose of three.js Euler 'XYZ' (R = Rx*Ry*Rz), degrees
    if (!rot) return null;
    const [ax, ay, az] = rot.map((d) => (d || 0) * D2R);
    const a = Math.cos(ax), b = Math.sin(ax), c = Math.cos(ay), d = Math.sin(ay), e = Math.cos(az), f = Math.sin(az);
    const R = [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
    return [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  }

  /** One spec part -> distance function (x,y,z) => d. */
  function partSdf(p) {
    if (!p) return () => 1e9;
    const at = p.at || [0, 0, 0], m = rotMatrix(p.rot);
    const local = (x, y, z) => {
      let lx = x - at[0], ly = y - at[1], lz = z - at[2];
      if (m) { const a = m[0] * lx + m[1] * ly + m[2] * lz, b = m[3] * lx + m[4] * ly + m[5] * lz, c = m[6] * lx + m[7] * ly + m[8] * lz; lx = a; ly = b; lz = c; }
      return [lx, ly, lz];
    };
    switch (p.shape) {
      case 'sphere': return (x, y, z) => len3(x - at[0], y - at[1], z - at[2]) - (p.r || 0.1);
      case 'ellipsoid': { const s = p.size || [0.1, 0.1, 0.1]; return (x, y, z) => { const [a, b, c] = local(x, y, z); return sdEllipsoid(a, b, c, s[0], s[1], s[2]); }; }
      case 'capsule': case 'cone': {
        const f = p.from || [0, 0, 0], t = p.to || [0, 0.2, 0], r1 = p.r || 0.05, r2 = p.shape === 'cone' ? (p.r2 ?? r1 * 0.6) : r1;
        if (Math.abs(r1 - r2) < 1e-4) {
          return (x, y, z) => {
            const bx = t[0] - f[0], by = t[1] - f[1], bz = t[2] - f[2], px = x - f[0], py = y - f[1], pz = z - f[2];
            const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
            return len3(px - bx * h, py - by * h, pz - bz * h) - r1;
          };
        }
        return (x, y, z) => sdRoundCone(x, y, z, f[0], f[1], f[2], t[0], t[1], t[2], r1, r2);
      }
      case 'box': { const s = p.size || [0.1, 0.1, 0.1], r = p.round ?? Math.min(...s) * 0.25; return (x, y, z) => { const [a, b, c] = local(x, y, z); return sdRoundBox(a, b, c, s[0], s[1], s[2], r); }; }
      case 'cylinder': return (x, y, z) => { const [a, b, c] = local(x, y, z); return sdCylinder(a, b, c, p.r || 0.1, (p.h || 0.2) / 2); };
      case 'torus': return (x, y, z) => { const [a, b, c] = local(x, y, z); return sdTorus(a, b, c, p.R || 0.2, p.r || 0.03); };
      default: return () => 1e9;
    }
  }
  function partBounds(p) {
    const pts = [], pad = (p.r || 0) + (p.R || 0) + Math.max(...(p.size || [0])) + (p.h || 0) / 2 + 0.02;
    if (p.from) pts.push(p.from, p.to || p.from); else pts.push(p.at || [0, 0, 0]);
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    pts.forEach((q) => { for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q[i] - pad); hi[i] = Math.max(hi[i], q[i] + pad); } });
    return [lo, hi];
  }
  function expandMirror(parts) {
    const out = [];
    parts.forEach((p) => {
      if (p && p.mirror) {
        out.push(Object.assign({}, p, { mirror: false }));
        const f = (v) => (v ? [-v[0], v[1], v[2]] : v);
        out.push(Object.assign({}, p, { at: f(p.at), from: f(p.from), to: f(p.to), rot: p.rot ? [p.rot[0], -p.rot[1], -p.rot[2]] : p.rot, mirror: false }));
      } else if (p) {
        out.push(p);
      }
    });
    return out;
  }

  /** Smooth surface of all solid parts (surface nets on a grid). Returns {positions, normals, indices}. */
  function sdfMesh(parts, detail) {
    const solid = parts.filter((p) => !p.glow && SOLID.has(p.shape));
    if (!solid.length) return null;
    const fns = solid.map((p) => ({ f: partSdf(p), k: p.blend ?? 0.02, cut: !!p.cut, b: partBounds(p) }));
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    fns.filter((q) => !q.cut).forEach((q) => { for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q.b[0][i]); hi[i] = Math.max(hi[i], q.b[1][i]); } });
    const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const h = detail || ext / 150;
    for (let i = 0; i < 3; i++) { lo[i] -= h * 2; hi[i] += h * 2; }
    const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1;
    const sdf = (x, y, z) => {
      let d = 1e9;
      for (let i = 0; i < fns.length; i++) {
        const q = fns[i];
        if (q.cut) continue;
        if (x < q.b[0][0] - q.k || x > q.b[1][0] + q.k || y < q.b[0][1] - q.k || y > q.b[1][1] + q.k || z < q.b[0][2] - q.k || z > q.b[1][2] + q.k) {
          // outside this part's box: its distance is at least the box distance; skip unless needed
          const bd = Math.max(q.b[0][0] - x, x - q.b[1][0], q.b[0][1] - y, y - q.b[1][1], q.b[0][2] - z, z - q.b[1][2]);
          if (bd > d + q.k) continue;
        }
        d = smin(d, q.f(x, y, z), q.k);
      }
      for (let i = 0; i < fns.length; i++) { const q = fns[i]; if (q.cut) d = smax(d, -q.f(x, y, z), q.k); }
      return d;
    };
    const field = new Float32Array(nx * ny * nz);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) field[i + nx * (j + ny * k)] = sdf(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
    // surface nets
    const vid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
    const pos = [], nrm = [], idx = [], owner = [];
    const F = (i, j, k) => field[i + nx * (j + ny * k)];
    const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const cid = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
    const v = new Float32Array(8);
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      let mask = 0;
      for (let c = 0; c < 8; c++) { v[c] = F(i + C[c][0], j + C[c][1], k + C[c][2]); if (v[c] < 0) mask |= 1 << c; }
      if (mask === 0 || mask === 255) continue;
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (const [a, b] of EDGES) {
        if ((v[a] < 0) === (v[b] < 0)) continue;
        const t = v[a] / (v[a] - v[b]);
        sx += C[a][0] + (C[b][0] - C[a][0]) * t; sy += C[a][1] + (C[b][1] - C[a][1]) * t; sz += C[a][2] + (C[b][2] - C[a][2]) * t; n++;
      }
      const x = lo[0] + (i + sx / n) * h, y = lo[1] + (j + sy / n) * h, z = lo[2] + (k + sz / n) * h;
      const e = h * 0.5;
      let gx = sdf(x + e, y, z) - sdf(x - e, y, z), gy = sdf(x, y + e, z) - sdf(x, y - e, z), gz = sdf(x, y, z + e) - sdf(x, y, z - e);
      const gl = Math.hypot(gx, gy, gz) || 1;
      vid[cid(i, j, k)] = pos.length / 3;
      pos.push(x, y, z); nrm.push(gx / gl, gy / gl, gz / gl);
      let best = 0, bd = 1e9;
      for (let q = 0; q < fns.length; q++) { if (fns[q].cut) continue; const dq = fns[q].f(x, y, z); if (dq < bd) { bd = dq; best = q; } }
      owner.push(best);
    }
    // faces: for each grid edge with a sign change, connect the 4 cells around it
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const inside = F(i, j, k) < 0;
      if (i < nx - 1 && (F(i + 1, j, k) < 0) !== inside) quad(cid(i, j - 1, k - 1), cid(i, j, k - 1), cid(i, j, k), cid(i, j - 1, k), inside);
      if (j < ny - 1 && (F(i, j + 1, k) < 0) !== inside) quad(cid(i - 1, j, k - 1), cid(i - 1, j, k), cid(i, j, k), cid(i, j, k - 1), inside);
      if (k < nz - 1 && (F(i, j, k + 1) < 0) !== inside) quad(cid(i - 1, j - 1, k), cid(i, j - 1, k), cid(i, j, k), cid(i - 1, j, k), inside);
    }
    function quad(a, b, c, d, flip) {
      a = vid[a]; b = vid[b]; c = vid[c]; d = vid[d];
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      if (flip) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
    }
    return { positions: new Float32Array(pos), normals: new Float32Array(nrm), indices: new Uint32Array(idx), owner: new Uint16Array(owner), parts: solid };
  }
  const SOLID = new Set(['sphere', 'ellipsoid', 'capsule', 'cone', 'box', 'cylinder', 'torus']);

  // ── built-in holograms (written in the spec format; the reference for new ones) ──
  function humanParts(bulk, color) {
    const b = bulk || 0; // armour adds bulk
    return withColor(color, [
      { shape: 'ellipsoid', at: [0, 1.64, 0.005], size: [0.085 + b, 0.112 + b, 0.1 + b], blend: 0.03, group: 'head' },
      { shape: 'ellipsoid', at: [0, 1.565, 0.03], size: [0.066 + b, 0.06, 0.07], blend: 0.04, group: 'head' }, // jaw
      { shape: 'sphere', at: [0, 1.605, 0.098], r: 0.016, blend: 0.02, group: 'head' }, // nose
      { shape: 'capsule', from: [0, 1.43, -0.01], to: [0, 1.55, 0.0], r: 0.05 + b * 0.6, blend: 0.04, group: 'neck' },
      { shape: 'capsule', from: [-0.16, 1.405, -0.01], to: [0.16, 1.405, -0.01], r: 0.054 + b, blend: 0.07, group: 'chest' }, // shoulders / trapezius
      { shape: 'ellipsoid', at: [0, 1.27, 0.0], size: [0.182 + b, 0.172, 0.108 + b], blend: 0.06, group: 'chest' }, // rib cage
      { shape: 'ellipsoid', at: [0.078, 1.305, 0.06], size: [0.088, 0.05, 0.036 + b * 0.5], mirror: true, blend: 0.05, group: 'chest' }, // pectorals
      { shape: 'ellipsoid', at: [0, 1.07, 0.005], size: [0.142 + b, 0.15, 0.09 + b], blend: 0.07, group: 'core' }, // abdomen
      { shape: 'ellipsoid', at: [0, 0.925, -0.005], size: [0.15 + b, 0.1, 0.098 + b], blend: 0.06, group: 'core' }, // pelvis
      { shape: 'ellipsoid', at: [0.065, 0.885, -0.06], size: [0.068, 0.075, 0.055], mirror: true, blend: 0.05, group: 'core' }, // glutes
      { shape: 'ellipsoid', at: [0.215, 1.375, -0.005], size: [0.07 + b, 0.064 + b, 0.064 + b], mirror: true, blend: 0.05, group: 'arms' }, // deltoids
      { shape: 'cone', from: [0.225, 1.35, -0.01], to: [0.262, 1.08, -0.02], r: 0.05 + b, r2: 0.04 + b, mirror: true, blend: 0.04, group: 'arms' }, // upper arm
      { shape: 'ellipsoid', at: [0.24, 1.23, 0.022], size: [0.038, 0.072, 0.037], mirror: true, blend: 0.03, group: 'arms' }, // biceps
      { shape: 'cone', from: [0.262, 1.08, -0.02], to: [0.29, 0.84, 0.03], r: 0.042 + b, r2: 0.028 + b * 0.8, mirror: true, blend: 0.035, group: 'arms' }, // forearm
      { shape: 'ellipsoid', at: [0.3, 0.77, 0.035], size: [0.024 + b * 0.5, 0.06, 0.042 + b * 0.5], rot: [0, 0, 6], mirror: true, blend: 0.025, group: 'hands' }, // hand
      { shape: 'cone', from: [0.094, 0.88, 0.0], to: [0.102, 0.49, 0.005], r: 0.08 + b, r2: 0.052 + b, mirror: true, blend: 0.05, group: 'legs' }, // thigh
      { shape: 'ellipsoid', at: [0.1, 0.48, 0.03], size: [0.045 + b, 0.045, 0.04], mirror: true, blend: 0.04, group: 'legs' }, // knee
      { shape: 'cone', from: [0.102, 0.47, 0.0], to: [0.1, 0.085, -0.005], r: 0.05 + b, r2: 0.03 + b * 0.8, mirror: true, blend: 0.04, group: 'legs' }, // shin
      { shape: 'ellipsoid', at: [0.1, 0.33, -0.035], size: [0.045, 0.085, 0.04], mirror: true, blend: 0.05, group: 'legs' }, // calf
      { shape: 'box', at: [0.1, 0.035, 0.045], size: [0.04 + b * 0.6, 0.032 + b * 0.4, 0.11 + b * 0.4], round: 0.028, mirror: true, blend: 0.04, group: 'feet' }, // foot
    ]);
  }
  const withColor = (color, parts) => (color ? parts.map((p) => Object.assign({ color }, p)) : parts);
  const BUILTINS = {
    human: () => ({
      title: 'Human body',
      palette: 'cyan',
      finish: 'skin',
      parts: [
        ...humanParts(0, '#c8977a'),
        { shape: 'sphere', at: [0.03, 1.29, 0.03], r: 0.028, glow: true, xray: true, group: 'heart', pulse: true },
      ],
      labels: [
        { text: 'CEREBRUM', at: [0, 1.7, 0.03] },
        { text: 'HEART · 72 BPM', at: [0.03, 1.29, 0.03] },
        { text: 'LUNGS · 98% O₂', at: [-0.09, 1.3, 0.02] },
        { text: 'KNEE JOINT', at: [0.1, 0.48, 0.05] },
      ],
      animate: { spin: true, scan: true },
    }),
    armor: () => ({
      title: 'Iron-style armour',
      palette: 'gold',
      finish: 'metal',
      panel: true,
      parts: [
        ...humanParts(0.018, '#8c1119').map((p) => Object.assign(p, { plate: 0 })), // the undersuit: one plate, so seams only outline armour
        // helmet: crown, faceplate (angular cheeks), jaw guard, ear discs
        { shape: 'box', at: [0, 1.668, -0.004], size: [0.098, 0.102, 0.112], round: 0.075, blend: 0.012, group: 'helmet', color: '#9a1520' },
        { shape: 'box', at: [0, 1.618, 0.062], size: [0.072, 0.058, 0.06], round: 0.035, rot: [-6, 0, 0], blend: 0.006, group: 'faceplate', color: '#d9a93e' },
        { shape: 'box', at: [0.04, 1.565, 0.06], size: [0.03, 0.036, 0.05], round: 0.018, rot: [0, 0, 22], mirror: true, blend: 0.006, group: 'faceplate', color: '#d9a93e', plate: 900 },
        { shape: 'box', at: [0, 1.548, 0.058], size: [0.032, 0.022, 0.048], round: 0.014, blend: 0.006, group: 'faceplate', color: '#d9a93e', plate: 900 },
        { shape: 'cylinder', at: [0.1, 1.64, -0.005], r: 0.03, h: 0.02, rot: [0, 0, 90], mirror: true, blend: 0.006, group: 'helmet', color: '#9a1520' },
        // chest plate with pectoral plates, collar, shoulder pauldrons (two layers)
        { shape: 'box', at: [0, 1.28, 0.045], size: [0.175, 0.13, 0.08], round: 0.07, blend: 0.012, group: 'chest', color: '#9a1520' },
        { shape: 'box', at: [0.085, 1.33, 0.075], size: [0.075, 0.05, 0.05], round: 0.04, rot: [0, 0, -8], mirror: true, blend: 0.008, group: 'chest', color: '#9a1520' },
        { shape: 'capsule', from: [-0.07, 1.445, 0.0], to: [0.07, 1.445, 0.0], r: 0.045, blend: 0.01, group: 'collar', color: '#d9a93e' },
        { shape: 'box', at: [0.205, 1.395, -0.005], size: [0.085, 0.055, 0.08], round: 0.05, rot: [0, 0, -18], mirror: true, blend: 0.008, group: 'shoulders', color: '#9a1520' },
        { shape: 'box', at: [0.225, 1.33, -0.005], size: [0.07, 0.04, 0.075], round: 0.04, rot: [0, 0, -30], mirror: true, blend: 0.008, group: 'shoulders', color: '#9a1520' },
        // abdomen segments, belt, hip plates
        { shape: 'box', at: [0, 1.125, 0.045], size: [0.118, 0.032, 0.07], round: 0.028, blend: 0.006, group: 'abdomen', color: '#d9a93e' },
        { shape: 'box', at: [0, 1.06, 0.042], size: [0.112, 0.03, 0.07], round: 0.026, blend: 0.006, group: 'abdomen', color: '#d9a93e' },
        { shape: 'box', at: [0, 0.995, 0.04], size: [0.115, 0.03, 0.07], round: 0.026, blend: 0.006, group: 'abdomen', color: '#d9a93e' },
        { shape: 'box', at: [0, 0.935, 0.0], size: [0.165, 0.03, 0.11], round: 0.028, blend: 0.008, group: 'belt', color: '#9a1520' },
        { shape: 'box', at: [0.15, 0.88, 0.0], size: [0.04, 0.07, 0.09], round: 0.035, rot: [0, 0, 8], mirror: true, blend: 0.008, group: 'hips', color: '#9a1520' },
        // arms: upper-arm sleeve, gauntlet with a cuff ridge
        { shape: 'cone', from: [0.232, 1.29, -0.012], to: [0.258, 1.12, -0.02], r: 0.056, r2: 0.05, mirror: true, blend: 0.008, group: 'arms', color: '#d9a93e' },
        { shape: 'cone', from: [0.264, 1.03, -0.01], to: [0.287, 0.86, 0.03], r: 0.056, r2: 0.045, mirror: true, blend: 0.008, group: 'gauntlets', color: '#9a1520' },
        { shape: 'torus', at: [0.288, 0.865, 0.03], R: 0.045, r: 0.01, rot: [0, 0, 5], mirror: true, blend: 0.004, group: 'gauntlets', color: '#d9a93e' },
        // legs: thigh plates, knee caps, shin guards, boots with heel thrusters
        { shape: 'box', at: [0.1, 0.71, 0.035], size: [0.072, 0.13, 0.058], round: 0.05, mirror: true, blend: 0.008, group: 'thighs', color: '#d9a93e' },
        { shape: 'sphere', at: [0.1, 0.48, 0.048], r: 0.048, mirror: true, blend: 0.006, group: 'knees', color: '#9a1520' },
        { shape: 'box', at: [0.1, 0.27, 0.025], size: [0.058, 0.13, 0.052], round: 0.042, mirror: true, blend: 0.008, group: 'shins', color: '#9a1520' },
        { shape: 'box', at: [0.1, 0.05, 0.04], size: [0.06, 0.05, 0.135], round: 0.035, mirror: true, blend: 0.008, group: 'boots', color: '#9a1520' },
        { shape: 'cylinder', at: [0.1, 0.03, -0.085], r: 0.03, h: 0.04, rot: [90, 0, 0], mirror: true, blend: 0.004, group: 'boots', color: '#d9a93e' },
        // lights: arc reactor, eyes, palm repulsors
        { shape: 'torus', at: [0, 1.3, 0.128], R: 0.034, r: 0.009, rot: [90, 0, 0], glow: true, group: 'reactor', pulse: true },
        { shape: 'sphere', at: [0, 1.3, 0.122], r: 0.024, glow: true, group: 'reactor', pulse: true },
        { shape: 'box', at: [0.033, 1.632, 0.128], size: [0.024, 0.0065, 0.004], rot: [0, 0, -9], mirror: true, glow: true, group: 'eyes' },
        { shape: 'sphere', at: [0.305, 0.775, 0.07], r: 0.016, mirror: true, glow: true, group: 'repulsors' },
      ],
      labels: [
        { text: 'ARC REACTOR · 3 GJ/s', at: [0, 1.3, 0.13] },
        { text: 'HUD OPTICS', at: [0.034, 1.635, 0.11] },
        { text: 'REPULSOR', at: [0.3, 0.77, 0.07] },
        { text: 'FLIGHT STABILISER', at: [0.1, 0.05, 0.1] },
      ],
      animate: { spin: true, scan: true },
    }),
    batsignal: () => ({
      title: 'Bat signal',
      palette: 'amber',
      detail: 0.0095,
      parts: [
        // rooftop plinth, turntable and yoke (lamp axis: 40° up, towards +z)
        { shape: 'box', at: [0, 0.05, 0], size: [0.4, 0.05, 0.4], round: 0.02, blend: 0.01, group: 'base', color: '#4a4f57' },
        { shape: 'cylinder', at: [0, 0.135, 0], r: 0.2, h: 0.07, blend: 0.02, group: 'base', color: '#5b616b' },
        { shape: 'box', at: [0.275, 0.4, 0], size: [0.022, 0.23, 0.065], round: 0.015, mirror: true, blend: 0.025, group: 'yoke', color: '#5b616b' },
        { shape: 'capsule', from: [-0.3, 0.6, 0], to: [0.3, 0.6, 0], r: 0.032, blend: 0.01, group: 'yoke', color: '#7a818c' },
        // lamp drum, front bezel (lens recess cut in), rear housing, cooling fins, clamp ring
        { shape: 'cylinder', at: [0, 0.6, 0], r: 0.22, h: 0.5, rot: [40, 0, 0], blend: 0.012, group: 'lamp', color: '#3a3f47' },
        { shape: 'torus', at: [0, 0.7915, 0.1607], R: 0.222, r: 0.03, rot: [40, 0, 0], blend: 0.01, group: 'lamp', color: '#8b929c' },
        { shape: 'cylinder', at: [0, 0.7915, 0.1607], r: 0.195, h: 0.05, rot: [40, 0, 0], cut: true, blend: 0.008, group: 'lamp' },
        { shape: 'cone', from: [0, 0.4315, -0.1415], to: [0, 0.3243, -0.2315], r: 0.2, r2: 0.1, blend: 0.03, group: 'lamp', color: '#3a3f47' },
        { shape: 'torus', at: [0, 0.661, 0.051], R: 0.226, r: 0.011, rot: [40, 0, 0], blend: 0.005, group: 'fins', color: '#7a818c' },
        { shape: 'torus', at: [0, 0.539, -0.051], R: 0.226, r: 0.011, rot: [40, 0, 0], blend: 0.005, group: 'fins', color: '#7a818c' },
        { shape: 'torus', at: [0, 0.4775, -0.1029], R: 0.226, r: 0.011, rot: [40, 0, 0], blend: 0.005, group: 'fins', color: '#7a818c' },
        { shape: 'torus', at: [0, 0.6, 0], R: 0.232, r: 0.022, rot: [40, 0, 0], blend: 0.006, group: 'yoke', color: '#8b929c' },
        // light: lens, beam, the emblem projected into the sky
        { shape: 'cylinder', at: [0, 0.78, 0.151], r: 0.195, h: 0.01, rot: [40, 0, 0], glow: true, group: 'lens' },
        { shape: 'beam', from: [0, 0.799, 0.167], to: [0, 2.209, 1.35], r: 0.19, r2: 0.6, group: 'beam' },
        { shape: 'emblem', name: 'bat', at: [0, 2.22, 1.36], scale: 1.1, group: 'emblem' },
      ],
      labels: [
        { text: 'XENON ARC LAMP', at: [0, 0.79, 0.17] },
        { text: 'SIGNAL · CLOUD BASE 1.2 KM', at: [0.45, 2.22, 1.36] },
        { text: 'TURNTABLE', at: [0.2, 0.14, 0] },
      ],
      animate: { spin: false, scan: true, sway: true },
      camera: [3.7, 0.95, 3.7],
      target: [0, 1.2, 0.65],
    }),
    sportscar: () => ({ title: 'Sports coupé (M4-class)', palette: 'cyan', finish: 'paint', parts: [JSON.parse(JSON.stringify(M4_BODY))],
      reference: { source: 'BMW M4 (G82) published dimensions and photos', dimensions: { length: 4.794, width: 1.887, height: 1.393 } }, labels: [
      { text: 'S58 TWIN-TURBO I6 · 503 HP', at: [0, 0.9, 1.6] },
      { text: 'CARBON ROOF', at: [0, 1.39, -0.25] },
      { text: '19" FORGED WHEEL · 275/35', at: [0.94, 0.34, 1.54] },
      { text: 'QUAD EXHAUST', at: [0.46, 0.3, -2.42] },
    ], animate: { spin: true, scan: true }, camera: [4.3, 1.55, 4.9], target: [0, 0.6, 0.05] }),
    book: () => ({
      title: 'Open Book',
      palette: 'cyan',
      detail: 0.018,
      panel: true,
      parts: [
        // holographic plinth ring & central spine
        { shape: 'torus', at: [0, 0.04, 0], R: 0.62, r: 0.01, rot: [90, 0, 0], glow: true, group: 'base', pulse: true },
        { shape: 'cylinder', at: [0, 0.38, 0], r: 0.055, h: 0.86, rot: [90, 0, 0], blend: 0.012, group: 'spine', color: '#2b354a' },
        { shape: 'capsule', from: [0, 0.34, -0.42], to: [0, 0.34, 0.42], r: 0.014, glow: true, group: 'spine', pulse: true },
        // angled hardcover boards (mirrored left & right)
        { shape: 'box', at: [0.35, 0.44, 0], size: [0.34, 0.018, 0.46], round: 0.008, rot: [0, 0, 16], mirror: true, blend: 0.01, group: 'cover', color: '#1e293b' },
        // layered open page blocks (mirrored) + soft arched folio crown
        { shape: 'box', at: [0.33, 0.495, 0], size: [0.31, 0.036, 0.42], round: 0.012, rot: [0, 0, 14], mirror: true, blend: 0.018, group: 'pages', color: '#cbd5e1' },
        { shape: 'ellipsoid', at: [0.22, 0.525, 0], size: [0.2, 0.042, 0.4], rot: [0, 0, 10], mirror: true, blend: 0.025, group: 'pages', color: '#e2e8f0' },
        // mid-turn floating page leaf rising from the center spine
        { shape: 'box', at: [0.09, 0.72, 0], size: [0.012, 0.24, 0.39], round: 0.005, rot: [0, 0, -24], blend: 0.008, group: 'active-page', color: '#f1f5f9' },
        // glowing bookmark ribbon & knowledge beam
        { shape: 'box', at: [0.02, 0.36, 0.48], size: [0.024, 0.008, 0.1], round: 0.003, rot: [22, 0, 0], glow: true, group: 'bookmark' },
        { shape: 'beam', from: [0, 0.48, 0], to: [0, 1.38, 0], r: 0.08, r2: 0.48, group: 'beam' },
      ],
      labels: [
        { text: 'OPEN CODEX · SPINE', at: [0, 0.38, 0.44] },
        { text: 'LEFT FOLIO · AGENTS.MD', at: [-0.42, 0.56, 0.15] },
        { text: 'ACTIVE PAGE · LIVE TURN', at: [0.18, 0.88, 0] },
        { text: 'RIGHT FOLIO · OPINION.MD', at: [0.44, 0.56, -0.1] },
      ],
      animate: { spin: true, scan: true },
      camera: [1.65, 1.25, 1.85],
      target: [0, 0.52, 0],
    }),
  };

  // a generic bat silhouette (right half, mirrored), unit-sized
  const BAT_HALF = [[0, -0.2], [0.035, -0.1], [0.07, -0.075], [0.1, -0.11], [0.15, -0.06], [0.2, -0.04], [0.24, -0.1], [0.29, -0.05],
    [0.34, -0.03], [0.38, -0.08], [0.43, -0.02], [0.5, 0.04], [0.47, 0.11], [0.4, 0.15], [0.3, 0.17], [0.2, 0.15], [0.12, 0.1],
    [0.075, 0.09], [0.06, 0.2], [0.04, 0.12], [0, 0.115]];
  function batPoints() { const right = BAT_HALF; const left = right.slice(1, -1).reverse().map(([x, y]) => [-x, y]); return [...right, ...left]; }

  // ── bodies: vehicles lofted from real reference measurements ──────────────────────────────────────────
  // A { shape: 'body' } part is DATA, not code: length, wheel positions and side / plan profiles taken from a
  // reference (spec sheet + photos). Metres; nose at +z, x outward, y up; u runs 0 (nose) to 1 (tail).
  /** A smooth curve through [u, value] points (monotone cubic: no wobble, no flat spots at the points). */
  function smoothCurve(pts) {
    pts = (pts || []).filter((p) => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).sort((a, b) => a[0] - b[0]);
    if (pts.length === 0) return () => 0;
    if (pts.length === 1) return () => pts[0][1];
    const n = pts.length, d = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / ((pts[i + 1][0] - pts[i][0]) || 1e-6));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
      if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    return (u) => {
      if (u <= pts[0][0]) return pts[0][1];
      if (u >= pts[n - 1][0]) return pts[n - 1][1];
      let i = 0; while (u > pts[i + 1][0]) i++;
      const h = pts[i + 1][0] - pts[i][0], t = (u - pts[i][0]) / h, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1];
    };
  }
  /**
   * The BMW M4 (G82) as reference data: the worked example in the hologram skill. Sources: published dimensions
   * (4794 x 1887 x 1393 mm, wheelbase 2857, overhangs 860 / 1077, track 1617, tyres 275/35 R19) and photos.
   */
  const M4_BODY = {
    shape: 'body', length: 4.794, color: '#1d4fa8',
    wheels: { at: [0.86, 3.717], radius: 0.338, arch: 0.395, track: 1.617, width: 0.28, spokes: 5 },
    profile: {
      top: [[0, 0.7], [0.02, 0.765], [0.1, 0.845], [0.25, 0.9], [0.335, 0.935], [0.385, 1.08], [0.445, 1.28], [0.5, 1.37], [0.56, 1.393],
        [0.63, 1.372], [0.7, 1.275], [0.78, 1.125], [0.85, 1.035], [0.93, 1.02], [0.968, 1.045], [0.982, 1.03], [1, 0.95]],
      glass: [[0, 0], [0.335, 0], [0.39, 1], [0.8, 1], [0.858, 0]],
      shoulder: [[0, 0.655], [0.03, 0.735], [0.15, 0.8], [0.33, 0.855], [0.6, 0.875], [0.78, 0.9], [0.9, 0.92], [0.97, 0.93], [1, 0.865]],
      sillKick: [[0, 0], [0.62, 0], [0.8, 0.05]],
      widest: [[0, 0.5], [0.18, 0.6], [0.45, 0.53], [0.78, 0.62], [1, 0.55]],
      bottom: [[0, 0.22], [0.04, 0.17], [0.12, 0.14], [0.9, 0.15], [0.96, 0.25], [1, 0.32]],
      halfWidth: [[0, 0.83], [0.012, 0.86], [0.045, 0.895], [0.1, 0.91], [0.18, 0.925], [0.3, 0.905], [0.45, 0.892], [0.6, 0.905], [0.72, 0.94],
        [0.78, 0.9435], [0.88, 0.925], [0.96, 0.885], [1, 0.81]],
    },
    nose: { round: 0.26, rake: 0.07 }, tail: { round: 0.17, rake: 0.04 },
    doors: [0.385, 0.625], pillarB: 0.565, roof: 'carbon', grille: 'kidney', exhausts: [0.4, 0.52],
    features: { vent: true, swage: true, skirt: true, bonnetDome: true, mirrors: true, calipers: true },
  };
  const SEG = 6; // samples per section segment, so feature lines sit on fixed indices (control point k = index k*SEG)
  const lerp = (a, b, t) => a + (b - a) * t;
  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }
  /** A body part's data -> the compiled body (curves as functions, wheels in u). Missing fields get sedan-like defaults. */
  function makeBody(p) {
    const b = Object.assign({}, p), pr = Object.assign({}, b.profile || {}), L = Number(b.length) || 4.5, W = Object.assign({ at: [L * 0.18, L * 0.77], radius: 0.33, arch: 0.39, track: 1.58, width: 0.24, spokes: 5 }, b.wheels || {});
    const curve = (k, dflt) => smoothCurve(pr[k] && pr[k].length ? pr[k] : dflt);
    const glassPts = pr.glass && pr.glass.length ? pr.glass : [[0, 0], [0.34, 0], [0.4, 1], [0.78, 1], [0.84, 0]];
    let gs = 0.35, ge = 0.8;
    { const gc = smoothCurve(glassPts); let first = -1, last = -1; for (let i = 0; i <= 400; i++) { const u = i / 400; if (gc(u) > 0.5) { if (first < 0) first = u; last = u; } } if (first >= 0) { gs = first; ge = last; } }
    return {
      src: b, length: L, color: b.color || '#1d4fa8',
      wheels: (W.at || []).map((m) => m / L), wheelR: W.radius, archR: W.arch, track: W.track / 2, tyreW: W.width, spokes: W.spokes,
      top: curve('top', [[0, 0.7], [0.3, 0.9], [0.5, 1.4], [0.75, 1.3], [0.9, 1.0], [1, 0.95]]),
      glass: smoothCurve(glassPts), glassStart: gs, glassEnd: ge,
      shoulder: curve('shoulder', [[0, 0.65], [0.3, 0.85], [1, 0.9]]),
      sillKick: curve('sillKick', [[0, 0]]),
      widest: curve('widest', [[0, 0.5], [1, 0.55]]),
      bottom: curve('bottom', [[0, 0.22], [0.1, 0.15], [0.9, 0.15], [1, 0.3]]),
      width: curve('halfWidth', [[0, 0.8], [0.1, 0.9], [0.9, 0.9], [1, 0.8]]),
      nose: Object.assign({ round: 0.24, rake: 0.06 }, b.nose || {}), tail: Object.assign({ round: 0.16, rake: 0.04 }, b.tail || {}),
      doors: b.doors || [gs + 0.04, gs + 0.27], pillarB: b.pillarB ?? (gs + ge) / 2, roof: b.roof || 'paint', grille: b.grille || 'wide',
      exhausts: b.exhausts || [0.45], features: Object.assign({ vent: false, swage: true, skirt: true, bonnetDome: false, mirrors: true, calipers: true }, b.features || {}),
    };
  }
  let M4 = null;
  const m4 = () => M4 || (M4 = makeBody(M4_BODY));
  function archHeight(B, u) { // y of the wheel-arch lip at u (0 when not over a wheel)
    let y = 0;
    B.wheels.forEach((wu) => { const d = Math.abs((wu - u) * B.length); if (d < B.archR) y = Math.max(y, B.wheelR + Math.sqrt(B.archR ** 2 - d * d)); });
    return y;
  }
  /** Control points of the half section at u: [outward, up]. 0 floor centre … 3 widest … 4 shoulder crease … 5 sill … 8 roof centre. */
  function bodyControls(B, u) {
    const g = B.glass(u), yt = B.top(u), ys = B.shoulder(u), yb = B.bottom(u), wm = B.width(u);
    const ws = wm - 0.035 - 0.02 * g, ww = ws - 0.11, wt = ww * 0.74, yw = ys + 0.06 + B.sillKick(u);
    let ym = B.widest(u), y1 = yb, w1 = wm * 0.82, y2 = yb + 0.06, w2 = wm - 0.04;
    const arch = archHeight(B, u);
    if (arch) { w1 = wm - 0.14; w2 = wm - 0.13; y2 = arch - 0.02; ym = Math.max(ym, arch + 0.015); } // the wheel well sits just behind the tyre
    return [
      [0, yb], [w1, y1], [w2, y2], [wm, ym], [ws, ys],
      [lerp(ws - 0.05, ww, g), lerp(ys + 0.025, yw, g)],
      [lerp(ws * 0.62, wt + (ww - wt) * 0.3, g), lerp(yt - 0.014, lerp(yw, yt, 0.72), g)],
      [lerp(ws * 0.3, wt * 0.62, g), lerp(yt - 0.004, yt - 0.012, g)],
      [0, yt],
    ];
  }
  /** How far the nose and tail curve back at (u, x, y): rounded corners in plan view, a raked grille / tail. */
  function recede(B, u, x, y) {
    const sx = Math.min(1, Math.abs(x) / 0.95);
    if (u < 0.17) { const f = (1 - u / 0.17) ** 2; return f * (B.nose.round * sx ** 2.4 + B.nose.rake * Math.max(0, (y - 0.3) / 0.45) ** 2); }
    if (u > 0.9) { const f = ((u - 0.9) / 0.1) ** 2; return -f * (B.tail.round * sx ** 2.6 + B.tail.rake * Math.max(0, (0.5 - y) / 0.3) ** 2); }
    return 0;
  }
  function bodySection(B, u) {
    const ctrl = bodyControls(B, u), z = (0.5 - u) * B.length, out = [];
    const push = (x, y) => out.push([x, y, z - recede(B, u, x, y)]);
    for (let i = 0; i < ctrl.length - 1; i++) {
      const a = ctrl[Math.max(0, i - 1)], b = ctrl[i], c = ctrl[i + 1], d = ctrl[Math.min(ctrl.length - 1, i + 2)];
      for (let k = 0; k < SEG; k++) { const t = k / SEG; push(Math.max(0, catmull(a[0], b[0], c[0], d[0], t)), catmull(a[1], b[1], c[1], d[1], t)); }
    }
    push(0, ctrl[ctrl.length - 1][1]);
    return out;
  }
  const coupeSection = (u) => bodySection(m4(), u); // the M4 reference, kept for tests
  function bodyGeometry(T, B) {
    const NU = 220, secs = [];
    for (let i = 0; i <= NU; i++) secs.push(bodySection(B, i / NU));
    const ring = secs[0].length, verts = [], cols = [], idx = [];
    const body = new T.Color(B.color), glass = new T.Color('#0c0f14'), carbon = new T.Color('#16181c');
    const roofFrom = B.glassStart + (B.glassEnd - B.glassStart) * 0.12, roofTo = B.glassEnd - (B.glassEnd - B.glassStart) * 0.18;
    const colorOf = (i, j) => { const u = i / NU, g = B.glass(u); if (g > 0.5 && j > 5 * SEG + 1) return j > 7 * SEG && u > roofFrom && u < roofTo ? (B.roof === 'carbon' ? carbon : B.roof === 'glass' ? glass : body) : glass; return body; };
    for (const side of [1, -1]) secs.forEach((sec, i) => sec.forEach(([x, y, z], j) => { verts.push(x * side, y, z); const c = colorOf(i, j); cols.push(c.r, c.g, c.b); }));
    const off = (NU + 1) * ring;
    for (let i = 0; i < NU; i++) for (let j = 0; j < ring - 1; j++) {
      const a = i * ring + j, b = a + ring, c = b + 1, d = a + 1;
      idx.push(a, b, c, a, c, d, off + a, off + c, off + b, off + a, off + d, off + c); // outward-facing on both sides
    }
    [[0, 1], [NU, -1]].forEach(([i, dir]) => { // nose and tail faces
      const sec = secs[i], cy = sec.reduce((s, p) => s + p[1], 0) / sec.length, c0 = verts.length / 3;
      verts.push(0, cy, sec[0][2]); cols.push(body.r, body.g, body.b);
      for (let j = 0; j < ring - 1; j++) {
        const a = i * ring + j, b = a + 1;
        if (dir > 0) idx.push(c0, a, b, c0, off + b, off + a); else idx.push(c0, b, a, c0, off + a, off + b);
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // glass and carbon read darker than paint in the hologram too (aDim: 0 = full brightness)
    const shade = new Float32Array(verts.length / 3);
    for (const side of [0, 1]) secs.forEach((sec, i) => sec.forEach((_, j) => { const c = colorOf(i, j); shade[side * off + i * ring + j] = c === glass ? 0.62 : c === carbon ? 0.4 : 0; }));
    g.setAttribute('aDim', new T.BufferAttribute(shade, 1));
    // a point on the surface, lifted a little along its normal so feature lines sit on top: u along, j around
    // (control point k is j = k*SEG), side +1 / -1
    const N = g.attributes.normal;
    const at = (u, j, side, lift) => {
      const i = Math.round(Math.max(0, Math.min(1, u)) * NU), jj = Math.max(0, Math.min(ring - 1, Math.round(j))), v = (side < 0 ? off : 0) + i * ring + jj, d = lift ?? 0.007;
      return [verts[v * 3] + N.getX(v) * d, verts[v * 3 + 1] + N.getY(v) * d, verts[v * 3 + 2] + N.getZ(v) * d];
    };
    return { geometry: g, at };
  }
  function paint(T, geo, hex) { // a flat vertex colour, used by the true-colour material
    const c = new T.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new T.BufferAttribute(a, 3));
    return geo;
  }
  /** Build a { shape: 'body' } part: the lofted shell, its feature lines and lights, wheels and mirrors. */
  function buildBody(T, mats, group, part) {
    const B = makeBody(part), c = bodyGeometry(T, B), half = B.length / 2, V = (p) => new T.Vector3(...p), K = SEG, F = B.features;
    const gs = B.glassStart, ge = B.glassEnd, gl = ge - gs;
    const body = new T.Mesh(c.geometry, mats.surface);
    body.userData.group = 'body';
    group.add(body);
    const out = (p, d) => [p[0] + Math.sign(p[0] || 1) * d, p[1], p[2]];
    const line = (pts, d) => group.add(new T.Line(new T.BufferGeometry().setFromPoints(pts.map((p) => V(d ? out(p, d) : p))), mats.line));
    const tube = (pts, r, mat, closed) => { const m = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(V), !!closed), Math.max(12, pts.length * 6), r, 6, !!closed), mat || mats.glow); group.add(m); return m; };
    const span = (u0, u1, j, side, n) => { const o = [], N = n || 48; for (let k = 0; k <= N; k++) o.push(c.at(u0 + (u1 - u0) * (k / N), typeof j === 'function' ? j(u0 + (u1 - u0) * (k / N)) : j, side)); return o; };
    const zOf = (u) => (0.5 - u) * B.length;
    const fz = (x, y) => half - recede(B, 0, x, y) + 0.012, rzf = (x, y) => -half - recede(B, 1, x, y) - 0.012;
    const front = B.wheels.length ? B.wheels[0] : 0.18;
    for (const side of [1, -1]) {
      line(span(0.015, 0.99, 4 * K, side, 90), 0.002);                                                   // shoulder crease, nose to tail
      if (F.swage) line(span(0.06, 0.7, (u) => 2.4 * K + u * 0.9 * K, side, 60), 0.002);                // lower swage rising rearward
      if (F.skirt) line(span(front + 0.06, B.wheels[1] ? B.wheels[1] - 0.075 : 0.7, 1.5 * K, side, 40), 0.002); // side skirt
      if (gl > 0.05) {
        // window graphic: sill, C-pillar (with a kink), roof rail, A-pillar
        const dlo = [...span(gs, ge - 0.01, 5 * K, side, 40), c.at(ge, 5.6 * K, side), c.at(ge - 0.025, 6.4 * K, side), c.at(ge - 0.07, 7 * K, side),
          ...span(ge - 0.1, gs + 0.05, 7 * K, side, 30), c.at(gs + 0.005, 6 * K, side), c.at(gs, 5 * K, side)];
        line(dlo, 0.003);
        line([c.at(B.pillarB, 5 * K, side), c.at(B.pillarB - 0.005, 7 * K, side)], 0.003);                 // B-pillar
      }
      B.doors.forEach((du, k) => line([c.at(du, 1.6 * K, side), c.at(du + (k ? 0.003 : 0), 4 * K, side), c.at(du + (k ? -0.005 : 0.01), 5 * K, side)], 0.002)); // door shut lines
      if (B.doors.length > 1) { const hu = B.doors[1] - 0.04; line([c.at(hu, 4 * K - 3, side), c.at(hu - 0.05, 4 * K - 3, side)], 0.006); } // door handle
      if (F.bonnetDome) line(span(0.008, gs, 7.6 * K, side, 40).map((p) => [side * 0.27, p[1] + 0.008, p[2]]));  // bonnet power dome
      line(span(0.008, gs, 6.6 * K, side, 40), 0.002);                                                    // bonnet shut line
      line(span(ge + 0.06, 0.985, 6.3 * K, side, 20), 0.002);                                            // boot lid shut line
      if (F.vent) tube([out(c.at(front + 0.09, 3 * K - 2, side), 0.004), out(c.at(front + 0.105, 3.6 * K, side), 0.004), out(c.at(front + 0.15, 3.6 * K, side), 0.004)], 0.006); // wing vent
      B.wheels.forEach((wu) => { // wheel-arch lips
        const pts = [], zc = zOf(wu);
        for (let k = 0; k <= 30; k++) { const a = Math.PI * (k / 30), zz = zc + Math.cos(a) * B.archR, uu = 0.5 - zz / B.length; pts.push([side * (B.width(uu) + 0.004), B.wheelR + Math.sin(a) * B.archR, zz]); }
        line(pts);
      });
      // headlight: slim and angled, wrapping the corner, with an L-shaped running light inside
      const h0 = c.at(0.0, 3.5 * K, side), h1 = c.at(0.0, 4.2 * K, side), h2 = c.at(0.04, 4.15 * K, side), h3 = c.at(0.045, 3.75 * K, side);
      const hx = (p, x) => [side * x, p[1], fz(x, p[1])];
      line([hx(h0, 0.36), hx(h1, 0.4), out(h2, 0.004), out(h3, 0.004), hx(h0, 0.36)]);
      tube([hx(h0, 0.44), hx(h1, 0.47), hx([0, h1[1] - 0.005], 0.62), out(c.at(0.03, 4.05 * K, side), 0.005)], 0.008);
      // tail light: an L from the corner in along the boot shut line
      const t0 = c.at(0.93, 4 * K + 1, side), t1 = c.at(0.985, 4 * K + 1, side);
      tube([out(t0, 0.004), out(t1, 0.006), [side * 0.62, t1[1] + 0.02, rzf(0.62, t1[1])], [side * 0.36, t1[1] + 0.05, rzf(0.36, t1[1])]], 0.014, mats.red);
      line([out(c.at(0.92, 3.6 * K, side), 0.004), out(c.at(0.99, 3.6 * K, side), 0.004), [side * 0.36, t1[1] - 0.03, rzf(0.36, t1[1])]]);
    }
    // front face: grille (kidney = tall twin openings, wide = one low opening; never a badge), corner intakes, splitter
    const noseTop = B.top(0) - 0.035, noseBot = B.bottom(0) + 0.02;
    const roundRect = (cx, bot, top, hw, taper) => { const pts = []; for (let k = 0; k <= 40; k++) { const a = (k / 40) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a), yy = (y + 1) / 2; pts.push([cx + Math.sign(x) * Math.pow(Math.abs(x), 0.35) * hw * (1 - taper + taper * yy), bot + (top - bot) * (0.5 + 0.5 * Math.sign(y) * Math.pow(Math.abs(y), 0.35))]); } return pts; };
    const grilles = B.grille === 'kidney' ? [[-0.165, 0.135], [0.165, 0.135]].map(([cx, hw]) => [cx, noseBot + 0.02, noseTop, hw]) : B.grille === 'wide' ? [[0, noseBot + 0.04, noseBot + (noseTop - noseBot) * 0.55, 0.45]] : [];
    grilles.forEach(([cx, bot, top, hw]) => {
      tube(roundRect(cx, bot, top, hw, 0.1).map(([x, y]) => [x, y, fz(x, y)]), 0.0045, mats.glow, true);
      for (let k = 1; k < 10; k++) { const y = bot + ((top - bot) * k) / 10; line([[cx - hw * 0.9, y, fz(cx - hw * 0.9, y)], [cx + hw * 0.9, y, fz(cx + hw * 0.9, y)]]); }
      line([[cx, bot, fz(cx, bot)], [cx, top, fz(cx, top)]]);
    });
    [-1, 1].forEach((sd) => line([[sd * 0.38, 0.4], [sd * 0.64, 0.33], [sd * 0.66, 0.22], [sd * 0.4, 0.22], [sd * 0.38, 0.4]].map(([x, y]) => [x, y, fz(x, y)]))); // corner intakes
    { const sp = []; for (let k = -20; k <= 20; k++) { const x = (k / 20) * 0.74; sp.push([x, noseBot - 0.01, fz(x, noseBot - 0.01)]); } line(sp); }
    // rear face: number-plate recess, diffuser fins, exhaust tips, corner vents
    line([[-0.26, 0.6], [0.26, 0.6], [0.26, 0.72], [-0.26, 0.72], [-0.26, 0.6]].map(([x, y]) => [x, y, rzf(x, y)]));
    for (let k = -3; k <= 3; k++) line([[k * 0.08, 0.34, rzf(k * 0.08, 0.34)], [k * 0.08, 0.2, rzf(k * 0.08, 0.34) + 0.12]]);
    [-1, 1].forEach((sd) => {
      B.exhausts.forEach((ex) => { const t = new T.Mesh(new T.TorusGeometry(0.047, 0.006, 8, 32), mats.glow); t.position.set(sd * ex, 0.3, rzf(ex, 0.3) - 0.01); group.add(t); });
      line([[sd * 0.74, 0.32, rzf(0.74, 0.32)], [sd * 0.74, 0.55, rzf(0.74, 0.55)]]);
    });
    // wheels: lathed tyre, Y-spoke rim, disc and calliper
    const tyreProfile = [], ro = B.wheelR, ri = ro * 0.716, tw = B.tyreW / 2;
    for (let k = 0; k <= 16; k++) { const a = -Math.PI / 2 + (k / 16) * Math.PI; tyreProfile.push(new T.Vector2(ri + (ro - ri) * (0.55 + 0.45 * Math.cos(a)), tw * Math.sin(a))); }
    B.wheels.forEach((wu) => [1, -1].forEach((side) => {
      const w = new T.Group(); w.position.set(side * B.track, B.wheelR, zOf(wu));
      const tyre = new T.Mesh(paint(T, new T.LatheGeometry(tyreProfile, 64), '#1b1c1f'), mats.surface); tyre.rotation.z = Math.PI / 2; w.add(tyre);
      const lip = new T.Mesh(new T.TorusGeometry(ri, 0.008, 8, 64), mats.glow); lip.rotation.y = Math.PI / 2; lip.position.x = side * (tw - 0.02); w.add(lip);
      for (let k = 0; k < (B.spokes || 5); k++) {
        const a = (k / (B.spokes || 5)) * Math.PI * 2;
        [-0.16, 0.16].forEach((da) => {
          const sp = new T.Mesh(paint(T, new T.BoxGeometry(0.018, ri * 0.82, 0.026), '#8a9099'), mats.surface), rr = ri * 0.47, aa = a + da * 0.5;
          sp.position.set(side * (tw - 0.035), Math.cos(aa) * rr, Math.sin(aa) * rr); sp.rotation.x = -aa - da; w.add(sp);
        });
      }
      const hub = new T.Mesh(paint(T, new T.CylinderGeometry(0.05, 0.05, 0.03, 24), '#8a9099'), mats.surface); hub.rotation.z = Math.PI / 2; hub.position.x = side * (tw - 0.03); w.add(hub);
      const disc = new T.Mesh(paint(T, new T.CylinderGeometry(ri * 0.78, ri * 0.78, 0.03, 48), '#55595f'), mats.surface); disc.rotation.z = Math.PI / 2; disc.position.x = side * 0.03; w.add(disc);
      if (F.calipers) { const cal = new T.Mesh(new T.BoxGeometry(0.045, 0.16, 0.09), mats.red); cal.position.set(side * 0.05, 0.12, wu < 0.5 ? -0.1 : 0.1); w.add(cal); }
      w.userData.wheel = true;
      group.add(w);
    }));
    if (F.mirrors) [1, -1].forEach((sd) => { // door mirrors on stalks
      const p = c.at(gs + 0.02, 5 * K, sd);
      const mir = new T.Mesh(paint(T, new T.SphereGeometry(0.08, 20, 14), B.color), mats.surface); mir.scale.set(1.25, 0.62, 0.7); mir.position.set(p[0] + sd * 0.13, p[1] + 0.08, p[2] - 0.03); group.add(mir);
      const stalk = new T.Mesh(paint(T, new T.CylinderGeometry(0.012, 0.012, 0.11, 8), '#16181c'), mats.surface); stalk.rotation.z = Math.PI / 2; stalk.position.set(p[0] + sd * 0.05, p[1] + 0.05, p[2] - 0.02); group.add(stalk);
    });
    return body;
  }

  /**
   * Panel seams: where the nearest part changes across the surface, draw a line (marching triangles over the
   * owner field). Armour gets its plate lines from its own parts, with no extra modelling.
   */
  function panelLines(T, mesh, solid) {
    const P = mesh.positions, I = mesh.indices, O = mesh.owner, out = [], fns = new Map();
    const key = (o) => { const p = solid[o]; if (!p) return -1; return p.seam === false ? -1 : (p.plate ?? o + 1); };
    const fn = (o) => { if (!fns.has(o)) fns.set(o, solid[o] ? partSdf(solid[o]) : () => 1e9); return fns.get(o); };
    // the point on edge a-b where parts A and B are equally near (so seams are smooth, not stair-stepped)
    const cross = (a, b) => {
      const A = O[a], B = O[b], ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2];
      const da = fn(A)(ax, ay, az) - fn(B)(ax, ay, az), db = fn(A)(bx, by, bz) - fn(B)(bx, by, bz);
      const t = Math.abs(da - db) > 1e-9 ? Math.max(0, Math.min(1, da / (da - db))) : 0.5;
      return [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t];
    };
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2], ka = key(O[a]), kb = key(O[b]), kc = key(O[c]);
      if (ka === kb && kb === kc) continue;
      if (ka < 0 || kb < 0 || kc < 0) continue;
      let e;
      if (ka === kb) e = [cross(a, c), cross(b, c)];
      else if (kb === kc) e = [cross(b, a), cross(c, a)];
      else if (ka === kc) e = [cross(a, b), cross(c, b)];
      else continue;
      out.push(...e[0], ...e[1]);
    }
    if (!out.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(out, 3));
    return g;
  }

  /** A spec (or a built-in name) with its built-in base merged in and mirrors expanded. */
  function resolve(spec) {
    if (spec && typeof spec === 'object' && spec._resolved) return spec;
    let s;
    if (typeof spec === 'string') s = BUILTINS[spec] ? BUILTINS[spec]() : { parts: [] };
    else if (spec && spec.model && BUILTINS[spec.model]) {
      const base = BUILTINS[spec.model]();
      s = Object.assign({}, base, spec, { parts: [...(base.parts || []), ...(spec.parts || [])], labels: spec.labels || base.labels });
    } else s = Object.assign({ parts: [] }, spec || {});
    s.parts = expandMirror((s.parts || []).slice(0, 400));
    s.labels = (s.labels || []).slice(0, 24);
    s._resolved = true;
    return s;
  }
  /** The surface mesh of a resolved spec (heavy: run it in the worker when you can). */
  const meshOf = (s) => sdfMesh(s.parts, s.detail);

  /**
   * Build a resolved spec into three.js objects. Returns { group, glow, beams, surface, labels, spec }.
   * mats: { surface, line, glow, red, beam } materials supplied by the renderer (hologram or true colour).
   * mesh: the result of meshOf(s) (computed here when it is not given).
   */
  function build(T, s, mats, mesh) {
    const group = new T.Group();
    const glow = [], beams = [];
    let surface = null;
    const parts = s.parts || [];
    parts.filter((p) => p.shape === 'body').forEach((p) => { surface = buildBody(T, mats, group, p); });
    if (mesh === undefined) mesh = meshOf(s);
    if (mesh && mesh.indices.length) {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(mesh.positions, 3));
      g.setAttribute('normal', new T.BufferAttribute(mesh.normals, 3));
      g.setIndex(new T.BufferAttribute(mesh.indices, 1));
      // per-vertex colour from the part each vertex belongs to (true-colour mode; groups for picking)
      const solid = parts.filter((p) => !p.glow && SOLID.has(p.shape));
      const col = new Float32Array(mesh.owner.length * 3), c = new T.Color();
      for (let i = 0; i < mesh.owner.length; i++) { c.set((solid[mesh.owner[i]] || {}).color || s.color || '#9aa4b2'); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      g.setAttribute('color', new T.BufferAttribute(col, 3));
      surface = new T.Mesh(g, mats.surface);
      surface.userData = { owner: mesh.owner, solid };
      group.add(surface);
      if (s.panel) { const seams = panelLines(T, mesh, solid); if (seams) { seams.userData.seams = true; group.add(new T.LineSegments(seams, mats.seam || mats.line)); } }
    }
    parts.filter((p) => (p.glow || !SOLID.has(p.shape)) && p.shape !== 'body').forEach((p) => {
      let m = null;
      const at = p.at || [0, 0, 0];
      if (p.shape === 'sphere') m = new T.Mesh(new T.SphereGeometry(p.r || 0.05, 24, 16), mats.glow);
      else if (p.shape === 'ellipsoid') { m = new T.Mesh(new T.SphereGeometry(1, 24, 16), mats.glow); m.scale.set(...(p.size || [0.05, 0.05, 0.05])); }
      else if (p.shape === 'box') { const z = p.size || [0.05, 0.05, 0.05]; m = new T.Mesh(new T.BoxGeometry(z[0] * 2, z[1] * 2, z[2] * 2), mats.glow); }
      else if (p.shape === 'cylinder') m = new T.Mesh(new T.CylinderGeometry(p.r || 0.1, p.r || 0.1, p.h || 0.05, 40), mats.glow);
      else if (p.shape === 'torus') m = new T.Mesh(new T.TorusGeometry(p.R || 0.2, p.r || 0.02, 12, 64), mats.glow);
      else if (p.shape === 'capsule' || p.shape === 'cone') {
        const f = new T.Vector3(...(p.from || [0, 0, 0])), t = new T.Vector3(...(p.to || [0, 0.2, 0]));
        m = new T.Mesh(new T.CylinderGeometry(p.r2 ?? p.r ?? 0.03, p.r || 0.03, f.distanceTo(t), 24), mats.glow);
        m.position.copy(f).add(t).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), t.clone().sub(f).normalize());
      } else if (p.shape === 'beam') {
        const f = new T.Vector3(...p.from), t = new T.Vector3(...p.to);
        const bm = mats.beam.clone();
        if (bm.uniforms && bm.uniforms.uLen) bm.uniforms.uLen.value = f.distanceTo(t);
        m = new T.Mesh(new T.CylinderGeometry(p.r2 || 0.5, p.r || 0.1, f.distanceTo(t), 48, 1, true), bm);
        m.position.copy(f).add(t).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), t.clone().sub(f).normalize());
        beams.push(m);
      } else if (p.shape === 'emblem' || p.shape === 'shape2d') {
        const sc = p.scale || 1;
        const oval = new T.Shape(); oval.absellipse(0, 0, 0.55, 0.36, 0, Math.PI * 2);
        const pts = p.shape === 'emblem' ? batPoints() : (p.points || []);
        const hole = new T.Path(pts.map(([x, y]) => new T.Vector2(x, y)));
        if (p.shape === 'emblem') { oval.holes.push(hole); const em = mats.glow.clone(); em.color = em.color.clone().multiplyScalar(0.45); m = new T.Mesh(new T.ShapeGeometry(oval, 32), em); }
        else { const sh = new T.Shape(pts.map(([x, y]) => new T.Vector2(x, y))); (p.holes || []).forEach((hp) => sh.holes.push(new T.Path(hp.map(([x, y]) => new T.Vector2(x, y))))); m = p.depth ? new T.Mesh(new T.ExtrudeGeometry(sh, { depth: p.depth, bevelEnabled: false }), mats.glow) : new T.Mesh(new T.ShapeGeometry(sh), mats.glow); }
        m.scale.setScalar(sc);
        if (p.shape === 'emblem') { const ring = new T.Mesh(new T.RingGeometry(0.55, 0.6, 64), mats.glow); ring.scale.set(1, 0.36 / 0.55, 1); m.add(ring); }
      }
      if (!m) return;
      if (p.shape !== 'capsule' && p.shape !== 'cone' && p.shape !== 'beam') m.position.set(...at);
      if (p.rot && p.shape !== 'beam') m.rotation.set(...p.rot.map((d) => d * D2R));
      if (p.xray && m.material) { m.material = m.material.clone(); m.material.depthTest = false; m.renderOrder = 3; }
      m.userData = { group: p.group || '', pulse: !!p.pulse, billboard: p.shape === 'emblem' || !!p.billboard };
      group.add(m);
      if (p.shape !== 'beam') glow.push(m);
    });
    return { group, glow, beams, surface, labels: s.labels || [], spec: s };
  }

  function registerModel(id, specOrFn) {
    if (!id) return;
    BUILTINS[String(id)] = typeof specOrFn === 'function' ? specOrFn : () => JSON.parse(JSON.stringify(specOrFn));
  }

  const API = { build, resolve, meshOf, BUILTINS, registerModel, sdfMesh, partSdf, expandMirror, batPoints, coupeSection, makeBody, bodySection, M4_BODY };
  root.AssimilisHoloModels = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  // As a web worker: mesh specs off the main thread.
  if (typeof window === 'undefined' && typeof importScripts === 'function' && typeof self !== 'undefined') {
    self.onmessage = (e) => {
      const { id, spec } = e.data || {};
      try {
        const m = meshOf(resolve(spec));
        if (!m) { self.postMessage({ id, mesh: null }); return; }
        const { positions, normals, indices, owner } = m;
        self.postMessage({ id, mesh: { positions, normals, indices, owner } }, [positions.buffer, normals.buffer, indices.buffer, owner.buffer]);
      } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
