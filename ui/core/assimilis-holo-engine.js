/* Assimilis V2 Shared Hologram Particle Engine (Core Center + Holo Studio Canvas Object).
 *
 * Powers 1,200–2,400 particle 3D starling murmuration flocking, instant morphing into:
 *   - Expressive reactions: sphere, ?, !, arrows, check, thinking, voice wave, spark, text
 *   - Built-in 3D models: car, gear, craft, helix, globe, cube, pyramid, rocket, drone, atom, heart, torus, robot, sword, house, tree, diamond
 *   - Live data charts: line-chart, bar-chart (driven by any number array)
 *   - Custom AI-generated 3D wireframe / point-cloud specs (compact JSON: ~80-250 tokens)
 *   - Image-to-3D-Hologram: Sobel edge + luminance stratified sampling with 3D depth relief & true/holo colour
 *   - 3D-pinned & screen-pinned holographic annotations: text labels, number badges, leader/dimension lines, and CAD shapes
 *
 * Respects prefers-reduced-motion, flat Graphite mode (no glow / no additive / no bloom), and document.hidden.
 * Pure helpers also export via CommonJS for Node unit tests.
 */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const PARTICLE_COUNT = 1200;
  const PARTICLE_MAX = 25000;

  const THEMES = {
    violet:   { name: 'violet',   bg: [5, 4, 10],    line: [144, 81, 225],  glow: [230, 20, 120],  hot: [255, 243, 251], flat: false },
    cyan:     { name: 'cyan',     bg: [4, 10, 14],   line: [26, 167, 201],  glow: [94, 231, 255],  hot: [239, 252, 255], flat: false },
    amber:    { name: 'amber',    bg: [12, 8, 4],    line: [232, 137, 42],  glow: [255, 179, 71],  hot: [255, 244, 224], flat: false },
    graphite: { name: 'graphite', bg: [20, 21, 24],  line: [141, 145, 153], glow: [122, 167, 238], hot: [246, 246, 247], flat: true }
  };

  const MODELS_3D = [
    'car', 'gear', 'craft', 'helix', 'globe', 'cube', 'pyramid', 'rocket',
    'drone', 'atom', 'heart', 'torus', 'robot', 'sword', 'house', 'tree', 'diamond'
  ];
  const CHART_MODES = ['line-chart', 'bar-chart'];
  const REACTION_KINDS = [
    'sphere', 'question', 'exclaim', 'arrow', 'arrow-track', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down',
    'check', 'thinking', 'wave', 'spark', 'text',
    ...MODELS_3D, ...CHART_MODES, 'custom', 'image', 'mesh'
  ];

  const REACTION_ALIASES = {
    '': 'sphere', orb: 'sphere', idle: 'sphere', reset: 'sphere', clear: 'sphere', ball: 'sphere',
    '?': 'question', ask: 'question', curious: 'question',
    '!': 'exclaim', alert: 'exclaim', warn: 'exclaim', eureka: 'exclaim',
    '->': 'arrow-right', '→': 'arrow-right', next: 'arrow-right', right: 'arrow-right',
    '<-': 'arrow-left', '←': 'arrow-left', back: 'arrow-left', left: 'arrow-left',
    '↑': 'arrow-up', up: 'arrow-up', '↓': 'arrow-down', down: 'arrow-down',
    aim: 'arrow-track', point: 'arrow-track', follow: 'arrow-track', cursor: 'arrow-track',
    '✓': 'check', ok: 'check', done: 'check', success: 'check',
    '...': 'thinking', '•••': 'thinking', think: 'thinking', wait: 'thinking',
    voice: 'wave', listen: 'wave', listening: 'wave', speak: 'wave', speaking: 'wave', audio: 'wave',
    '✦': 'spark', star: 'spark', alive: 'spark',
    // 3D model aliases
    supercar: 'car', coupe: 'car', vehicle: 'car', auto: 'car',
    cog: 'gear', wheel: 'gear', engine: 'gear',
    'line-craft': 'craft', linecraft: 'craft', jet: 'craft', fighter: 'craft', spacecraft: 'craft', ship: 'craft', plane: 'craft',
    dna: 'helix', spiral: 'helix',
    earth: 'globe', planet: 'globe', world: 'globe',
    box: 'cube', tesseract: 'cube', hypercube: 'cube',
    giza: 'pyramid', tetra: 'pyramid',
    spaceship: 'rocket', shuttle: 'rocket', missile: 'rocket',
    quadcopter: 'drone', uav: 'drone', helicopter: 'drone',
    molecule: 'atom', nucleus: 'atom',
    love: 'heart', pulse: 'heart',
    donut: 'torus', ring: 'torus',
    bot: 'robot', droid: 'robot', mech: 'robot', head: 'robot',
    blade: 'sword', katana: 'sword',
    home: 'house', building: 'house',
    pine: 'tree', forest: 'tree',
    gem: 'diamond', crystal: 'diamond',
    // Charts & custom/image/mesh aliases
    line: 'line-chart', chart: 'line-chart', graph: 'line-chart', sparkline: 'line-chart', trend: 'line-chart',
    bars: 'bar-chart', bar: 'bar-chart', histogram: 'bar-chart',
    wireframe: 'custom', shape: 'custom', spec: 'custom',
    photo: 'image', pic: 'image', picture: 'image', img: 'image', hologram: 'image',
    cad: 'mesh', model: 'mesh', obj: 'mesh', stl: 'mesh', glb: 'mesh', mesh: 'mesh'
  };

  const DEFAULT_CAMERA = {
    car: { yaw: 0.62, pitch: -0.24 },
    gear: { yaw: 0.42, pitch: -0.26 },
    craft: { yaw: 0.68, pitch: -0.34 },
    helix: { yaw: 0.22, pitch: -0.14 },
    globe: { yaw: 0.35, pitch: -0.22 },
    cube: { yaw: 0.56, pitch: -0.36 },
    pyramid: { yaw: 0.52, pitch: -0.26 },
    rocket: { yaw: 0.42, pitch: -0.18 },
    drone: { yaw: 0.55, pitch: -0.36 },
    atom: { yaw: 0.32, pitch: -0.22 },
    heart: { yaw: 0.22, pitch: -0.08 },
    torus: { yaw: 0.35, pitch: -0.58 },
    robot: { yaw: 0.32, pitch: -0.14 },
    sword: { yaw: 0.45, pitch: -0.18 },
    house: { yaw: 0.58, pitch: -0.24 },
    tree: { yaw: 0.36, pitch: -0.16 },
    diamond: { yaw: 0.42, pitch: -0.22 },
    'line-chart': { yaw: 0.14, pitch: -0.08 },
    'bar-chart': { yaw: 0.44, pitch: -0.24 },
    custom: { yaw: 0.48, pitch: -0.22 },
    image: { yaw: 0.16, pitch: -0.08 },
    mesh: { yaw: 0.54, pitch: -0.24 }
  };

  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  function is3DMode(mode) {
    return MODELS_3D.includes(mode) || CHART_MODES.includes(mode) || mode === 'custom' || mode === 'image' || mode === 'mesh';
  }

  function cleanNumbers(raw) {
    if (Array.isArray(raw)) return raw.map(Number).filter(Number.isFinite).slice(0, 24);
    if (typeof raw === 'string') return raw.split(/[\s,;]+/).map(Number).filter(Number.isFinite).slice(0, 24);
    return [];
  }

  function cleanAnnotation(a, idx) {
    if (!a || typeof a !== 'object') return null;
    const rawKind = String(a.kind || a.type || (a.num != null ? 'number' : (a.from && a.to ? 'line' : (a.shape ? 'shape' : 'text')))).toLowerCase();
    const kind = ['text', 'number', 'line', 'shape'].includes(rawKind) ? rawKind : 'text';
    const vec = (v, fb) => (Array.isArray(v) && v.length >= 2)
      ? [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0]
      : fb;
    const out = {
      id: String(a.id || ('ann-' + (idx + 1) + '-' + Math.random().toString(36).slice(2, 6))),
      kind,
      pin3d: a.pin3d !== false,
      text: String(a.text || a.label || '').slice(0, 48),
      accent: a.accent ? 1 : 0
    };
    if (kind === 'number') {
      out.num = Number.isFinite(Number(a.num)) ? Math.max(0, Math.min(999, Math.round(Number(a.num)))) : (idx + 1);
      out.pos = vec(a.pos, [0, 0, 0]);
      out.to = a.to ? vec(a.to, [out.pos[0] + 0.34, out.pos[1] - 0.24, out.pos[2]]) : [out.pos[0] + 0.34, out.pos[1] - 0.24, out.pos[2]];
    } else if (kind === 'line') {
      out.from = vec(a.from || a.pos, [-0.35, 0, 0]);
      out.to = vec(a.to, [0.35, -0.25, 0]);
      out.arrow = a.arrow !== false;
      out.doubleArrow = !!a.doubleArrow;
    } else if (kind === 'shape') {
      const sh = String(a.shape || 'reticle').toLowerCase();
      out.shape = ['reticle', 'circle', 'rect', 'bracket', 'arrow'].includes(sh) ? sh : 'reticle';
      out.pos = vec(a.pos, [0, 0, 0]);
      out.to = a.to ? vec(a.to, null) : null;
      out.r = Math.max(0.06, Math.min(0.95, Number(a.r) || 0.22));
      out.w = Math.max(0.08, Math.min(1.8, Number(a.w) || 0.42));
      out.h = Math.max(0.08, Math.min(1.8, Number(a.h) || 0.28));
    } else {
      out.pos = vec(a.pos, [0, -0.35, 0]);
      out.to = a.to ? vec(a.to, null) : null;
      if (!out.text) out.text = 'LABEL';
    }
    return out;
  }

  function normalizeReaction(kindOrOpts, opts) {
    let raw = kindOrOpts, o = opts && typeof opts === 'object' ? opts : {};
    if (kindOrOpts && typeof kindOrOpts === 'object') {
      o = kindOrOpts;
      raw = o.reaction != null ? o.reaction : (o.kind != null ? o.kind : (o.mode != null ? o.mode : (
        o.spec ? 'custom' : (o.src || o.imageUrl ? 'image' : (o.data || o.values ? 'line-chart' : (o.text != null ? 'text' : 'sphere')))
      )));
    }
    const s = String(raw == null ? 'sphere' : raw).trim();
    const low = s.toLowerCase();
    let mode = REACTION_KINDS.includes(low) ? low : (REACTION_ALIASES[low] || null);
    let text = o.text != null ? String(o.text).trim() : '';
    const spec = (o.spec && typeof o.spec === 'object') ? o.spec : null;
    const src = String(o.src || o.imageUrl || '').trim();
    const data = cleanNumbers(o.data != null ? o.data : (o.values != null ? o.values : (spec && spec.data)));
    const annotations = Array.isArray(o.annotations)
      ? o.annotations.map((a, i) => cleanAnnotation(a, i)).filter(Boolean).slice(0, 32)
      : (spec && Array.isArray(spec.annotations) ? spec.annotations.map((a, i) => cleanAnnotation(a, i)).filter(Boolean).slice(0, 32) : null);

    if (!mode) {
      if (spec) mode = 'custom';
      else if (src) mode = 'image';
      else if (s) { mode = 'text'; if (!text) text = s; }
      else mode = 'sphere';
    }
    if (mode === 'arrow') mode = Number.isFinite(Number(o.angle)) ? 'arrow' : 'arrow-right';
    if (mode === 'text') text = (text || 'HI').toUpperCase().slice(0, 16);
    const angle = Number.isFinite(Number(o.angle)) ? Number(o.angle) : (
      mode === 'arrow-right' ? 0 : mode === 'arrow-down' ? Math.PI / 2 : mode === 'arrow-left' ? Math.PI : mode === 'arrow-up' ? -Math.PI / 2 : null
    );
    const rawMs = o.ms != null ? o.ms : o.duration_ms;
    const defaultMs = mode === 'sphere' ? 0 : (is3DMode(mode) ? 14000 : 7000);
    const ms = rawMs == null ? defaultMs : Math.max(0, Math.min(120000, Number(rawMs) || 0));
    const target = o.target || o.targetId ? String(o.target || o.targetId) : '';
    const imageOpts = (o.imageOpts && typeof o.imageOpts === 'object') ? o.imageOpts : null;
    return { mode, text, data, spec, src, imageOpts, annotations, angle, target, ms };
  }

  // ---- Generic 3D Wireframe / Edge Builder & Sampler ---------------------------------------------------------------
  function createEdgeBuilder() {
    const segs = []; // [x0,y0,z0, x1,y1,z1, weight, accent]
    const loose = []; // [x,y,z, accent]
    return {
      segs, loose,
      line(a, b, w, acc) {
        if (!a || !b) return;
        segs.push([+a[0] || 0, +a[1] || 0, +a[2] || 0, +b[0] || 0, +b[1] || 0, +b[2] || 0, Math.max(0.15, Number(w) || 1), acc ? 1 : 0]);
      },
      poly(pts, closed, w, acc) {
        if (!Array.isArray(pts) || pts.length < 2) return;
        for (let i = 0; i < pts.length - 1; i += 1) this.line(pts[i], pts[i + 1], w, acc);
        if (closed && pts.length > 2) this.line(pts[pts.length - 1], pts[0], w, acc);
      },
      circle(cx, cy, cz, r, plane, steps, w, acc) {
        const n = Math.max(6, Math.min(64, Math.round(steps || 20))), rr = Math.abs(Number(r) || 0.2), pl = String(plane || 'xy').toLowerCase();
        const pts = [];
        for (let i = 0; i < n; i += 1) {
          const a = (i / n) * TAU, c = Math.cos(a) * rr, s = Math.sin(a) * rr;
          if (pl === 'xz') pts.push([cx + c, cy, cz + s]);
          else if (pl === 'yz') pts.push([cx, cy + c, cz + s]);
          else pts.push([cx + c, cy + s, cz]);
        }
        this.poly(pts, true, w, acc);
      },
      box(x0, y0, z0, x1, y1, z1, w, acc) {
        const f = [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
        const b = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]];
        this.poly(f, true, w, acc);
        this.poly(b, true, w, acc);
        for (let i = 0; i < 4; i += 1) this.line(f[i], b[i], w, acc);
      },
      sphere(cx, cy, cz, r, count, acc) {
        const n = Math.max(12, Math.min(600, Math.round(count || 90))), g = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < n; i += 1) {
          const y = 1 - (2 * (i + 0.5)) / n, rr = Math.sqrt(Math.max(0, 1 - y * y)), a = g * i;
          loose.push([cx + Math.cos(a) * rr * r, cy + y * r, cz + Math.sin(a) * rr * r, acc ? 1 : 0]);
        }
      },
      point(x, y, z, acc) { loose.push([+x || 0, +y || 0, +z || 0, acc ? 1 : 0]); }
    };
  }

  function sampleBuilder(B, count, autoNormalize) {
    const pts = B.loose.slice();
    const segs = B.segs;
    const targetSegPts = Math.max(segs.length ? Math.max(32, count - pts.length) : 0, 0);
    if (segs.length && targetSegPts > 0) {
      const lens = segs.map((s) => Math.max(0.01, Math.hypot(s[3] - s[0], s[4] - s[1], s[5] - s[2])) * s[6]);
      const total = lens.reduce((a, b) => a + b, 0) || 1;
      for (let i = 0; i < segs.length; i += 1) {
        const s = segs[i];
        const n = Math.max(1, Math.round((lens[i] / total) * targetSegPts));
        for (let k = 0; k < n; k += 1) {
          const u = n === 1 ? 0.5 : k / (n - 1);
          pts.push([s[0] + (s[3] - s[0]) * u, s[1] + (s[4] - s[1]) * u, s[2] + (s[5] - s[2]) * u, s[7]]);
        }
      }
    }
    if (!pts.length) return [[0, 0, 0, 0]];
    let cx = 0, cy = 0, cz = 0, sc = 1;
    if (autoNormalize) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i];
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
        if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
      }
      cx = (minX + maxX) * 0.5; cy = (minY + maxY) * 0.5; cz = (minZ + maxZ) * 0.5;
      const maxExtent = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.001);
      sc = 1.72 / maxExtent;
      for (let i = 0; i < pts.length; i += 1) {
        pts[i] = [(pts[i][0] - cx) * sc, (pts[i][1] - cy) * sc, (pts[i][2] - cz) * sc, pts[i][3]];
      }
    }
    const out = [];
    for (let i = 0; i < count; i += 1) out.push(pts[Math.floor((i / count) * pts.length) % pts.length]);
    if (segs.length) {
      const wire = new Float32Array(segs.length * 8);
      for (let i = 0; i < segs.length; i += 1) {
        const s = segs[i], o = i * 8;
        wire[o]     = (s[0] - cx) * sc; wire[o + 1] = (s[1] - cy) * sc; wire[o + 2] = (s[2] - cz) * sc; wire[o + 3] = s[7] ? 1 : 0;
        wire[o + 4] = (s[3] - cx) * sc; wire[o + 5] = (s[4] - cy) * sc; wire[o + 6] = (s[5] - cz) * sc; wire[o + 7] = s[7] ? 1 : 0;
      }
      out.wire = wire;
    }
    return out;
  }

  // Build from a compact AI-generated JSON spec
  function buildCustomSpec(spec, count) {
    if (!spec || typeof spec !== 'object') return buildBuiltinModel('cube', count);
    if (spec.preset && MODELS_3D.includes(String(spec.preset).toLowerCase())) {
      return buildBuiltinModel(String(spec.preset).toLowerCase(), count);
    }
    const B = createEdgeBuilder();
    if (Array.isArray(spec.segments)) {
      spec.segments.slice(0, 320).forEach((s) => {
        if (Array.isArray(s) && s.length >= 6) B.line([s[0], s[1], s[2]], [s[3], s[4], s[5]], s[6] || 1, s[7] || 0);
        else if (s && s.a && s.b) B.line(s.a, s.b, s.w || 1, s.accent || 0);
      });
    }
    if (Array.isArray(spec.polylines)) {
      spec.polylines.slice(0, 120).forEach((pl) => {
        if (Array.isArray(pl)) B.poly(pl, false, 1, 0);
        else if (pl && Array.isArray(pl.pts)) B.poly(pl.pts, !!pl.closed, pl.w || 1, pl.accent || 0);
      });
    }
    if (Array.isArray(spec.circles)) {
      spec.circles.slice(0, 80).forEach((c) => {
        if (Array.isArray(c) && c.length >= 4) B.circle(+c[0] || 0, +c[1] || 0, +c[2] || 0, +c[3] || 0.2, c[4] || 'xy', c[5] || 20, c[6] || 1, c[7] || 0);
        else if (c && typeof c === 'object') B.circle(+c.x || 0, +c.y || 0, +c.z || 0, +c.r || 0.2, c.plane || 'xy', c.steps || 20, c.w || 1, c.accent || 0);
      });
    }
    if (Array.isArray(spec.boxes)) {
      spec.boxes.slice(0, 80).forEach((b) => {
        if (Array.isArray(b) && b.length >= 6) B.box(+b[0], +b[1], +b[2], +b[3], +b[4], +b[5], b[6] || 1, b[7] || 0);
      });
    }
    if (Array.isArray(spec.spheres)) {
      spec.spheres.slice(0, 32).forEach((sp) => {
        if (Array.isArray(sp) && sp.length >= 4) B.sphere(+sp[0] || 0, +sp[1] || 0, +sp[2] || 0, +sp[3] || 0.25, sp[4] || 80, sp[5] || 0);
      });
    }
    if (Array.isArray(spec.points)) {
      spec.points.slice(0, 2400).forEach((p) => {
        if (Array.isArray(p) && p.length >= 3) B.point(+p[0] || 0, +p[1] || 0, +p[2] || 0, p[3] || 0);
      });
    }
    if (!B.segs.length && !B.loose.length && Array.isArray(spec.data) && spec.data.length >= 2) {
      return buildChartModel(spec.kind === 'bar' ? 'bar-chart' : 'line-chart', spec.data, count);
    }
    return sampleBuilder(B, count, spec.normalize !== false);
  }

  // ---- Built-in 3D Procedural Hologram Models ----------------------------------------------------------------------
  function buildBuiltinModel(mode, count) {
    const B = createEdgeBuilder();
    if (mode === 'car') {
      const side = (z) => [
        [0.90, 0.19, z], [0.93, 0.07, z], [0.78, -0.02, z], [0.36, -0.05, z], [0.12, -0.31, z],
        [-0.30, -0.30, z], [-0.68, -0.09, z], [-0.89, -0.03, z], [-0.90, 0.14, z], [-0.78, 0.22, z], [0.80, 0.22, z]
      ];
      const cabin = (z) => [[0.35, -0.06, z * 1.25], [0.12, -0.32, z], [-0.30, -0.31, z], [-0.66, -0.08, z * 1.22]];
      const sL = side(-0.39), sR = side(0.39), cL = cabin(-0.26), cR = cabin(0.26);
      B.poly(sL, true, 1.3); B.poly(sR, true, 1.3);
      B.poly(cL, false, 1.2, 1); B.poly(cR, false, 1.2, 1);
      [0, 1, 2, 3, 6, 7, 8, 9].forEach((idx) => B.line(sL[idx], sR[idx], 0.95, idx === 1 || idx === 7 ? 1 : 0));
      [1, 2].forEach((idx) => B.line(cL[idx], cR[idx], 1.1, 1));
      B.line([0.34, -0.04, -0.39], [-0.66, -0.06, -0.39], 0.85);
      B.line([0.34, -0.04, 0.39], [-0.66, -0.06, 0.39], 0.85);
      B.line([0.92, 0.04, 0], [0.35, -0.07, 0], 0.9, 1);
      [[0.54, 0.21, -0.41], [0.54, 0.21, 0.41], [-0.54, 0.21, -0.41], [-0.54, 0.21, 0.41]].forEach(([wx, wy, wz]) => {
        B.circle(wx, wy, wz, 0.18, 'xy', 18, 1.45, 1);
        B.circle(wx, wy, wz, 0.09, 'xy', 10, 0.9, 0);
        for (let k = 0; k < 4; k += 1) {
          const a = (k / 4) * Math.PI;
          B.line([wx - Math.cos(a) * 0.16, wy - Math.sin(a) * 0.16, wz], [wx + Math.cos(a) * 0.16, wy + Math.sin(a) * 0.16, wz], 0.55, 1);
        }
      });
      B.line([0.54, 0.21, -0.39], [0.54, 0.21, 0.39], 0.65);
      B.line([-0.54, 0.21, -0.39], [-0.54, 0.21, 0.39], 0.65);
    } else if (mode === 'gear') {
      const teeth = 10, rRoot = 0.58, rTip = 0.84, halfZ = 0.16;
      const face = (z) => {
        const pts = [];
        for (let i = 0; i < teeth; i += 1) {
          const a0 = (i / teeth) * TAU, step = TAU / teeth;
          pts.push([Math.cos(a0) * rRoot, Math.sin(a0) * rRoot, z]);
          pts.push([Math.cos(a0 + step * 0.14) * rTip, Math.sin(a0 + step * 0.14) * rTip, z]);
          pts.push([Math.cos(a0 + step * 0.48) * rTip, Math.sin(a0 + step * 0.48) * rTip, z]);
          pts.push([Math.cos(a0 + step * 0.62) * rRoot, Math.sin(a0 + step * 0.62) * rRoot, z]);
        }
        return pts;
      };
      const fF = face(halfZ), fB = face(-halfZ);
      B.poly(fF, true, 1.5, 1); B.poly(fB, true, 1.3, 0);
      for (let i = 0; i < fF.length; i += 2) { B.line(fF[i], fB[i], 0.85, 0); B.line(fF[i + 1], fB[i + 1], 0.95, 1); }
      B.circle(0, 0, halfZ, 0.36, 'xy', 24, 1.0, 0); B.circle(0, 0, -halfZ, 0.36, 'xy', 24, 0.9, 0);
      B.circle(0, 0, halfZ, 0.19, 'xy', 18, 1.2, 1); B.circle(0, 0, -halfZ, 0.19, 'xy', 18, 1.0, 1);
      for (let s = 0; s < 5; s += 1) {
        const a = (s / 5) * TAU, c = Math.cos(a), sn = Math.sin(a);
        B.line([c * 0.19, sn * 0.19, halfZ], [c * 0.56, sn * 0.56, halfZ], 0.9, 1);
        B.line([c * 0.19, sn * 0.19, -halfZ], [c * 0.56, sn * 0.56, -halfZ], 0.8, 0);
        B.line([c * 0.19, sn * 0.19, halfZ], [c * 0.19, sn * 0.19, -halfZ], 0.7, 1);
      }
    } else if (mode === 'craft') {
      const nose = [0.96, 0.02, 0];
      B.poly([nose, [0.46, -0.05, 0], [0.10, -0.22, 0], [-0.36, -0.10, 0], [-0.76, -0.02, 0]], false, 1.4, 1);
      B.poly([nose, [0.18, 0.15, 0], [-0.68, 0.12, 0], [-0.76, 0.04, 0]], false, 1.1, 0);
      [-1, 1].forEach((sgn) => {
        B.poly([nose, [0.34, 0.03, sgn * 0.18], [-0.58, 0.06, sgn * 0.88], [-0.74, 0.05, sgn * 0.66], [-0.76, 0.04, sgn * 0.22]], false, 1.5, 1);
        B.line([0, 0.04, sgn * 0.20], [-0.45, 0.06, sgn * 0.64], 0.9, 0);
        B.line([-0.34, 0.04, sgn * 0.21], [-0.66, 0.05, sgn * 0.77], 0.9, 0);
        B.poly([[0.46, -0.05, 0], [0.10, -0.06, sgn * 0.16], [-0.36, -0.05, sgn * 0.14], [-0.76, -0.02, sgn * 0.16]], false, 1.1, 1);
        B.poly([[-0.30, -0.05, sgn * 0.16], [-0.72, -0.38, sgn * 0.34], [-0.76, -0.02, sgn * 0.22]], false, 1.25, 1);
        B.circle(-0.78, 0.04, sgn * 0.17, 0.10, 'yz', 14, 1.35, 1);
      });
      B.line([-0.76, 0.04, -0.22], [-0.76, 0.04, 0.22], 0.9, 0);
    } else if (mode === 'helix') {
      const turns = 2.1, steps = 54, rad = 0.44, h = 1.48, sA = [], sB = [];
      for (let i = 0; i <= steps; i += 1) {
        const u = i / steps, a = u * turns * TAU, y = (u - 0.5) * h;
        sA.push([Math.cos(a) * rad, y, Math.sin(a) * rad]);
        sB.push([Math.cos(a + Math.PI) * rad, y, Math.sin(a + Math.PI) * rad]);
      }
      B.poly(sA, false, 1.6, 1); B.poly(sB, false, 1.6, 0);
      for (let i = 3; i < steps; i += 4) B.line(sA[i], sB[i], 0.95, i % 8 === 3 ? 1 : 0);
    } else if (mode === 'globe') {
      const R = 0.78;
      [-0.6, -0.3, 0, 0.3, 0.6].forEach((lat) => {
        const rr = Math.sqrt(Math.max(0.05, 1 - lat * lat)) * R;
        B.circle(0, lat * R, 0, rr, 'xz', 28, lat === 0 ? 1.5 : 0.9, lat === 0 ? 1 : 0);
      });
      for (let m = 0; m < 6; m += 1) {
        const phi = (m / 6) * Math.PI, pts = [];
        for (let k = 0; k <= 28; k += 1) {
          const th = (k / 28) * TAU;
          pts.push([Math.cos(th) * Math.cos(phi) * R, Math.sin(th) * R, Math.cos(th) * Math.sin(phi) * R]);
        }
        B.poly(pts, true, 0.95, m % 2 === 0 ? 1 : 0);
      }
      B.circle(0, 0, 0, R * 1.18, 'xz', 32, 0.75, 1);
    } else if (mode === 'cube') {
      B.box(-0.62, -0.62, -0.62, 0.62, 0.62, 0.62, 1.5, 1);
      B.box(-0.32, -0.32, -0.32, 0.32, 0.32, 0.32, 1.2, 0);
      [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].forEach(([sx, sy, sz]) => {
        B.line([sx * 0.32, sy * 0.32, sz * 0.32], [sx * 0.62, sy * 0.62, sz * 0.62], 0.9, 1);
      });
    } else if (mode === 'pyramid') {
      const apex = [0, -0.74, 0], base = [[-0.72, 0.56, -0.72], [0.72, 0.56, -0.72], [0.72, 0.56, 0.72], [-0.72, 0.56, 0.72]];
      B.poly(base, true, 1.5, 1);
      base.forEach((p) => B.line(apex, p, 1.6, 1));
      [0.25, 0.52, 0.76].forEach((f) => {
        const ring = base.map((p) => [p[0] * f, apex[1] + (p[1] - apex[1]) * f, p[2] * f]);
        B.poly(ring, true, 0.85, 0);
      });
      B.line([0, -0.74, 0], [0, 0.56, 0], 0.8, 1);
    } else if (mode === 'rocket') {
      const rings = [[-0.86, 0.02], [-0.52, 0.22], [-0.15, 0.26], [0.36, 0.25], [0.64, 0.19], [0.78, 0.14]];
      rings.forEach(([y, r], i) => B.circle(0, y, 0, r, 'xz', 18, i === 1 || i === 3 ? 1.3 : 1.0, i === 0 || i === 5 ? 1 : 0));
      for (let k = 0; k < 6; k += 1) {
        const a = (k / 6) * TAU, c = Math.cos(a), s = Math.sin(a);
        B.poly(rings.map(([y, r]) => [c * r, y, s * r]), false, 1.1, k % 2 === 0 ? 1 : 0);
      }
      for (let f = 0; f < 4; f += 1) {
        const a = (f / 4) * TAU, c = Math.cos(a), s = Math.sin(a);
        B.poly([[c * 0.25, 0.24, s * 0.25], [c * 0.58, 0.72, s * 0.58], [c * 0.20, 0.64, s * 0.20]], true, 1.35, 1);
      }
      B.circle(0, -0.22, 0.26, 0.09, 'xy', 12, 1.2, 1);
    } else if (mode === 'drone') {
      B.box(-0.22, -0.09, -0.18, 0.22, 0.09, 0.18, 1.4, 1);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz]) => {
        const rx = sx * 0.62, rz = sz * 0.62;
        B.line([sx * 0.18, 0, sz * 0.14], [rx, -0.04, rz], 1.3, 0);
        B.circle(rx, -0.06, rz, 0.27, 'xz', 18, 1.4, 1);
        B.line([rx - 0.22, -0.06, rz], [rx + 0.22, -0.06, rz], 0.9, 1);
        B.line([rx, -0.06, rz - 0.22], [rx, -0.06, rz + 0.22], 0.9, 1);
        B.line([sx * 0.18, 0.09, sz * 0.14], [sx * 0.28, 0.34, sz * 0.28], 0.85, 0);
      });
      B.line([-0.32, 0.34, -0.28], [0.32, 0.34, -0.28], 1.0, 0);
      B.line([-0.32, 0.34, 0.28], [0.32, 0.34, 0.28], 1.0, 0);
      B.circle(0, 0.04, 0.22, 0.08, 'xy', 12, 1.3, 1);
    } else if (mode === 'atom') {
      B.sphere(0, 0, 0, 0.18, 130, 1);
      [0, Math.PI / 3, (2 * Math.PI) / 3].forEach((rot) => {
        const pts = [];
        for (let k = 0; k < 36; k += 1) {
          const th = (k / 36) * TAU, ex = Math.cos(th) * 0.86, ey = Math.sin(th) * 0.34;
          const x = ex * Math.cos(rot) - ey * Math.sin(rot), y = ex * Math.sin(rot) + ey * Math.cos(rot);
          pts.push([x, y, Math.sin(th) * 0.28 * Math.cos(rot)]);
        }
        B.poly(pts, true, 1.4, 1);
      });
    } else if (mode === 'heart') {
      const ring = (zScale, rScale) => {
        const pts = [];
        for (let i = 0; i < 42; i += 1) {
          const th = (i / 42) * TAU;
          const x = 16 * Math.pow(Math.sin(th), 3) / 19 * rScale;
          const y = -(13 * Math.cos(th) - 5 * Math.cos(2 * th) - 2 * Math.cos(3 * th) - Math.cos(4 * th)) / 19 * rScale;
          pts.push([x, y, zScale]);
        }
        return pts;
      };
      const f = ring(0.16, 0.92), m = ring(0, 1.0), b = ring(-0.16, 0.92);
      B.poly(f, true, 1.5, 1); B.poly(m, true, 1.2, 0); B.poly(b, true, 1.4, 1);
      for (let i = 0; i < f.length; i += 4) B.line(f[i], b[i], 0.7, 0);
    } else if (mode === 'torus') {
      const R = 0.56, r = 0.26;
      for (let i = 0; i < 16; i += 1) {
        const phi = (i / 16) * TAU, pts = [];
        for (let j = 0; j < 14; j += 1) {
          const th = (j / 14) * TAU, rr = R + Math.cos(th) * r;
          pts.push([Math.cos(phi) * rr, Math.sin(th) * r, Math.sin(phi) * rr]);
        }
        B.poly(pts, true, 1.0, i % 2 === 0 ? 1 : 0);
      }
      for (let j = 0; j < 6; j += 1) {
        const th = (j / 6) * TAU, rr = R + Math.cos(th) * r;
        B.circle(0, Math.sin(th) * r, 0, rr, 'xz', 28, 1.1, j === 0 ? 1 : 0);
      }
    } else if (mode === 'robot') {
      B.box(-0.46, -0.58, -0.36, 0.46, 0.16, 0.36, 1.5, 1); // head
      B.box(-0.34, -0.34, 0.37, 0.34, -0.10, 0.39, 1.4, 1); // visor
      B.circle(-0.16, -0.22, 0.39, 0.07, 'xy', 12, 1.4, 1);
      B.circle(0.16, -0.22, 0.39, 0.07, 'xy', 12, 1.4, 1);
      B.line([0, -0.58, 0], [0, -0.84, 0], 1.2, 1);
      B.circle(0, -0.86, 0, 0.06, 'xy', 10, 1.3, 1);
      B.box(-0.20, 0.16, -0.18, 0.20, 0.32, 0.18, 1.0, 0); // neck
      B.box(-0.62, 0.32, -0.28, 0.62, 0.78, 0.28, 1.3, 0); // shoulders
    } else if (mode === 'sword') {
      const tip = [0, -0.92, 0];
      B.poly([[0, 0.36, 0.05], [-0.09, 0.34, 0], tip, [0.09, 0.34, 0], [0, 0.36, -0.05]], true, 1.5, 1);
      B.line(tip, [0, 0.36, 0.05], 1.4, 1); B.line(tip, [0, 0.36, -0.05], 1.2, 0);
      B.box(-0.38, 0.32, -0.07, 0.38, 0.42, 0.07, 1.5, 1); // crossguard
      B.box(-0.06, 0.42, -0.06, 0.06, 0.80, 0.06, 1.3, 0); // hilt
      B.circle(0, 0.88, 0, 0.09, 'xy', 14, 1.3, 1); // pommel
    } else if (mode === 'house') {
      B.box(-0.62, -0.06, -0.52, 0.62, 0.68, 0.52, 1.4, 0);
      const rF = [0, -0.74, 0.58], rB = [0, -0.74, -0.58];
      B.line(rF, rB, 1.5, 1);
      B.poly([[-0.70, -0.06, 0.58], rF, [0.70, -0.06, 0.58]], false, 1.5, 1);
      B.poly([[-0.70, -0.06, -0.58], rB, [0.70, -0.06, -0.58]], false, 1.5, 1);
      B.line([-0.70, -0.06, 0.58], [-0.70, -0.06, -0.58], 1.2, 1);
      B.line([0.70, -0.06, 0.58], [0.70, -0.06, -0.58], 1.2, 1);
      B.box(-0.14, 0.24, 0.52, 0.14, 0.68, 0.54, 1.2, 1); // door
      B.box(0.26, 0.10, 0.52, 0.48, 0.32, 0.54, 1.0, 1);  // window
      B.box(-0.48, 0.10, 0.52, -0.26, 0.32, 0.54, 1.0, 1);
    } else if (mode === 'tree') {
      B.box(-0.10, 0.28, -0.10, 0.10, 0.82, 0.10, 1.4, 0);
      [[0.36, 0.64], [0.06, 0.50], [-0.24, 0.36], [-0.52, 0.20]].forEach(([y, r], i) => {
        B.circle(0, y, 0, r, 'xz', 16, 1.3, i % 2 === 0 ? 1 : 0);
        for (let k = 0; k < 6; k += 1) {
          const a = (k / 6) * TAU;
          B.line([0, y - 0.34, 0], [Math.cos(a) * r, y, Math.sin(a) * r], 1.1, 1);
        }
      });
    } else {
      // diamond
      const top = [0, -0.82, 0], bot = [0, 0.82, 0];
      const belt = Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * TAU; return [Math.cos(a) * 0.72, -0.12, Math.sin(a) * 0.72];
      });
      const crown = Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * TAU; return [Math.cos(a) * 0.42, -0.48, Math.sin(a) * 0.42];
      });
      B.poly(belt, true, 1.5, 1); B.poly(crown, true, 1.4, 1);
      for (let i = 0; i < 8; i += 1) {
        B.line(crown[i], belt[i], 1.2, 1);
        B.line(belt[i], bot, 1.35, i % 2 === 0 ? 1 : 0);
        B.line(crown[i], top, 0.9, 1);
      }
    }
    return sampleBuilder(B, count, false);
  }

  function buildChartModel(mode, values, count) {
    const B = createEdgeBuilder();
    const vals = (Array.isArray(values) && values.length >= 2) ? values : [22, 48, 34, 72, 56, 88, 68];
    const minV = Math.min(0, ...vals), maxV = Math.max(10, ...vals), span = (maxV - minV) || 1;
    const x0 = -0.82, x1 = 0.82, yBot = 0.56, yTop = -0.56;
    if (mode === 'bar-chart') {
      const list = vals.slice(0, 9);
      B.box(x0 - 0.04, yBot, -0.22, x1 + 0.04, yBot + 0.05, 0.22, 0.75, 0);
      const slot = (x1 - x0) / list.length, bw = slot * 0.56;
      const peak = Math.max(...list);
      list.forEach((v, i) => {
        const cx = x0 + (i + 0.5) * slot;
        const h = Math.max(0.08, (Math.max(0, v) / Math.max(1, peak)) * (yBot - yTop));
        B.box(cx - bw * 0.5, yBot - h, -0.11, cx + bw * 0.5, yBot, 0.11, 1.45, v === peak ? 1 : 0);
      });
    } else {
      B.line([x0, yTop, 0], [x0, yBot, 0], 1.15, 0);
      B.line([x0, yBot, 0], [x1, yBot, 0], 1.15, 0);
      for (let g = 1; g <= 3; g += 1) {
        const gy = yBot - (g / 3) * (yBot - yTop);
        B.line([x0, gy, -0.06], [x1, gy, -0.06], 0.35, 0);
      }
      const cF = [], cB = [];
      vals.forEach((v, i) => {
        const x = x0 + 0.08 + (i / (vals.length - 1)) * (x1 - x0 - 0.14);
        const y = yBot - ((v - minV) / span) * (yBot - yTop - 0.06);
        cF.push([x, y, 0.06]); cB.push([x, y + 0.025, -0.04]);
        B.circle(x, y, 0.06, 0.048, 'xy', 10, 1.1, 1);
        B.line([x, y + 0.05, 0], [x, yBot, 0], 0.32, 0);
      });
      B.poly(cF, false, 2.5, 1); B.poly(cB, false, 1.3, 0);
    }
    return sampleBuilder(B, count, false);
  }

  // ---- Image-to-3D-Hologram Pipeline (Sobel Edge + Luminance Relief + True/Holo Colour) ----------------------------
  function sampleImagePixels(rgbaData, W, H, count, opts) {
    opts = opts || {};
    const depthGain = Number.isFinite(Number(opts.depth)) ? Number(opts.depth) : 0.42;
    const edgeShare = Math.max(0.1, Math.min(0.92, Number(opts.edgeWeight) || 0.62));
    const bgCutout = opts.bgCutout !== false;

    const lum = new Float32Array(W * H);
    const alpha = new Float32Array(W * H);
    for (let i = 0; i < W * H; i += 1) {
      const o = i * 4;
      alpha[i] = rgbaData[o + 3] / 255;
      lum[i] = (0.299 * rgbaData[o] + 0.587 * rgbaData[o + 1] + 0.114 * rgbaData[o + 2]) / 255;
    }

    // Estimate uniform border colour for optional background knockout
    let bgR = 0, bgG = 0, bgB = 0, bgN = 0, bgVar = 0;
    const borderSamples = [];
    for (let x = 0; x < W; x += 2) {
      borderSamples.push(x, (H - 1) * W + x);
    }
    for (let y = 0; y < H; y += 2) {
      borderSamples.push(y * W, y * W + (W - 1));
    }
    borderSamples.forEach((idx) => {
      if (alpha[idx] < 0.2) return;
      const o = idx * 4;
      bgR += rgbaData[o]; bgG += rgbaData[o + 1]; bgB += rgbaData[o + 2]; bgN += 1;
    });
    const hasOpaqueBg = bgN > borderSamples.length * 0.6;
    if (hasOpaqueBg) {
      bgR /= bgN; bgG /= bgN; bgB /= bgN;
      borderSamples.forEach((idx) => {
        if (alpha[idx] < 0.2) return;
        const o = idx * 4;
        bgVar += Math.hypot(rgbaData[o] - bgR, rgbaData[o + 1] - bgG, rgbaData[o + 2] - bgB);
      });
      bgVar /= Math.max(1, bgN);
    }
    const doBgMask = bgCutout && hasOpaqueBg && bgVar < 36;

    // 3x3 Sobel edge detector + foreground mask
    const edges = [];
    const fills = [];
    let maxEdge = 0.001;
    const grad = new Float32Array(W * H);
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        if (alpha[i] < 0.22) continue;
        const o = i * 4;
        if (doBgMask) {
          const distBg = Math.hypot(rgbaData[o] - bgR, rgbaData[o + 1] - bgG, rgbaData[o + 2] - bgB);
          if (distBg < 26) continue;
        }
        const gx = -lum[i - W - 1] + lum[i - W + 1] - 2 * lum[i - 1] + 2 * lum[i + 1] - lum[i + W - 1] + lum[i + W + 1];
        const gy = -lum[i - W - 1] - 2 * lum[i - W] - lum[i - W + 1] + lum[i + W - 1] + 2 * lum[i + W] + lum[i + W + 1];
        const mag = Math.hypot(gx, gy);
        grad[i] = mag;
        if (mag > maxEdge) maxEdge = mag;
      }
    }

    // Smooth 3x3 luminance map for sculpted 3D depth relief (avoids noisy Z-spikes on photos)
    const smoothLum = new Float32Array(W * H);
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        smoothLum[i] = (
          lum[i - W - 1] + 2 * lum[i - W] + lum[i - W + 1] +
          2 * lum[i - 1] + 4 * lum[i]     + 2 * lum[i + 1] +
          lum[i + W - 1] + 2 * lum[i + W] + lum[i + W + 1]
        ) / 16;
      }
    }

    // Collect edge candidates & luminance-detail interior candidates
    const edgeThresh = Math.max(0.14, maxEdge * 0.16);
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        if (alpha[i] < 0.22) continue;
        const o = i * 4;
        if (doBgMask && Math.hypot(rgbaData[o] - bgR, rgbaData[o + 1] - bgG, rgbaData[o + 2] - bgB) < 26) continue;
        const nx = ((x / (W - 1)) * 2 - 1) * 0.90;
        const ny = ((y / (H - 1)) * 2 - 1) * 0.90;
        // 3D depth relief: smoothed luminance + center dome push gently forward in Z
        const dome = Math.max(0, 1 - (nx * nx + ny * ny) * 0.55);
        const nz = ((smoothLum[i] - 0.45) * 0.65 + (dome - 0.5) * 0.35) * depthGain;
        const rec = [nx, ny, nz, grad[i] > edgeThresh ? 1 : 0, rgbaData[o], rgbaData[o + 1], rgbaData[o + 2]];
        if (grad[i] >= edgeThresh) edges.push(rec);
        else if (lum[i] > 0.08 || !doBgMask) fills.push(rec);
      }
    }

    const out = [];
    const wantEdges = Math.min(edges.length, Math.round(count * edgeShare));
    const pickEven = (arr, n) => {
      if (!arr.length || n <= 0) return;
      const step = arr.length / n;
      for (let k = 0; k < n; k += 1) out.push(arr[Math.floor(k * step) % arr.length]);
    };
    pickEven(edges, wantEdges);
    pickEven(fills.length ? fills : edges, count - out.length);
    if (!out.length) {
      for (let i = 0; i < count; i += 1) { const a = (i / count) * TAU; out.push([Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0, 1, 230, 120, 255]); }
    }
    return out;
  }

  function sampleImageToHologram(imgEl, doc, count, opts) {
    try {
      const cv = doc.createElement('canvas');
      // Adaptive grid resolution: 168px (standard) -> 248px (HD 8K) -> 340px (Ultra GPU 25K)
      const maxDim = count >= 12000 ? 340 : (count >= 4000 ? 248 : 168);
      const iw = imgEl.naturalWidth || imgEl.width || maxDim;
      const ih = imgEl.naturalHeight || imgEl.height || maxDim;
      const aspect = iw / Math.max(1, ih);
      const W = aspect >= 1 ? maxDim : Math.max(32, Math.round(maxDim * aspect));
      const H = aspect >= 1 ? Math.max(32, Math.round(maxDim / aspect)) : maxDim;
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.clearRect(0, 0, W, H);
      g.drawImage(imgEl, 0, 0, W, H);
      const data = g.getImageData(0, 0, W, H).data;
      return { pts: sampleImagePixels(data, W, H, count, opts), aspect, gridW: W, gridH: H };
    } catch (_) {
      return null;
    }
  }

  // ---- Zero-Dependency 3D CAD Model Parsers (.OBJ, .STL, .GLB) & Mesh Sampler -------------------------------------
  function normalizeMesh(triList, name) {
    // triList: Float32Array of length triCount * 9 (ax,ay,az, bx,by,bz, cx,cy,cz) in Y-down canvas space
    const nTris = Math.floor(triList.length / 9);
    if (!nTris) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < nTris * 9; i += 3) {
      const x = triList[i], y = triList[i + 1], z = triList[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const sc = 1.72 / Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-5);
    const tris = new Float32Array(nTris * 9);
    const norms = new Float32Array(nTris * 3);
    const areas = new Float32Array(nTris);
    const edgeMap = new Map();
    const qKey = (x, y, z) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    const maxTrackTris = Math.min(nTris, 45000);

    for (let t = 0; t < nTris; t += 1) {
      const o = t * 9;
      const ax = (triList[o]     - cx) * sc, ay = (triList[o + 1] - cy) * sc, az = (triList[o + 2] - cz) * sc;
      const bx = (triList[o + 3] - cx) * sc, by = (triList[o + 4] - cy) * sc, bz = (triList[o + 5] - cz) * sc;
      const cxp = (triList[o + 6] - cx) * sc, cyp = (triList[o + 7] - cy) * sc, czp = (triList[o + 8] - cz) * sc;
      tris[o] = ax; tris[o + 1] = ay; tris[o + 2] = az;
      tris[o + 3] = bx; tris[o + 4] = by; tris[o + 5] = bz;
      tris[o + 6] = cxp; tris[o + 7] = cyp; tris[o + 8] = czp;
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cxp - ax, e2y = cyp - ay, e2z = czp - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz) || 1e-6;
      norms[t * 3] = nx / nl; norms[t * 3 + 1] = ny / nl; norms[t * 3 + 2] = nz / nl;
      areas[t] = nl * 0.5;
      if (t < maxTrackTris && edgeMap.size < 90000) {
        const ka = qKey(ax, ay, az), kb = qKey(bx, by, bz), kc = qKey(cxp, cyp, czp);
        const pairs = [[ka, kb, ax, ay, az, bx, by, bz], [kb, kc, bx, by, bz, cxp, cyp, czp], [kc, ka, cxp, cyp, czp, ax, ay, az]];
        for (let p = 0; p < 3; p += 1) {
          const e = pairs[p];
          const key = e[0] < e[1] ? (e[0] + '|' + e[1]) : (e[1] + '|' + e[0]);
          const prev = edgeMap.get(key);
          if (!prev) {
            edgeMap.set(key, { x0: e[2], y0: e[3], z0: e[4], x1: e[5], y1: e[6], z1: e[7], nx: norms[t * 3], ny: norms[t * 3 + 1], nz: norms[t * 3 + 2], count: 1, sharp: true });
          } else {
            const dot = prev.nx * norms[t * 3] + prev.ny * norms[t * 3 + 1] + prev.nz * norms[t * 3 + 2];
            prev.count += 1;
            prev.sharp = dot < 0.94; // ~20 deg dihedral crease angle
          }
        }
      }
    }

    // Extract sharp CAD crease + boundary edges (fallback to all unique edges on low-poly meshes)
    const sharpEdges = [];
    const allEdges = [];
    edgeMap.forEach((e) => {
      allEdges.push(e);
      if (e.count === 1 || e.sharp) sharpEdges.push(e);
    });
    const chosen = (sharpEdges.length >= Math.min(24, allEdges.length)) ? sharpEdges : allEdges;
    const maxEdges = 14000;
    const stride = chosen.length > maxEdges ? chosen.length / maxEdges : 1;
    const edgeCount = Math.min(maxEdges, chosen.length);
    const edges = new Float32Array(edgeCount * 8);
    for (let i = 0; i < edgeCount; i += 1) {
      const e = chosen[Math.floor(i * stride) % chosen.length];
      const o = i * 8, acc = e.count === 1 ? 1 : (e.sharp ? 1 : 0);
      edges[o] = e.x0; edges[o + 1] = e.y0; edges[o + 2] = e.z0; edges[o + 3] = acc;
      edges[o + 4] = e.x1; edges[o + 5] = e.y1; edges[o + 6] = e.z1; edges[o + 7] = acc;
    }

    return { name: String(name || '3D Model'), triangles: tris, normals: norms, areas, edges, triCount: nTris, edgeCount };
  }

  function parseOBJ(text, name) {
    const verts = [];
    const tris = [];
    const lines = String(text || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line || line[0] === '#') continue;
      if (line[0] === 'v' && (line[1] === ' ' || line[1] === '\t')) {
        const parts = line.split(/\s+/);
        if (parts.length >= 4) {
          // Flip Y (OBJ is Y-up, canvas hologram is Y-down)
          verts.push(parseFloat(parts[1]) || 0, -(parseFloat(parts[2]) || 0), parseFloat(parts[3]) || 0);
        }
      } else if (line[0] === 'f' && (line[1] === ' ' || line[1] === '\t')) {
        const parts = line.split(/\s+/).slice(1);
        const vCount = verts.length / 3;
        const idx = [];
        for (let k = 0; k < parts.length; k += 1) {
          let vi = parseInt(parts[k].split('/')[0], 10);
          if (!Number.isFinite(vi) || vi === 0) continue;
          if (vi < 0) vi = vCount + vi; else vi -= 1;
          if (vi >= 0 && vi < vCount) idx.push(vi);
        }
        for (let k = 1; k + 1 < idx.length; k += 1) {
          const a = idx[0] * 3, b = idx[k] * 3, c = idx[k + 1] * 3;
          tris.push(verts[a], verts[a + 1], verts[a + 2], verts[b], verts[b + 1], verts[b + 2], verts[c], verts[c + 1], verts[c + 2]);
        }
      }
    }
    return normalizeMesh(new Float32Array(tris), name || 'model.obj');
  }

  function parseSTL(buffer, name) {
    const ab = buffer instanceof ArrayBuffer ? buffer : (buffer && buffer.buffer ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : null);
    if (!ab || ab.byteLength < 15) return null;
    const dv = new DataView(ab);
    let isBinary = false;
    if (ab.byteLength >= 84) {
      const nTri = dv.getUint32(80, true);
      if (nTri > 0 && 84 + nTri * 50 === ab.byteLength) isBinary = true;
    }
    if (isBinary) {
      const nTri = Math.min(dv.getUint32(80, true), 250000);
      const tris = new Float32Array(nTri * 9);
      for (let i = 0; i < nTri; i += 1) {
        const off = 84 + i * 50 + 12; // skip 12-byte normal
        const o = i * 9;
        // STL is typically Z-up -> map (x, -z, y) so upright parts stand naturally
        for (let v = 0; v < 3; v += 1) {
          const vo = off + v * 12;
          tris[o + v * 3]     = dv.getFloat32(vo, true);
          tris[o + v * 3 + 1] = -dv.getFloat32(vo + 8, true);
          tris[o + v * 3 + 2] = dv.getFloat32(vo + 4, true);
        }
      }
      return normalizeMesh(tris, name || 'model.stl');
    }
    // ASCII STL
    const text = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8').decode(new Uint8Array(ab)) : String.fromCharCode.apply(null, new Uint8Array(ab));
    const tris = [];
    const re = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      tris.push(parseFloat(m[1]) || 0, -(parseFloat(m[3]) || 0), parseFloat(m[2]) || 0);
    }
    return normalizeMesh(new Float32Array(tris), name || 'model.stl');
  }

  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c += 1) {
      for (let r = 0; r < 4; r += 1) {
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function mat4FromNode(node) {
    if (node && Array.isArray(node.matrix) && node.matrix.length === 16) return new Float32Array(node.matrix);
    const t = (node && node.translation) || [0, 0, 0];
    const q = (node && node.rotation) || [0, 0, 0, 1];
    const s = (node && node.scale) || [1, 1, 1];
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    return new Float32Array([
      (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
      (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
      (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
      t[0], t[1], t[2], 1
    ]);
  }

  function parseGLB(buffer, name) {
    const ab = buffer instanceof ArrayBuffer ? buffer : (buffer && buffer.buffer ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : null);
    if (!ab || ab.byteLength < 20) return null;
    const dv = new DataView(ab);
    if (dv.getUint32(0, true) !== 0x46546C67) return null; // 'glTF'
    if (dv.getUint32(4, true) !== 2) return null;
    let off = 12, jsonChunk = null, binStart = 0, binLen = 0;
    while (off + 8 <= ab.byteLength) {
      const cLen = dv.getUint32(off, true);
      const cType = dv.getUint32(off + 4, true);
      off += 8;
      if (cType === 0x4E4F534A) { // JSON
        const bytes = new Uint8Array(ab, off, Math.min(cLen, ab.byteLength - off));
        const txt = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8').decode(bytes) : String.fromCharCode.apply(null, bytes);
        try { jsonChunk = JSON.parse(txt); } catch (_) { return null; }
      } else if (cType === 0x004E4942) { // BIN
        binStart = off; binLen = Math.min(cLen, ab.byteLength - off);
      }
      off += cLen;
    }
    if (!jsonChunk || !Array.isArray(jsonChunk.meshes) || !binLen) return null;

    const accessors = jsonChunk.accessors || [];
    const views = jsonChunk.bufferViews || [];
    const readPositions = (accIdx) => {
      const acc = accessors[accIdx];
      if (!acc || acc.componentType !== 5126 || acc.type !== 'VEC3') return null;
      const bv = views[acc.bufferView];
      if (!bv) return null;
      const base = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
      const stride = bv.byteStride || 12;
      const out = new Float32Array(acc.count * 3);
      for (let i = 0; i < acc.count; i += 1) {
        const p = base + i * stride;
        if (p + 12 > ab.byteLength) break;
        out[i * 3] = dv.getFloat32(p, true);
        out[i * 3 + 1] = dv.getFloat32(p + 4, true);
        out[i * 3 + 2] = dv.getFloat32(p + 8, true);
      }
      return out;
    };
    const readIndices = (accIdx) => {
      const acc = accessors[accIdx];
      if (!acc) return null;
      const bv = views[acc.bufferView];
      if (!bv) return null;
      const base = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
      const comp = acc.componentType;
      const bpe = comp === 5121 ? 1 : (comp === 5123 ? 2 : (comp === 5125 ? 4 : 0));
      if (!bpe) return null;
      const stride = bv.byteStride || bpe;
      const out = new Uint32Array(acc.count);
      for (let i = 0; i < acc.count; i += 1) {
        const p = base + i * stride;
        if (p + bpe > ab.byteLength) break;
        out[i] = bpe === 1 ? dv.getUint8(p) : (bpe === 2 ? dv.getUint16(p, true) : dv.getUint32(p, true));
      }
      return out;
    };

    const tris = [];
    const pushMesh = (meshIdx, mat) => {
      const mesh = jsonChunk.meshes[meshIdx];
      if (!mesh || !Array.isArray(mesh.primitives)) return;
      mesh.primitives.forEach((prim) => {
        if (prim.mode != null && prim.mode !== 4) return; // TRIANGLES only
        if (!prim.attributes || prim.attributes.POSITION == null) return;
        const pos = readPositions(prim.attributes.POSITION);
        if (!pos) return;
        const idx = prim.indices != null ? readIndices(prim.indices) : null;
        const xform = (vi) => {
          const x = pos[vi * 3], y = pos[vi * 3 + 1], z = pos[vi * 3 + 2];
          const tx = mat[0] * x + mat[4] * y + mat[8] * z + mat[12];
          const ty = mat[1] * x + mat[5] * y + mat[9] * z + mat[13];
          const tz = mat[2] * x + mat[6] * y + mat[10] * z + mat[14];
          // Flip Y (glTF is Y-up, canvas hologram is Y-down)
          tris.push(tx, -ty, tz);
        };
        if (idx) {
          for (let i = 0; i + 2 < idx.length; i += 3) { xform(idx[i]); xform(idx[i + 1]); xform(idx[i + 2]); }
        } else {
          const vc = pos.length / 3;
          for (let i = 0; i + 2 < vc; i += 3) { xform(i); xform(i + 1); xform(i + 2); }
        }
      });
    };

    const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const nodes = jsonChunk.nodes || [];
    const walk = (ni, parentMat) => {
      const node = nodes[ni];
      if (!node) return;
      const world = mat4Mul(parentMat, mat4FromNode(node));
      if (node.mesh != null) pushMesh(node.mesh, world);
      if (Array.isArray(node.children)) node.children.forEach((c) => walk(c, world));
    };
    const sceneIdx = jsonChunk.scene != null ? jsonChunk.scene : 0;
    const scene = jsonChunk.scenes && jsonChunk.scenes[sceneIdx];
    if (scene && Array.isArray(scene.nodes) && scene.nodes.length) {
      scene.nodes.forEach((ni) => walk(ni, ident));
    } else {
      jsonChunk.meshes.forEach((_, mi) => pushMesh(mi, ident));
    }
    return normalizeMesh(new Float32Array(tris), name || 'model.glb');
  }

  function parseModelFile(name, data) {
    const ext = String(name || '').toLowerCase().split('.').pop();
    if (ext === 'obj') {
      const text = typeof data === 'string' ? data : (typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8').decode(new Uint8Array(data)) : '');
      return parseOBJ(text, name);
    }
    if (ext === 'stl') return parseSTL(data, name);
    if (ext === 'glb') return parseGLB(data, name);
    // Fallback sniffing
    if (data instanceof ArrayBuffer && data.byteLength >= 4) {
      const magic = new DataView(data).getUint32(0, true);
      if (magic === 0x46546C67) return parseGLB(data, name);
      return parseSTL(data, name);
    }
    if (typeof data === 'string') return parseOBJ(data, name);
    return null;
  }

  function sampleMeshToHologram(mesh, count) {
    if (!mesh || !mesh.triangles || !mesh.triCount) return buildBuiltinModel('cube', count);
    const out = [];
    const edgeCount = mesh.edgeCount || 0;
    const edgePtsTarget = edgeCount ? Math.round(count * 0.44) : 0;
    const surfPtsTarget = Math.max(0, count - edgePtsTarget);

    // 1. Sample along sharp CAD crease / silhouette edges
    if (edgePtsTarget > 0) {
      const e = mesh.edges;
      const lens = new Float32Array(edgeCount);
      let totalLen = 0;
      for (let i = 0; i < edgeCount; i += 1) {
        const o = i * 8;
        const l = Math.max(0.002, Math.hypot(e[o + 4] - e[o], e[o + 5] - e[o + 1], e[o + 6] - e[o + 2]));
        lens[i] = l; totalLen += l;
      }
      totalLen = totalLen || 1;
      for (let i = 0; i < edgeCount && out.length < edgePtsTarget; i += 1) {
        const o = i * 8;
        const n = Math.max(1, Math.round((lens[i] / totalLen) * edgePtsTarget));
        for (let k = 0; k < n && out.length < edgePtsTarget; k += 1) {
          const u = n === 1 ? 0.5 : k / (n - 1);
          out.push([
            e[o] + (e[o + 4] - e[o]) * u,
            e[o + 1] + (e[o + 5] - e[o + 1]) * u,
            e[o + 2] + (e[o + 6] - e[o + 2]) * u,
            1
          ]);
        }
      }
    }

    // 2. Area-weighted deterministic quasi-random surface sampling across triangles
    if (surfPtsTarget > 0) {
      const nT = mesh.triCount, areas = mesh.areas, tris = mesh.triangles, norms = mesh.normals;
      const cdf = new Float32Array(nT);
      let totalA = 0;
      for (let i = 0; i < nT; i += 1) { totalA += Math.max(1e-6, areas[i]); cdf[i] = totalA; }
      let seed = 1337;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let k = 0; k < surfPtsTarget; k += 1) {
        const target = ((k + 0.5) / surfPtsTarget) * totalA;
        let lo = 0, hi = nT - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < target) lo = mid + 1; else hi = mid; }
        let r1 = Math.sqrt(rnd()), r2 = rnd();
        const wa = 1 - r1, wb = r1 * (1 - r2), wc = r1 * r2;
        const o = lo * 9;
        const x = wa * tris[o] + wb * tris[o + 3] + wc * tris[o + 6];
        const y = wa * tris[o + 1] + wb * tris[o + 4] + wc * tris[o + 7];
        const z = wa * tris[o + 2] + wb * tris[o + 5] + wc * tris[o + 8];
        // Rim/top light accent for sculptural depth readability
        const lit = norms ? (norms[lo * 3] * 0.35 - norms[lo * 3 + 1] * 0.72 + norms[lo * 3 + 2] * 0.60) : 0;
        out.push([x, y, z, lit > 0.52 ? 1 : 0]);
      }
    }

    while (out.length < count && out.length > 0) out.push(out[out.length % Math.max(1, out.length)]);
    if (out.length > count) out.length = count;
    out.wire = mesh.edges;
    return out;
  }

  // ---- Crisp Canvas 2D Hybrid CAD Wireframe Renderer --------------------------------------------------------------
  function drawWireframe(ctx, bl, wire, viewState, C, gearRoll) {
    if (!wire || wire.length < 8) return;
    const { yaw, pitch, cx, cy, scale, camF } = viewState;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = gearRoll ? Math.cos(gearRoll) : 1, sr = gearRoll ? Math.sin(gearRoll) : 0;
    const segCount = Math.floor(wire.length / 8);
    // Cap 2D canvas wireframe strokes to keep CPU crisp (WebGL2 draws all 14,000+ edges effortlessly)
    const step = segCount > 2400 ? Math.ceil(segCount / 2400) : 1;

    ctx.save();
    ctx.globalCompositeOperation = C.flat ? 'source-over' : 'lighter';
    ctx.lineCap = 'round';

    const pBase = typeof Path2D !== 'undefined' ? new Path2D() : null;
    const pAcc = typeof Path2D !== 'undefined' ? new Path2D() : null;

    for (let i = 0; i < segCount; i += step) {
      const o = i * 8;
      let ax = wire[o], ay = wire[o + 1], az = wire[o + 2];
      let bx = wire[o + 4], by = wire[o + 5], bz = wire[o + 6];
      if (gearRoll) {
        const rax = ax * cr - ay * sr, ray = ax * sr + ay * cr; ax = rax; ay = ray;
        const rbx = bx * cr - by * sr, rby = bx * sr + by * cr; bx = rbx; by = rby;
      }
      const ax1 = ax * cyw + az * syw, az1 = -ax * syw + az * cyw;
      const ay2 = ay * cp - az1 * sp, az2 = ay * sp + az1 * cp;
      const bx1 = bx * cyw + bz * syw, bz1 = -bx * syw + bz * cyw;
      const by2 = by * cp - bz1 * sp, bz2 = by * sp + bz1 * cp;
      const pa = camF / (camF + az2), pb = camF / (camF + bz2);
      const sx0 = cx + ax1 * scale * pa, sy0 = cy + ay2 * scale * pa;
      const sx1 = cx + bx1 * scale * pb, sy1 = cy + by2 * scale * pb;
      if (pBase && pAcc) {
        const tgt = wire[o + 3] > 0.5 ? pAcc : pBase;
        tgt.moveTo(sx0, sy0); tgt.lineTo(sx1, sy1);
      } else {
        ctx.strokeStyle = rgba(wire[o + 3] > 0.5 ? C.glow : C.line, C.flat ? 0.34 : 0.24);
        ctx.lineWidth = wire[o + 3] > 0.5 ? 1.05 : 0.75;
        ctx.beginPath(); ctx.moveTo(sx0, sy0); ctx.lineTo(sx1, sy1); ctx.stroke();
      }
    }
    if (pBase && pAcc) {
      ctx.strokeStyle = rgba(C.line, C.flat ? 0.36 : 0.22);
      ctx.lineWidth = C.flat ? 0.85 : 0.8;
      ctx.stroke(pBase);
      ctx.strokeStyle = rgba(C.glow, C.flat ? 0.52 : 0.34);
      ctx.lineWidth = C.flat ? 1.05 : 1.0;
      ctx.stroke(pAcc);
      if (bl && !C.flat) {
        bl.strokeStyle = rgba(C.glow, 0.14);
        bl.lineWidth = 2.0;
        bl.stroke(pAcc);
      }
    }
    ctx.restore();
  }

  // ---- 3D Projection & Inverse-Projection for Annotations ----------------------------------------------------------
  function project3D(p, yaw, pitch, cx, cy, scale, camF) {
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x1 = p[0] * cyw + p[2] * syw;
    const z1 = -p[0] * syw + p[2] * cyw;
    const y2 = p[1] * cp - z1 * sp;
    const z2 = p[1] * sp + z1 * cp;
    const persp = camF / (camF + z2);
    return [cx + x1 * scale * persp, cy + y2 * scale * persp, persp, z2];
  }

  function unprojectToModel(sx, sy, yaw, pitch, cx, cy, scale) {
    // Inverse-rotate screen offset on the z=0 camera plane into 3D model coordinates
    const vx = (sx - cx) / Math.max(1, scale);
    const vy = (sy - cy) / Math.max(1, scale);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cyw = Math.cos(yaw), syw = Math.sin(yaw);
    // Inverse pitch around X (z2 = 0 => y1 = vy*cp, z1 = -vy*sp)
    const y1 = vy * cp;
    const z1 = -vy * sp;
    // Inverse yaw around Y
    const x0 = vx * cyw - z1 * syw;
    const z0 = vx * syw + z1 * cyw;
    return [+x0.toFixed(3), +y1.toFixed(3), +z0.toFixed(3)];
  }

  // ---- Holographic Annotations Renderer (Text, Numbers, Callout Lines, CAD Shapes) ---------------------------------
  function resolveAnnPt(pt, pin3d, yaw, pitch, cx, cy, scale, camF) {
    if (!pt) return [cx, cy, 1, 0];
    if (pin3d) return project3D(pt, yaw, pitch, cx, cy, scale, camF);
    return [cx + pt[0] * scale, cy + pt[1] * scale, 1, 0];
  }

  function drawArrowHead(ctx, x0, y0, x1, y1, sz) {
    const ang = Math.atan2(y1 - y0, x1 - x0);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - Math.cos(ang - 0.42) * sz, y1 - Math.sin(ang - 0.42) * sz);
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - Math.cos(ang + 0.42) * sz, y1 - Math.sin(ang + 0.42) * sz);
    ctx.stroke();
  }

  function drawHudChip(ctx, text, x, y, C, accent, selected) {
    const s = String(text || '').trim();
    if (!s) return { x, y, w: 0, h: 0 };
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = ctx.measureText(s).width;
    const padX = 7, h = 20, w = tw + padX * 2;
    const rx = x, ry = y - h * 0.5;
    ctx.fillStyle = C.flat ? 'rgba(20,21,24,0.92)' : 'rgba(6,5,14,0.78)';
    ctx.fillRect(rx, ry, w, h);
    ctx.strokeStyle = rgba(selected ? C.hot : (accent ? C.hot : C.glow), selected ? 1 : (C.flat ? 0.85 : 0.78));
    ctx.lineWidth = selected ? 1.6 : 1.1;
    ctx.strokeRect(rx, ry, w, h);
    // Corner accent tick
    ctx.fillStyle = rgba(accent ? C.hot : C.glow, 0.95);
    ctx.fillRect(rx, ry, 2.5, h);
    ctx.fillStyle = rgba(C.hot, 0.96);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(s, rx + padX, y + 0.5);
    return { x: rx, y: ry, w, h };
  }

  function drawAnnotations(ctx, annotations, viewState, C, selectedId) {
    if (!Array.isArray(annotations) || !annotations.length) return [];
    const { yaw, pitch, cx, cy, scale, camF } = viewState;
    const hits = [];
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    annotations.forEach((a) => {
      if (!a) return;
      const sel = selectedId && a.id === selectedId;
      const col = sel ? C.hot : (a.accent ? C.hot : C.glow);

      if (a.kind === 'number') {
        const p0 = resolveAnnPt(a.pos, a.pin3d, yaw, pitch, cx, cy, scale, camF);
        const p1 = resolveAnnPt(a.to || [a.pos[0] + 0.34, a.pos[1] - 0.24, a.pos[2]], a.pin3d, yaw, pitch, cx, cy, scale, camF);
        const midX = p0[0] + (p1[0] - p0[0]) * 0.55;
        // Anchor reticle dot
        ctx.fillStyle = rgba(col, 0.95);
        ctx.beginPath(); ctx.arc(p0[0], p0[1], 3.2, 0, TAU); ctx.fill();
        ctx.strokeStyle = rgba(col, 0.45);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(p0[0], p0[1], 7, 0, TAU); ctx.stroke();
        // Elbow leader line
        ctx.strokeStyle = rgba(col, C.flat ? 0.85 : 0.78);
        ctx.lineWidth = sel ? 1.8 : 1.25;
        ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(midX, p1[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
        // Numbered circle badge
        const r = 11.5;
        ctx.fillStyle = C.flat ? 'rgba(20,21,24,0.95)' : 'rgba(6,5,14,0.88)';
        ctx.beginPath(); ctx.arc(p1[0], p1[1], r, 0, TAU); ctx.fill();
        ctx.strokeStyle = rgba(col, 0.95);
        ctx.lineWidth = sel ? 2 : 1.4;
        ctx.stroke();
        ctx.fillStyle = rgba(C.hot, 0.98);
        ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(a.num != null ? a.num : 1).padStart(2, '0'), p1[0], p1[1] + 0.5);
        if (a.text) {
          const right = p1[0] >= p0[0];
          const tx = right ? p1[0] + r + 5 : p1[0] - r - 5;
          if (right) drawHudChip(ctx, a.text, tx, p1[1], C, a.accent, sel);
          else {
            ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
            const w = ctx.measureText(a.text).width + 14;
            drawHudChip(ctx, a.text, tx - w, p1[1], C, a.accent, sel);
          }
        }
        hits.push({ id: a.id, x: p1[0], y: p1[1], ax: p0[0], ay: p0[1], r: 18 });
      } else if (a.kind === 'line') {
        const p0 = resolveAnnPt(a.from, a.pin3d, yaw, pitch, cx, cy, scale, camF);
        const p1 = resolveAnnPt(a.to, a.pin3d, yaw, pitch, cx, cy, scale, camF);
        ctx.strokeStyle = rgba(col, C.flat ? 0.9 : 0.85);
        ctx.lineWidth = sel ? 2.2 : 1.5;
        ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
        ctx.fillStyle = rgba(col, 0.95);
        ctx.beginPath(); ctx.arc(p0[0], p0[1], 3, 0, TAU); ctx.fill();
        if (a.arrow) drawArrowHead(ctx, p0[0], p0[1], p1[0], p1[1], 9);
        if (a.doubleArrow) drawArrowHead(ctx, p1[0], p1[1], p0[0], p0[1], 9);
        const mx = (p0[0] + p1[0]) * 0.5, my = (p0[1] + p1[1]) * 0.5;
        if (a.text) drawHudChip(ctx, a.text, mx + 6, my - 10, C, a.accent, sel);
        hits.push({ id: a.id, x: mx, y: my, ax: p0[0], ay: p0[1], bx: p1[0], by: p1[1], r: 18 });
      } else if (a.kind === 'shape') {
        const p0 = resolveAnnPt(a.pos, a.pin3d, yaw, pitch, cx, cy, scale, camF);
        const p1 = a.to ? resolveAnnPt(a.to, a.pin3d, yaw, pitch, cx, cy, scale, camF) : null;
        const rad = p1 ? Math.max(12, Math.hypot(p1[0] - p0[0], p1[1] - p0[1])) : Math.max(14, (a.r || 0.22) * scale * p0[2]);
        const bw = p1 ? Math.max(18, Math.abs(p1[0] - p0[0]) * 2) : Math.max(22, (a.w || 0.42) * scale * p0[2]);
        const bh = p1 ? Math.max(16, Math.abs(p1[1] - p0[1]) * 2) : Math.max(18, (a.h || 0.28) * scale * p0[2]);
        ctx.strokeStyle = rgba(col, C.flat ? 0.9 : 0.85);
        ctx.lineWidth = sel ? 2 : 1.4;
        if (a.shape === 'rect') {
          const x = p0[0] - bw * 0.5, y = p0[1] - bh * 0.5;
          ctx.fillStyle = rgba(col, C.flat ? 0.06 : 0.08);
          ctx.fillRect(x, y, bw, bh);
          ctx.strokeRect(x, y, bw, bh);
          // Corner CAD ticks
          const tk = Math.min(8, bw * 0.22, bh * 0.22);
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(x, y + tk); ctx.lineTo(x, y); ctx.lineTo(x + tk, y);
          ctx.moveTo(x + bw - tk, y); ctx.lineTo(x + bw, y); ctx.lineTo(x + bw, y + tk);
          ctx.moveTo(x, y + bh - tk); ctx.lineTo(x, y + bh); ctx.lineTo(x + tk, y + bh);
          ctx.moveTo(x + bw - tk, y + bh); ctx.lineTo(x + bw, y + bh); ctx.lineTo(x + bw, y + bh - tk);
          ctx.stroke();
        } else if (a.shape === 'bracket') {
          const x = p0[0] - bw * 0.5, y = p0[1] - bh * 0.5, tk = Math.min(12, bw * 0.25);
          ctx.beginPath();
          ctx.moveTo(x + tk, y); ctx.lineTo(x, y); ctx.lineTo(x, y + bh); ctx.lineTo(x + tk, y + bh);
          ctx.moveTo(x + bw - tk, y); ctx.lineTo(x + bw, y); ctx.lineTo(x + bw, y + bh); ctx.lineTo(x + bw - tk, y + bh);
          ctx.stroke();
        } else if (a.shape === 'arrow') {
          const ex = p1 ? p1[0] : p0[0] + rad, ey = p1 ? p1[1] : p0[1] - rad * 0.5;
          ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(ex, ey); ctx.stroke();
          drawArrowHead(ctx, p0[0], p0[1], ex, ey, 11);
        } else {
          // circle / reticle
          ctx.save();
          ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.arc(p0[0], p0[1], rad, 0, TAU); ctx.stroke();
          ctx.setLineDash([]);
          if (a.shape === 'reticle') {
            ctx.beginPath();
            ctx.moveTo(p0[0] - rad - 5, p0[1]); ctx.lineTo(p0[0] - rad + 5, p0[1]);
            ctx.moveTo(p0[0] + rad - 5, p0[1]); ctx.lineTo(p0[0] + rad + 5, p0[1]);
            ctx.moveTo(p0[0], p0[1] - rad - 5); ctx.lineTo(p0[0], p0[1] - rad + 5);
            ctx.moveTo(p0[0], p0[1] + rad - 5); ctx.lineTo(p0[0], p0[1] + rad + 5);
            ctx.stroke();
          }
          ctx.restore();
        }
        if (a.text) drawHudChip(ctx, a.text, p0[0] + (a.shape === 'rect' || a.shape === 'bracket' ? bw * 0.5 + 6 : rad + 6), p0[1], C, a.accent, sel);
        hits.push({ id: a.id, x: p0[0], y: p0[1], r: Math.max(18, Math.min(48, rad * 0.65)) });
      } else {
        // text label
        const p0 = resolveAnnPt(a.pos, a.pin3d, yaw, pitch, cx, cy, scale, camF);
        if (a.to) {
          const p1 = resolveAnnPt(a.to, a.pin3d, yaw, pitch, cx, cy, scale, camF);
          ctx.fillStyle = rgba(col, 0.95);
          ctx.beginPath(); ctx.arc(p0[0], p0[1], 3, 0, TAU); ctx.fill();
          ctx.strokeStyle = rgba(col, 0.75);
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
          const box = drawHudChip(ctx, a.text, p1[0] + 4, p1[1], C, a.accent, sel);
          hits.push({ id: a.id, x: box.x + box.w * 0.5, y: box.y + box.h * 0.5, r: Math.max(18, box.w * 0.5) });
        } else {
          const box = drawHudChip(ctx, a.text, p0[0] + 6, p0[1], C, a.accent, sel);
          ctx.fillStyle = rgba(col, 0.9);
          ctx.beginPath(); ctx.arc(p0[0], p0[1], 2.6, 0, TAU); ctx.fill();
          hits.push({ id: a.id, x: box.x + box.w * 0.5, y: box.y + box.h * 0.5, r: Math.max(18, box.w * 0.5) });
        }
      }
    });
    ctx.restore();
    return hits;
  }

  // ---- Shared Murmuration + 3D Morph Swarm Engine ------------------------------------------------------------------
  function createSwarm(doc, opts) {
    opts = opts || {};
    let N = Math.max(64, Math.min(PARTICLE_MAX, Number(opts.count || opts.particles) || PARTICLE_COUNT));
    const GRID = 8, CELLS = GRID * GRID * GRID;
    const golden = Math.PI * (3 - Math.sqrt(5));

    let px, py, pz, vx, vy, vz, hx, hy, hz, hr;
    let mx, my, mz, tx, ty, tz;
    let pSize, pPhase, pTint, pScout, pAccent;
    let pR, pG, pB, pHasColor;
    let cellNext;
    const cellHead = new Int32Array(CELLS);

    function alloc(count) {
      N = Math.max(64, Math.min(PARTICLE_MAX, Number(count) || PARTICLE_COUNT));
      px = new Float32Array(N); py = new Float32Array(N); pz = new Float32Array(N);
      vx = new Float32Array(N); vy = new Float32Array(N); vz = new Float32Array(N);
      hx = new Float32Array(N); hy = new Float32Array(N); hz = new Float32Array(N); hr = new Float32Array(N);
      mx = new Float32Array(N); my = new Float32Array(N); mz = new Float32Array(N);
      tx = new Float32Array(N); ty = new Float32Array(N); tz = new Float32Array(N);
      pSize = new Float32Array(N); pPhase = new Float32Array(N);
      pTint = new Uint8Array(N); pScout = new Uint8Array(N); pAccent = new Uint8Array(N);
      pR = new Uint8Array(N); pG = new Uint8Array(N); pB = new Uint8Array(N); pHasColor = new Uint8Array(N);
      cellNext = new Int32Array(N);
      const scoutMod = N > 6000 ? 64 : (N > 2600 ? 28 : 12);

      for (let i = 0; i < N; i += 1) {
        const f = (i + 0.5) / N, y = 1 - 2 * f, rr = Math.sqrt(Math.max(0, 1 - y * y)), a = golden * i;
        const shell = i % 5 === 0
          ? 0.2 + 0.38 * Math.cbrt(((i * 7919) % 1000) / 1000)
          : 0.66 + 0.34 * Math.sqrt(((i * 6271) % 1000) / 1000);
        hx[i] = Math.cos(a) * rr * shell; hy[i] = y * shell; hz[i] = Math.sin(a) * rr * shell; hr[i] = shell;
        px[i] = hx[i]; py[i] = hy[i]; pz[i] = hz[i];
        vx[i] = -hz[i] * 0.35; vy[i] = Math.sin(i * 1.7) * 0.12; vz[i] = hx[i] * 0.35;
        pSize[i] = 0.66 + ((i * 3571) % 100) / 120;
        pPhase[i] = ((i * 104729) % 6283) / 1000;
        pTint[i] = i % 7 === 0 ? 0 : (i % 3 === 0 ? 2 : 1);
        pScout[i] = (i % scoutMod === 0) ? 1 : 0;
      }
    }
    alloc(N);

    let sampleCv = null, sampleCtx = null;
    function getSampler() {
      if (sampleCtx) return sampleCtx;
      try {
        sampleCv = doc.createElement('canvas');
        sampleCv.width = sampleCv.height = 240;
        sampleCtx = sampleCv.getContext('2d', { willReadFrequently: true });
      } catch (_) { sampleCtx = null; }
      return sampleCtx;
    }

    function sample2D(drawFn, needed) {
      const g = getSampler();
      if (!g) {
        const fb = [];
        for (let i = 0; i < needed; i += 1) { const a = (i / needed) * TAU; fb.push([Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0, 0]); }
        return fb;
      }
      const S = 240;
      g.clearRect(0, 0, S, S);
      g.save();
      drawFn(g, S);
      g.restore();
      const data = g.getImageData(0, 0, S, S).data;
      const raw = [];
      for (let y = 4; y < S - 4; y += 2) {
        for (let x = 4; x < S - 4; x += 2) {
          if (data[(y * S + x) * 4 + 3] > 118) raw.push([((x / S) * 2 - 1) * 0.94, ((y / S) * 2 - 1) * 0.94]);
        }
      }
      if (!raw.length) return [[0, 0, 0, 0]];
      const out = [];
      const step = raw.length / needed;
      for (let i = 0; i < needed; i += 1) {
        const p = raw[Math.floor(i * step) % raw.length];
        out.push([p[0] + Math.sin(i * 12.9) * 0.004, p[1] + Math.cos(i * 7.3) * 0.004, Math.sin(p[0] * 3.1 + p[1] * 2.4) * 0.12, 0]);
      }
      return out;
    }

    const st = {
      activeMode: 'sphere',
      activeKey: 'sphere',
      explicit: null,
      annotations: [],
      autoSpin: opts.autoSpin !== false,
      wireframe: opts.wireframe !== false,
      wire: null,
      wireVersion: 0,
      mesh: null,
      meshMeta: null,
      gearRoll: 0,
      yaw: 0.52, pitch: -0.22,
      targetYaw: 0.52, targetPitch: -0.22,
      aimAngle: -0.45,
      mouseIn: false, mouseDown: false, dragging: false,
      pmx: 0, pmy: 0, pmvx: 0, pmvy: 0,
      activeUntil: 0, lastStep: 0,
      imageEl: null, imageSrc: '', imageAspect: 1,
      imageOpts: { depth: 0.42, edgeWeight: 0.62, bgCutout: true, colorMode: 'holo', ghostOpacity: 0.16 },
      lastView: { yaw: 0.52, pitch: -0.22, cx: 0, cy: 0, scale: 100, camF: 3.1 },
      lastHits: []
    };

    function assignModelPts(pts, sortPolar) {
      const ids = [];
      for (let i = 0; i < N; i += 1) if (!pScout[i]) ids.push(i);
      // Skip polar sort above 4K particles for instantaneous high-density switching
      if (sortPolar && ids.length <= 4000) {
        ids.sort((a, b) => Math.atan2(py[a], px[a]) - Math.atan2(py[b], px[b]));
        pts = pts.slice().sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
      }
      st.wire = (pts && pts.wire) ? pts.wire : null;
      st.wireVersion += 1;
      pHasColor.fill(0);
      for (let k = 0; k < ids.length; k += 1) {
        const idx = ids[k], pt = pts[k % pts.length];
        mx[idx] = tx[idx] = pt[0] || 0;
        my[idx] = ty[idx] = pt[1] || 0;
        mz[idx] = tz[idx] = pt[2] || 0;
        pAccent[idx] = pt[3] ? 1 : 0;
        if (pt.length >= 7) {
          pHasColor[idx] = 1;
          pR[idx] = pt[4] | 0; pG[idx] = pt[5] | 0; pB[idx] = pt[6] | 0;
        }
      }
    }

    function buildTargets(mode, payload) {
      let glyphCount = 0;
      for (let i = 0; i < N; i += 1) if (!pScout[i]) glyphCount += 1;
      pHasColor.fill(0);
      pAccent.fill(0);
      st.wire = null;
      st.wireVersion += 1;

      if (mode === 'sphere') {
        for (let i = 0; i < N; i += 1) {
          mx[i] = tx[i] = hx[i]; my[i] = ty[i] = hy[i]; mz[i] = tz[i] = hz[i];
        }
        return;
      }

      if (MODELS_3D.includes(mode)) {
        assignModelPts(buildBuiltinModel(mode, glyphCount), true);
        return;
      }
      if (CHART_MODES.includes(mode)) {
        assignModelPts(buildChartModel(mode, payload && payload.data, glyphCount), true);
        return;
      }
      if (mode === 'custom') {
        assignModelPts(buildCustomSpec(payload && payload.spec, glyphCount), true);
        return;
      }
      if (mode === 'mesh') {
        if (st.mesh) {
          assignModelPts(sampleMeshToHologram(st.mesh, glyphCount), false);
          return;
        }
        assignModelPts(buildBuiltinModel('gear', glyphCount), true);
        return;
      }
      if (mode === 'image') {
        if (st.imageEl) {
          const res = sampleImageToHologram(st.imageEl, doc, glyphCount, st.imageOpts);
          if (res && res.pts) {
            st.imageAspect = res.aspect || 1;
            assignModelPts(res.pts, true);
            return;
          }
        }
        if (payload && payload.src && payload.src !== st.imageSrc) loadImageSrc(payload.src);
        assignModelPts(buildBuiltinModel('globe', glyphCount), true);
        return;
      }

      // 2D expressive reactions & particle text
      let pts = null;
      if (mode === 'question') {
        pts = sample2D((g, S) => {
          g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 20; g.lineCap = 'round'; g.lineJoin = 'round';
          g.beginPath(); g.arc(S * 0.5, S * 0.35, S * 0.175, Math.PI * 1.08, Math.PI * 0.22, false);
          g.quadraticCurveTo(S * 0.56, S * 0.55, S * 0.5, S * 0.61); g.lineTo(S * 0.5, S * 0.65); g.stroke();
          g.beginPath(); g.arc(S * 0.5, S * 0.81, 14, 0, TAU); g.fill();
        }, glyphCount);
      } else if (mode === 'exclaim') {
        pts = sample2D((g, S) => {
          g.fillStyle = '#fff';
          g.beginPath(); g.moveTo(S * 0.435, S * 0.16); g.lineTo(S * 0.565, S * 0.16);
          g.lineTo(S * 0.535, S * 0.61); g.lineTo(S * 0.465, S * 0.61); g.closePath(); g.fill();
          g.beginPath(); g.arc(S * 0.5, S * 0.80, 14.5, 0, TAU); g.fill();
        }, glyphCount);
      } else if (mode === 'arrow' || mode === 'arrow-track' || mode === 'arrow-right' || mode === 'arrow-left' || mode === 'arrow-up' || mode === 'arrow-down') {
        pts = sample2D((g, S) => {
          g.strokeStyle = '#fff'; g.lineWidth = 18; g.lineCap = 'round'; g.lineJoin = 'round';
          g.beginPath(); g.moveTo(S * 0.18, S * 0.5); g.lineTo(S * 0.74, S * 0.5); g.stroke();
          g.beginPath(); g.moveTo(S * 0.52, S * 0.25); g.lineTo(S * 0.82, S * 0.5); g.lineTo(S * 0.52, S * 0.75); g.stroke();
        }, glyphCount);
      } else if (mode === 'check') {
        pts = sample2D((g, S) => {
          g.strokeStyle = '#fff'; g.lineWidth = 22; g.lineCap = 'round'; g.lineJoin = 'round';
          g.beginPath(); g.moveTo(S * 0.22, S * 0.52); g.lineTo(S * 0.42, S * 0.73); g.lineTo(S * 0.80, S * 0.28); g.stroke();
        }, glyphCount);
      } else if (mode === 'spark') {
        pts = sample2D((g, S) => {
          g.fillStyle = '#fff'; const c = S * 0.5;
          g.beginPath();
          for (let i = 0; i < 8; i += 1) {
            const r = i % 2 === 0 ? S * 0.40 : S * 0.11, a = (i / 8) * TAU - Math.PI / 2;
            const x = c + Math.cos(a) * r, y = c + Math.sin(a) * r;
            if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
          }
          g.closePath(); g.fill();
        }, glyphCount);
      } else if (mode === 'thinking') {
        pts = [];
        for (let i = 0; i < glyphCount; i += 1) {
          const dot = i % 3, cx = (dot - 1) * 0.52, a = golden * i, r = 0.145 * Math.sqrt(((i * 73) % 100) / 100);
          pts.push([cx + Math.cos(a) * r, Math.sin(a) * r, dot, 0]);
        }
        assignModelPts(pts, false);
        return;
      } else if (mode === 'wave') {
        pts = [];
        for (let i = 0; i < glyphCount; i += 1) {
          const strand = i % 3, u = ((Math.floor(i / 3) / (glyphCount / 3)) * 2 - 1) * 0.88;
          pts.push([u, 0, strand, 0]);
        }
        assignModelPts(pts, false);
        return;
      } else {
        const clean = String((payload && payload.text) || 'HI').trim().toUpperCase().slice(0, 16) || 'HI';
        pts = sample2D((g, S) => {
          g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
          let lines = [clean];
          if (clean.includes(' ')) {
            const parts = clean.split(/\s+/).filter(Boolean);
            if (parts.length >= 2) lines = [parts[0], parts.slice(1).join(' ')];
          } else if (clean.length > 6) {
            const mid = Math.ceil(clean.length / 2);
            lines = [clean.slice(0, mid), clean.slice(mid)];
          }
          const longest = Math.max(...lines.map((l) => l.length));
          const baseSz = lines.length === 1
            ? Math.min(112, Math.max(44, Math.floor(225 / Math.max(1.5, longest * 0.78))))
            : Math.min(72, Math.max(38, Math.floor(195 / Math.max(2, longest * 0.78))));
          g.font = `700 ${baseSz}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
          const drawTracked = (str, yPos) => {
            const chars = Array.from(str), track = baseSz * 0.08;
            const widths = chars.map((ch) => g.measureText(ch).width);
            const rawTotal = widths.reduce((a, b) => a + b, 0) + track * Math.max(0, chars.length - 1);
            const maxW = S * 0.90, sc = rawTotal > maxW ? maxW / rawTotal : 1;
            let xCur = S * 0.5 - (rawTotal * sc) * 0.5;
            chars.forEach((ch, idx) => {
              const cw = widths[idx] * sc;
              g.save(); g.translate(xCur + cw * 0.5, yPos); g.scale(sc, 1); g.fillText(ch, 0, 0); g.restore();
              xCur += cw + track * sc;
            });
          };
          if (lines.length === 1) drawTracked(lines[0], S * 0.51);
          else { drawTracked(lines[0], S * 0.34); drawTracked(lines[1], S * 0.68); }
        }, glyphCount);
      }
      assignModelPts(pts, true);
    }

    function loadImageSrc(src, onReady) {
      const clean = String(src || '').trim();
      if (!clean) return;
      st.imageSrc = clean;
      const win = doc.defaultView || root;
      const ImgCtor = win.Image || root.Image;
      if (!ImgCtor) return;
      const img = new ImgCtor();
      if (/^https?:\/\//i.test(clean)) img.crossOrigin = 'anonymous';
      img.onload = () => {
        st.imageEl = img;
        st.activeKey = '';
        if (st.activeMode === 'image') {
          buildTargets('image', { src: clean });
          st.activeUntil = Math.max(st.activeUntil, Date.now() + 3000);
        }
        if (typeof onReady === 'function') onReady(img);
      };
      img.src = clean;
    }

    function applyDesired(mode, payload, keepCam) {
      const key = mode + ':' + (payload && payload.text ? payload.text : '') + ':' +
        (payload && payload.data && payload.data.length ? payload.data.join(',') : '') + ':' +
        (payload && payload.spec ? JSON.stringify(payload.spec).slice(0, 120) : '') + ':' +
        (payload && payload.src ? payload.src.slice(0, 64) : '');
      if (key !== st.activeKey) {
        st.activeMode = mode;
        st.activeKey = key;
        if (!keepCam && DEFAULT_CAMERA[mode]) {
          st.targetYaw = DEFAULT_CAMERA[mode].yaw;
          st.targetPitch = DEFAULT_CAMERA[mode].pitch;
        }
        buildTargets(mode, payload);
        const dir = (Math.random() < 0.5 ? 1 : -1) * 0.45;
        for (let i = 0; i < N; i += 1) {
          vx[i] += -py[i] * dir * 0.30; vy[i] += px[i] * dir * 0.30; vz[i] += Math.sin(pPhase[i]) * 0.14;
        }
        st.activeUntil = Math.max(st.activeUntil, Date.now() + 2800);
      }
      if (payload && payload.angle != null && Number.isFinite(payload.angle)) st.aimAngle = payload.angle;
    }

    function react(kindOrOpts, opts2) {
      const r = normalizeReaction(kindOrOpts, opts2);
      if (r.imageOpts) Object.assign(st.imageOpts, r.imageOpts);
      if (r.annotations) st.annotations = r.annotations;
      if (r.mode === 'sphere') {
        st.explicit = null;
        if (opts2 && opts2.clearAnnotations) st.annotations = [];
        applyDesired('sphere', r, false);
      } else {
        if (r.mode === 'image' && r.src && r.src !== st.imageSrc) loadImageSrc(r.src);
        st.explicit = { ...r, until: r.ms > 0 ? Date.now() + r.ms : 0 };
        applyDesired(r.mode, r, !!(opts2 && opts2.keepCamera));
      }
      st.activeUntil = Math.max(st.activeUntil, Date.now() + 3000);
      return r;
    }

    function setImageElement(imgEl, srcLabel, imgOpts) {
      if (imgOpts) Object.assign(st.imageOpts, imgOpts);
      st.imageEl = imgEl;
      st.imageSrc = srcLabel || 'local-image';
      st.activeKey = '';
      st.explicit = { mode: 'image', src: st.imageSrc, ms: 0, until: 0 };
      applyDesired('image', st.explicit, false);
      st.activeUntil = Math.max(st.activeUntil, Date.now() + 3200);
    }

    function resampleImage(imgOpts) {
      if (imgOpts) Object.assign(st.imageOpts, imgOpts);
      if (st.activeMode === 'image' && st.imageEl) {
        st.activeKey = '';
        buildTargets('image', { src: st.imageSrc });
        st.activeUntil = Math.max(st.activeUntil, Date.now() + 2000);
      }
    }

    function setMesh(mesh, label) {
      if (!mesh || !mesh.triCount) return false;
      st.mesh = mesh;
      st.meshMeta = { name: String(label || mesh.name || '3D Model'), triCount: mesh.triCount, edgeCount: mesh.edgeCount || 0 };
      st.activeKey = '';
      st.explicit = { mode: 'mesh', ms: 0, until: 0 };
      applyDesired('mesh', st.explicit, false);
      st.activeUntil = Math.max(st.activeUntil, Date.now() + 3200);
      return true;
    }

    function setCount(newCount) {
      const clamped = Math.max(200, Math.min(PARTICLE_MAX, Math.round(Number(newCount) || PARTICLE_COUNT)));
      if (clamped === N) return N;
      const curPayload = st.explicit || { mode: st.activeMode };
      alloc(clamped);
      st.activeKey = '';
      buildTargets(st.activeMode, curPayload);
      st.activeUntil = Math.max(st.activeUntil, Date.now() + 2600);
      return N;
    }

    function setPointer(x, y, cx, cy, ballR, inside) {
      if (!inside || !ballR) {
        if (st.mouseIn) st.activeUntil = Math.max(st.activeUntil, Date.now() + 2000);
        st.mouseIn = false; st.mouseDown = false;
        return false;
      }
      const nx = (x - cx) / ballR, ny = (y - cy) / ballR;
      const near = Math.hypot(nx, ny) < 1.68;
      if (near) {
        if (st.mouseIn && !st.dragging) {
          st.pmvx = Math.max(-14, Math.min(14, (nx - st.pmx) * 40));
          st.pmvy = Math.max(-14, Math.min(14, (ny - st.pmy) * 40));
        }
        st.pmx = nx; st.pmy = ny; st.mouseIn = true;
        st.activeUntil = Math.max(st.activeUntil, Date.now() + 2200);
        return true;
      }
      if (st.mouseIn) { st.mouseIn = false; st.mouseDown = false; st.activeUntil = Math.max(st.activeUntil, Date.now() + 1800); }
      return false;
    }

    function stepAndDraw(ctx, bl, v, C, t, still, coreState, pulse, drawOpts) {
      drawOpts = drawOpts || {};
      const wall = Date.now();
      const ballR = drawOpts.ballR || Math.max(24, v.R * 0.168 * (pulse || 1));

      // Resolve desired mode
      let desired = { mode: 'sphere', text: '', angle: null, target: '', data: [], spec: null, src: '' };
      let targetNode = null;
      if (st.explicit) {
        if (st.explicit.until && st.explicit.until <= wall) {
          st.explicit = null;
        } else {
          desired = st.explicit;
          if (desired.target && coreState && coreState.where) targetNode = coreState.where.get(desired.target) || null;
        }
      }
      if (!st.explicit && coreState) {
        if (coreState.beams && coreState.beams.length && coreState.where) {
          const bp = coreState.where.get(coreState.beams[coreState.beams.length - 1].id);
          if (bp) { desired = { mode: 'arrow-track' }; targetNode = bp; }
        } else if (coreState.state === 'thinking') {
          desired = { mode: 'thinking' };
        } else if (coreState.state === 'listening' || coreState.state === 'speaking' || (coreState.level || 0) > 0.14) {
          desired = { mode: 'wave' };
        }
      }
      applyDesired(desired.mode, desired, false);

      const dt = st.lastStep ? Math.min(0.05, Math.max(0.004, (wall - st.lastStep) / 1000)) : 0.016;
      st.lastStep = wall;
      const mode = st.activeMode;
      const isSphere = mode === 'sphere';
      const isText = mode === 'text';
      const is3D = is3DMode(mode);

      // Update 3D camera rotation (auto-spin or user orbit)
      if (is3D) {
        if (!st.dragging && !still) {
          if (st.autoSpin) {
            if (mode === 'line-chart' || mode === 'image') st.targetYaw = Math.sin(t * 0.5) * 0.24;
            else st.targetYaw += dt * (mode === 'gear' ? 0.38 : 0.45);
          }
          st.yaw += (st.targetYaw - st.yaw) * Math.min(1, dt * 6);
          st.pitch += (st.targetPitch - st.pitch) * Math.min(1, dt * 6);
        }
        const cyw = Math.cos(st.yaw), syw = Math.sin(st.yaw);
        const cp = Math.cos(st.pitch), sp = Math.sin(st.pitch);
        const gearRoll = (mode === 'gear' && !still) ? t * 0.65 : 0;
        st.gearRoll = gearRoll;
        const cr = Math.cos(gearRoll), sr = Math.sin(gearRoll);
        for (let i = 0; i < N; i += 1) {
          if (pScout[i]) continue;
          let x0 = mx[i], y0 = my[i], z0 = mz[i];
          if (gearRoll) { const rx = x0 * cr - y0 * sr, ry = x0 * sr + y0 * cr; x0 = rx; y0 = ry; }
          const x1 = x0 * cyw + z0 * syw, z1 = -x0 * syw + z0 * cyw;
          tx[i] = x1; ty[i] = y0 * cp - z1 * sp; tz[i] = y0 * sp + z1 * cp;
        }
      } else {
        st.gearRoll = 0;
        if (mode === 'arrow' || mode === 'arrow-track' || mode === 'arrow-right' || mode === 'arrow-left' || mode === 'arrow-up' || mode === 'arrow-down') {
          let tgtAng = desired.angle;
          if (targetNode) tgtAng = Math.atan2(targetNode[1] - v.cy, targetNode[0] - v.cx);
          else if (mode === 'arrow-track') tgtAng = st.mouseIn ? Math.atan2(st.pmy, st.pmx) : (Math.sin(t * 0.75) * 1.1 - 0.35);
          else if (tgtAng == null) tgtAng = 0;
          let da = tgtAng - st.aimAngle;
          while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
          st.aimAngle += still ? da : da * Math.min(1, dt * 8);
          const ca = Math.cos(st.aimAngle), sa = Math.sin(st.aimAngle);
          const nudge = (mode === 'arrow-right' && !still) ? Math.sin(t * 4.2) * 0.05 : 0;
          for (let i = 0; i < N; i += 1) {
            if (pScout[i]) continue;
            tx[i] = mx[i] * ca - my[i] * sa + ca * nudge; ty[i] = mx[i] * sa + my[i] * ca + sa * nudge; tz[i] = mz[i];
          }
        } else if (mode === 'thinking') {
          for (let i = 0; i < N; i += 1) {
            if (pScout[i]) continue;
            const dot = mz[i];
            tx[i] = mx[i]; ty[i] = my[i] + (still ? 0 : Math.sin(t * 4.2 - dot * 1.15) * 0.16); tz[i] = still ? 0 : Math.cos(t * 2.1 + dot) * 0.08;
          }
        } else if (mode === 'wave') {
          const lvl = (coreState && coreState.level) || 0;
          const boost = 0.72 + Math.min(1.1, lvl * 1.4);
          for (let i = 0; i < N; i += 1) {
            if (pScout[i]) continue;
            const u = mx[i], strand = mz[i], env = Math.cos(u * 1.48);
            const amp = (0.24 + 0.08 * strand) * boost * Math.max(0.08, env * env);
            const freq = 4.6 + strand * 1.3, spd = still ? 0 : (3.6 + strand * 0.9);
            tx[i] = u;
            ty[i] = Math.sin(u * freq - t * spd + strand * 1.9) * amp + Math.sin(u * 9.5 + t * 2.2) * 0.035 * env;
            tz[i] = Math.cos(u * freq - t * spd + strand * 1.9) * 0.15 * env;
          }
        } else if (mode === 'question') {
          const tilt = still ? 0 : Math.sin(t * 2.1) * 0.09, bob = still ? 0 : Math.sin(t * 2.8) * 0.035;
          const ca = Math.cos(tilt), sa = Math.sin(tilt);
          for (let i = 0; i < N; i += 1) {
            if (pScout[i]) continue;
            tx[i] = mx[i] * ca - my[i] * sa; ty[i] = mx[i] * sa + my[i] * ca + bob; tz[i] = mz[i];
          }
        } else if (mode === 'exclaim') {
          const sc = still ? 1 : (1 + 0.045 * Math.sin(t * 7.5));
          for (let i = 0; i < N; i += 1) {
            if (pScout[i]) continue;
            tx[i] = mx[i] * sc; ty[i] = my[i] * sc; tz[i] = mz[i];
          }
        }
      }

      if (still) {
        for (let i = 0; i < N; i += 1) {
          px[i] = (isSphere || pScout[i]) ? hx[i] : tx[i];
          py[i] = (isSphere || pScout[i]) ? hy[i] : ty[i];
          pz[i] = (isSphere || pScout[i]) ? hz[i] : tz[i];
          vx[i] = vy[i] = vz[i] = 0;
        }
      } else {
        const useBoids = N <= 2600;
        if (useBoids) {
          // 3D spatial hash for O(N) murmuration flocking
          cellHead.fill(-1);
          for (let i = 0; i < N; i += 1) {
            const gcx = Math.max(0, Math.min(GRID - 1, ((px[i] + 1.6) * 0.3125 * GRID) | 0));
            const gcy = Math.max(0, Math.min(GRID - 1, ((py[i] + 1.6) * 0.3125 * GRID) | 0));
            const gcz = Math.max(0, Math.min(GRID - 1, ((pz[i] + 1.6) * 0.3125 * GRID) | 0));
            const c = (gcz * GRID + gcy) * GRID + gcx;
            cellNext[i] = cellHead[c]; cellHead[c] = i;
          }
        }
        const mvSpd = Math.hypot(st.pmvx, st.pmvy);
        const hoverRad = isSphere ? 0.72 : 0.44, hoverRad2 = hoverRad * hoverRad;
        const neighR = isSphere ? 0.28 : 0.15, neighR2 = neighR * neighR;
        const sepR2 = (isSphere ? 0.092 : 0.022) ** 2;
        const alignGain = isSphere ? 2.4 : (is3D ? 0.65 : 0.85);
        const cohesGain = isSphere ? 0.65 : 0.04;
        const sepGain = isSphere ? 1.65 : 0.14;
        const capCnt = isSphere ? 12 : 8;
        const drag = isSphere ? Math.exp(-2.35 * dt) : Math.exp(-8.2 * dt);
        const maxSpd = isSphere ? 2.55 : 4.8, maxSpd2 = maxSpd * maxSpd;
        const f1 = 1.9, sp = t * 0.65;
        const spg3D = is3D ? 36.0 : 24.0;

        for (let i = 0; i < N; i += 1) {
          const x = px[i], y = py[i], z = pz[i];
          let ax = 0, ay = 0, az = 0;
          if (useBoids) {
            const gcx = Math.max(0, Math.min(GRID - 1, ((x + 1.6) * 0.3125 * GRID) | 0));
            const gcy = Math.max(0, Math.min(GRID - 1, ((y + 1.6) * 0.3125 * GRID) | 0));
            const gcz = Math.max(0, Math.min(GRID - 1, ((z + 1.6) * 0.3125 * GRID) | 0));
            let sVx = 0, sVy = 0, sVz = 0, sX = 0, sY = 0, sZ = 0, sepX = 0, sepY = 0, sepZ = 0, cnt = 0;
            for (let dz = -1; dz <= 1 && cnt < capCnt; dz += 1) {
              const nz = gcz + dz; if (nz < 0 || nz >= GRID) continue;
              for (let dy = -1; dy <= 1 && cnt < capCnt; dy += 1) {
                const ny = gcy + dy; if (ny < 0 || ny >= GRID) continue;
                for (let dx = -1; dx <= 1 && cnt < capCnt; dx += 1) {
                  const nx = gcx + dx; if (nx < 0 || nx >= GRID) continue;
                  let j = cellHead[(nz * GRID + ny) * GRID + nx];
                  while (j !== -1 && cnt < capCnt) {
                    if (j !== i) {
                      const rx = px[j] - x, ry = py[j] - y, rz = pz[j] - z;
                      const d2 = rx * rx + ry * ry + rz * rz;
                      if (d2 < neighR2 && d2 > 1e-6) {
                        sVx += vx[j]; sVy += vy[j]; sVz += vz[j];
                        sX += px[j]; sY += py[j]; sZ += pz[j];
                        cnt += 1;
                        if (d2 < sepR2) {
                          const inv = 1 / Math.sqrt(d2), push = (1 - Math.sqrt(d2 / sepR2)) * inv;
                          sepX -= rx * push; sepY -= ry * push; sepZ -= rz * push;
                        }
                      }
                    }
                    j = cellNext[j];
                  }
                }
              }
            }
            if (cnt > 0) {
              const ic = 1 / cnt;
              ax += (sVx * ic - vx[i]) * alignGain + (sX * ic - x) * cohesGain;
              ay += (sVy * ic - vy[i]) * alignGain + (sY * ic - y) * cohesGain;
              az += (sVz * ic - vz[i]) * alignGain + (sZ * ic - z) * cohesGain;
            }
            ax += sepX * sepGain; ay += sepY * sepGain; az += sepZ * sepGain;
          }

          if (isSphere || pScout[i]) {
            const targetR = isSphere ? hr[i] * (1 + 0.04 * Math.sin(t * 1.4 + pPhase[i])) : (1.10 + 0.1 * Math.sin(t * 1.1 + pPhase[i]));
            const r = Math.hypot(x, y, z) || 0.001, err = (targetR - r) / r, spg = isSphere ? 4.4 : 2.9;
            const flowW = isSphere ? (useBoids ? 1.25 : 1.75) : 0.85;
            ax += x * err * spg + (Math.sin(y * f1 + sp) * Math.cos(z * f1 - sp * 0.7) - z * 0.52) * flowW;
            ay += y * err * spg + (Math.sin(z * f1 - sp * 0.8) * Math.cos(x * f1 + sp * 0.6) + Math.sin(t * 0.5 + x * 2) * 0.22) * flowW;
            az += z * err * spg + (Math.sin(x * f1 + sp * 0.9) * Math.cos(y * f1 - sp * 0.5) + x * 0.52) * flowW;
          } else {
            ax += (tx[i] - x) * spg3D; ay += (ty[i] - y) * spg3D; az += (tz[i] - z) * spg3D;
          }

          if (st.mouseIn && !st.dragging) {
            const dx = x - st.pmx, dy = y - st.pmy, d2 = dx * dx + dy * dy;
            if (d2 < hoverRad2) {
              const d = Math.sqrt(d2) + 1e-4, fall = 1 - d / hoverRad, f2 = fall * fall;
              if (st.mouseDown && isSphere) {
                const pull = (d > 0.16 ? -11.0 : 5.5) * f2, swirl = 14.0 * f2;
                ax += (dx / d) * pull + (-dy / d) * swirl;
                ay += (dy / d) * pull + (dx / d) * swirl;
                az += Math.sin(d * 8 - t * 6) * 2.2 * f2;
              } else {
                const part = (isSphere ? 8.5 : 4.2) * f2 * (d < 0.34 ? 1.3 : 0.6);
                const cross = dx * st.pmvy - dy * st.pmvx;
                const sgn = Math.abs(cross) > 0.01 ? (cross >= 0 ? 1 : -1) : 1;
                const swirl = (isSphere ? 7.2 : 2.8) * f2 * (0.65 + Math.min(1.5, mvSpd * 0.2)) * sgn;
                const wake = (isSphere ? 1.55 : 0.65) * f2;
                ax += (dx / d) * part + (-dy / d) * swirl + st.pmvx * wake;
                ay += (dy / d) * part + (dx / d) * swirl + st.pmvy * wake;
                az += (0.5 - d) * (isSphere ? 4.5 : 1.6) * f2;
              }
            }
          }

          let nvx = (vx[i] + ax * dt) * drag, nvy = (vy[i] + ay * dt) * drag, nvz = (vz[i] + az * dt) * drag;
          const spd2 = nvx * nvx + nvy * nvy + nvz * nvz;
          if (spd2 > maxSpd2) { const s = maxSpd / Math.sqrt(spd2); nvx *= s; nvy *= s; nvz *= s; }
          vx[i] = nvx; vy[i] = nvy; vz[i] = nvz;
          px[i] = x + nvx * dt; py[i] = y + nvy * dt; pz[i] = z + nvz * dt;
        }
        st.pmvx *= Math.exp(-9 * dt); st.pmvy *= Math.exp(-9 * dt);
      }

      const camF = 3.1;
      const isGlyph = !isSphere;
      const useTrueColor = mode === 'image' && st.imageOpts.colorMode === 'true';
      const showWire = !!(st.wireframe && is3D && st.wire && st.wire.length >= 8 && (drawOpts.wireframe !== false));
      st.lastView = { yaw: is3D ? st.yaw : 0, pitch: is3D ? st.pitch : 0, cx: v.cx, cy: v.cy, scale: ballR, camF };

      // Optional faint Ghost Blueprint image underlay when in image hologram mode
      if (mode === 'image' && st.imageEl && (st.imageOpts.ghostOpacity || 0) > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = C.flat ? 'source-over' : 'screen';
        ctx.globalAlpha = Math.min(0.65, st.imageOpts.ghostOpacity);
        const asp = st.imageAspect || 1;
        const iw = (asp >= 1 ? 1.8 : 1.8 * asp) * ballR * Math.max(0.3, Math.cos(st.yaw));
        const ih = (asp >= 1 ? 1.8 / asp : 1.8) * ballR * Math.max(0.3, Math.cos(st.pitch));
        try {
          if (typeof ctx.filter === 'string' && st.imageOpts.colorMode !== 'true') {
            ctx.filter = C.flat ? 'grayscale(1) contrast(1.15)' : 'grayscale(1) contrast(1.25)';
          }
          ctx.drawImage(st.imageEl, v.cx - iw * 0.5, v.cy - ih * 0.5, iw, ih);
          if (typeof ctx.filter === 'string') ctx.filter = 'none';
        } catch (_) {}
        ctx.restore();
        ctx.globalCompositeOperation = C.flat ? 'source-over' : 'lighter';
      }

      if (typeof drawOpts.externalRenderer === 'function') {
        // WebGL2 GPU renders wireframe + up to 25,000 particles in hardware; 2D canvas draws overlays & annotations
        drawOpts.externalRenderer({
          count: N, px, py, pz, vx, vy, pSize, pTint, pAccent, pScout, pHasColor, pR, pG, pB,
          wire: showWire ? st.wire : null, wireVersion: st.wireVersion,
          mode, is3D, isGlyph, isText, useTrueColor, still,
          gearRoll: st.gearRoll, view: st.lastView
        }, C, v, ballR);
      } else {
        // Canvas 2D Hybrid CAD Wireframe + Particle Renderer
        if (showWire) {
          drawWireframe(ctx, bl, st.wire, st.lastView, C, st.gearRoll);
        }
        const modeScale = isText ? 0.62 : (mode === 'image' ? 0.68 : (is3D ? 0.72 : (isGlyph ? 0.78 : 0.72)));
        const densScale = N > 12000 ? 0.58 : (N > 4000 ? 0.72 : 1.0);
        const szUnit = Math.max(0.72, Math.min(2.05, ballR / 52)) * modeScale * densScale;
        const spriteFn = drawOpts.sprite || (coreState && coreState.sprite);
        const spHot = spriteFn ? spriteFn(C.hot, true) : null;
        const spGlow = spriteFn ? spriteFn(C.glow) : null;
        const spLine = spriteFn ? spriteFn(C.line) : null;

        for (let i = 0; i < N; i += 1) {
          const z = pz[i], persp = camF / (camF + z);
          const sx = v.cx + px[i] * ballR * persp, sy = v.cy + py[i] * ballR * persp;
          const depth = Math.max(0, Math.min(1, 0.58 - z * 0.44));
          const scoutDim = (isGlyph && pScout[i]) ? 0.34 : 1.0;
          const v2d = Math.hypot(vx[i], vy[i]);
          const baseSz = szUnit * pSize[i] * persp * (0.58 + 0.56 * depth);
          const isAcc = isGlyph && pAccent[i];
          const tint = pTint[i];
          let col = (isAcc || depth > 0.82 || tint === 0) ? C.hot : (tint === 1 ? C.glow : C.line);
          if (useTrueColor && pHasColor[i]) col = [pR[i], pG[i], pB[i]];
          const alpha = (0.28 + 0.68 * depth) * scoutDim;

          if (v2d > 0.38 && !still && N <= 4000) {
            const streakLen = Math.min(13, v2d * Math.max(2.4, ballR * 0.048) * persp);
            const ux = vx[i] / v2d, uy = vy[i] / v2d;
            ctx.strokeStyle = rgba(col, (alpha * 0.74).toFixed(3));
            ctx.lineWidth = Math.max(0.8, baseSz * 0.66);
            ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - ux * streakLen, sy - uy * streakLen); ctx.stroke();
          }
          if (C.flat || useTrueColor || !spHot || N > 4000) {
            ctx.fillStyle = rgba(col, alpha.toFixed(3));
            const rad = Math.max(0.75, baseSz * (useTrueColor ? 0.92 : 0.72));
            ctx.fillRect(sx - rad, sy - rad, rad * 2, rad * 2);
            if (bl && useTrueColor && !C.flat && (i & 3) === 0 && (depth > 0.5 || isAcc)) {
              bl.fillStyle = rgba(col, (alpha * 0.16).toFixed(3));
              bl.fillRect(sx - rad * 1.5, sy - rad * 1.5, rad * 3, rad * 3);
            }
          } else {
            const sp = (isAcc || depth > 0.82 || tint === 0) ? spHot : (tint === 1 ? spGlow : spLine);
            const drawSz = baseSz * (isText || mode === 'image' ? 2.45 : (is3D ? 2.75 : 3.0));
            ctx.globalAlpha = alpha;
            ctx.drawImage(sp, sx - drawSz * 0.5, sy - drawSz * 0.5, drawSz, drawSz);
            if (bl && (i & 1) === 0 && (depth > 0.56 || isAcc || v2d > 0.9)) {
              bl.fillStyle = rgba(isAcc ? C.hot : (tint === 2 ? C.line : C.glow), (alpha * (isText ? 0.13 : 0.19)).toFixed(3));
              const bs = baseSz * (isText ? 1.35 : 1.65);
              bl.fillRect(sx - bs * 0.5, sy - bs * 0.5, bs, bs);
            }
          }
        }
        ctx.globalAlpha = 1;
      }

      const anns = drawOpts.annotations != null ? drawOpts.annotations : st.annotations;
      st.lastHits = drawAnnotations(ctx, anns, st.lastView, C, drawOpts.selectedAnnId || null);
    }

    return {
      get count() { return N; },
      setCount,
      react,
      setImageElement,
      loadImageSrc,
      resampleImage,
      setMesh,
      meshMeta() { return st.meshMeta; },
      setWireframe(on) { st.wireframe = !!on; },
      wireframe() { return st.wireframe; },
      setAnnotations(list) { st.annotations = Array.isArray(list) ? list.map((a, i) => cleanAnnotation(a, i)).filter(Boolean) : []; },
      annotations() { return st.annotations; },
      setPointer,
      setDown(down) { st.mouseDown = !!down; if (down) st.activeUntil = Math.max(st.activeUntil, Date.now() + 2400); },
      setDragging(dragging) { st.dragging = !!dragging; },
      setCamera(yaw, pitch, instant) {
        if (Number.isFinite(yaw)) { st.targetYaw = yaw; if (instant) st.yaw = yaw; }
        if (Number.isFinite(pitch)) { st.targetPitch = Math.max(-1.35, Math.min(1.35, pitch)); if (instant) st.pitch = st.targetPitch; }
      },
      camera() { return { yaw: st.yaw, pitch: st.pitch }; },
      setAutoSpin(on) { st.autoSpin = !!on; },
      autoSpin() { return st.autoSpin; },
      lastView() { return st.lastView; },
      hitAnnotation(x, y) {
        for (let i = st.lastHits.length - 1; i >= 0; i -= 1) {
          const h = st.lastHits[i];
          if (Math.hypot(x - h.x, y - h.y) <= h.r) return h.id;
        }
        return null;
      },
      unproject(sx, sy) {
        const lv = st.lastView;
        return unprojectToModel(sx, sy, lv.yaw, lv.pitch, lv.cx, lv.cy, lv.scale);
      },
      isActive() {
        const wall = Date.now();
        return st.mouseIn || st.mouseDown || st.dragging || st.activeUntil > wall ||
          (st.explicit && (!st.explicit.until || st.explicit.until > wall)) || st.activeMode !== 'sphere';
      },
      mode() { return st.activeMode; },
      stepAndDraw
    };
  }

  const AssimilisHoloEngine = {
    PARTICLE_COUNT, PARTICLE_MAX, THEMES, MODELS_3D, CHART_MODES, REACTION_KINDS, REACTION_ALIASES, DEFAULT_CAMERA,
    is3DMode, normalizeReaction, cleanAnnotation, cleanNumbers,
    createEdgeBuilder, sampleBuilder, buildCustomSpec, buildBuiltinModel, buildChartModel,
    sampleImagePixels, sampleImageToHologram,
    normalizeMesh, parseOBJ, parseSTL, parseGLB, parseModelFile, sampleMeshToHologram,
    drawWireframe, project3D, unprojectToModel, drawAnnotations,
    createSwarm
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = AssimilisHoloEngine;
  if (root) root.AssimilisHoloEngine = AssimilisHoloEngine;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
