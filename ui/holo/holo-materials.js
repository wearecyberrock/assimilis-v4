/* Hologram materials, floor, sparkles, callout labels and explode. Taken verbatim from the V3 Holo 3D Viewer
 * (assimilis-holo-objects.js); only this wrapper is new. Exposes window.AssimilisHoloMaterials. */
(function (root) {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const HOLO_COLORS = { cyan: 0x00e5ff, gold: 0xffc14d, amber: 0xffa31a, magenta: 0xff2d95, violet: 0xb388ff, emerald: 0x2ee59d, red: 0xff4040, ice: 0xbfefff };
  function holoColor(obj, s) { return HOLO_COLORS[obj.color] || HOLO_COLORS[s && s.palette] || HOLO_COLORS.cyan; }

  // Hologram surface: shaded light, fresnel rim, fine scan lines, a sweeping scan band and a faint flicker.
  function holoSurfaceMaterial(T, color) {
    return new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      uniforms: { uColor: { value: new T.Color(color) }, uTime: { value: 0 }, uScan: { value: -9 }, uOpacity: { value: 1 } },
      vertexShader: `attribute float aDim; varying vec3 vN; varying vec3 vV; varying vec3 vW; varying vec3 vWN; varying float vShade;
        void main(){ vShade = 1.0 - aDim; // aDim: 0 (or absent) = full, glass and trim set it higher
          vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; vWN = normalize(mat3(modelMatrix)*normal); vec4 mv = viewMatrix*w; vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uTime; uniform float uScan; uniform float uOpacity; varying vec3 vN; varying vec3 vV; varying vec3 vW; varying vec3 vWN; varying float vShade;
        void main(){ vec3 N = normalize(vN); vec3 V = normalize(vV); if (dot(N,V) < 0.0) N = -N;
          float ndv = clamp(dot(N,V),0.0,1.0); float rim = pow(1.0-ndv, 3.2);
          float key = max(dot(N, normalize(vec3(0.45,0.75,0.55))),0.0); float fill = max(dot(N, normalize(vec3(-0.6,0.2,0.4))),0.0);
          float lines = 0.62 + 0.38*smoothstep(0.0, 0.2, abs(fract(vW.y*110.0)-0.5));
          float band = exp(-pow((vW.y-uScan)*18.0,2.0));
          float flick = 0.96 + 0.04*sin(uTime*31.0 + vW.y*7.0);
          vec3 c = (uColor*(0.025 + 0.2*key + 0.05*fill) + uColor*band*0.45)*vShade + (uColor*rim*0.7 + vec3(rim*rim*rim*0.22))*vShade*vShade;
          float up = 0.15 + 0.85*smoothstep(-0.55, 0.3, normalize(vWN).y); // light from above: undersides stay dim
          gl_FragColor = vec4(c*lines*flick*up*uOpacity, 1.0); }`,
    });
  }
  function beamMaterial(T, color) {
    return new T.ShaderMaterial({
      transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
      uniforms: { uColor: { value: new T.Color(color) }, uTime: { value: 0 }, uLen: { value: 1 } },
      vertexShader: `varying float vT; varying vec3 vN; varying vec3 vV; uniform float uLen;
        void main(){ vT = position.y/uLen + 0.5; vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uTime; varying float vT; varying vec3 vN; varying vec3 vV;
        void main(){ float core = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
          float dust = 0.85 + 0.15*sin(vT*60.0 - uTime*2.0)*sin(vT*23.0 + uTime*1.3);
          float a = pow(1.0 - vT, 0.9)*0.075*core*dust + 0.012*(1.0-vT);
          gl_FragColor = vec4(uColor*a*1.6, 1.0); }`,
    });
  }
  function floorMaterial(T, color) {
    return new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      uniforms: { uColor: { value: new T.Color(color) }, uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec2 vUv;
        float ring(float r, float at, float w){ return smoothstep(w, 0.0, abs(r-at)); }
        void main(){ vec2 p = vUv*2.0-1.0; float r = length(p); if (r > 1.0) discard; float a = atan(p.y,p.x);
          float g = ring(r,0.98,0.012) + ring(r,0.78,0.006)*0.7 + ring(r,0.5,0.005)*0.5 + ring(r,0.3,0.004)*0.4;
          float ticks = step(0.9, r)*step(r,0.94)*step(0.9, fract((a+uTime*0.15)*48.0/6.2832))*0.5;
          float arc = ring(r,0.88,0.01)*step(0.5, fract((a-uTime*0.3)/6.2832*3.0));
          float grid = (smoothstep(0.03,0.0,abs(fract(p.x*8.0)-0.5)-0.47) + smoothstep(0.03,0.0,abs(fract(p.y*8.0)-0.5)-0.47))*0.12*(1.0-r);
          float pool = exp(-r*r*7.0)*0.06;
          gl_FragColor = vec4(uColor*(g + ticks + arc + grid + pool)*0.32, 1.0); }`,
    });
  }
  function sparkleMaterial(T, color) {
    return new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      uniforms: { uColor: { value: new T.Color(color) }, uTime: { value: 0 }, uSize: { value: 1.6 } },
      vertexShader: `attribute float aPhase; uniform float uTime; uniform float uSize; varying float vA;
        void main(){ vA = 0.35 + 0.65*pow(0.5+0.5*sin(uTime*2.2 + aPhase*6.2832), 6.0); vec4 mv = modelViewMatrix*vec4(position,1.0); gl_PointSize = uSize*(1.0+vA*1.6); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: 'uniform vec3 uColor; varying float vA; void main(){ vec2 d = gl_PointCoord-0.5; float a = smoothstep(0.5,0.0,length(d)); gl_FragColor = vec4((uColor*0.7+vec3(0.3))*a*vA*0.55, 1.0); }',
    });
  }
  function envMap(T, renderer) { // a soft studio for true-colour metal and paint
    if (renderer.__holoEnv) return renderer.__holoEnv;
    const env = new T.Scene();
    env.add(new T.Mesh(new T.BoxGeometry(20, 20, 20), new T.MeshBasicMaterial({ color: 0x1a1f28, side: T.BackSide })));
    [[0, 9, 0, 6, 0.2, 14, 1.6], [9, 2.5, 3, 0.2, 2.5, 9, 1.2], [-9, 3, -3, 0.2, 2, 10, 0.8], [0, 1, -9, 14, 1.5, 0.2, 0.5]].forEach(([x, y, z, sx, sy, sz, k]) => {
      const m = new T.Mesh(new T.BoxGeometry(sx, sy, sz), new T.MeshBasicMaterial({ color: new T.Color(k, k, k) })); m.position.set(x, y, z); env.add(m);
    });
    const pm = new T.PMREMGenerator(renderer);
    renderer.__holoEnv = pm.fromScene(env, 0.04).texture;
    pm.dispose();
    return renderer.__holoEnv;
  }
  function holoMats(T, renderer, color, trueColor, graphite, finish) {
    const glowColor = new T.Color(color).lerp(new T.Color(0xffffff), 0.35);
    const glowMat = new T.MeshBasicMaterial({ color: glowColor.clone().multiplyScalar(1.6), toneMapped: false, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
    const glowHot = glowMat.clone(); glowHot.color = glowColor.clone().multiplyScalar(3);
    let surface;
    if (graphite) surface = new T.MeshStandardMaterial({ color: 0x9aa4b2, metalness: 0.3, roughness: 0.55, vertexColors: false });
    else if (trueColor) {
      surface = new T.MeshPhysicalMaterial({ vertexColors: true, metalness: finish === 'skin' ? 0 : 0.75, roughness: finish === 'skin' ? 0.55 : 0.28, clearcoat: finish === 'skin' ? 0 : 0.8, clearcoatRoughness: 0.15, envMap: envMap(T, renderer), envMapIntensity: 0.8 });
    } else surface = holoSurfaceMaterial(T, color);
    const line = new T.LineBasicMaterial({ color: graphite ? 0x4f8cff : glowColor, transparent: true, opacity: trueColor || graphite ? 0.22 : 0.38, blending: trueColor ? T.NormalBlending : T.AdditiveBlending, depthWrite: false });
    const red = new T.MeshBasicMaterial({ color: new T.Color(0xff2a2a).multiplyScalar(2.2), toneMapped: false, transparent: true, blending: T.AdditiveBlending, depthWrite: false });
    const seam = new T.LineBasicMaterial({ color: graphite ? 0x4f8cff : (trueColor ? 0x111111 : glowColor.clone().multiplyScalar(1.3)), transparent: true, opacity: trueColor ? 0.7 : 0.85, blending: trueColor ? T.NormalBlending : T.AdditiveBlending, depthWrite: false, toneMapped: trueColor });
    return { surface, line, seam, glow: glowMat, glowHot, red, beam: beamMaterial(T, glowColor) };
  }
  function addDepthPrepass(T, mesh) { // the surface hides what is behind it, so a hologram reads as one solid shape
    const pre = new T.Mesh(mesh.geometry, new T.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    pre.renderOrder = -1; pre.userData.prepass = true;
    mesh.add(pre);
    mesh.renderOrder = 1;
  }
  function sparkles(T, surface, color) {
    const sampler = new T.MeshSurfaceSampler(surface).build();
    const n = 1500, pos = new Float32Array(n * 3), phase = new Float32Array(n), p = new T.Vector3();
    for (let i = 0; i < n; i++) { sampler.sample(p); pos.set([p.x, p.y, p.z], i * 3); phase[i] = Math.random(); }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new T.BufferAttribute(phase, 1));
    const pts = new T.Points(g, sparkleMaterial(T, color));
    pts.renderOrder = 2;
    return pts;
  }
  // Callouts: a dot on the part, a leader line with an elbow, and the label in a column at the side.
  function drawLabels(obj, rt, stage) {
    const svg = stage.querySelector('.h3-labels');
    if (!svg) return;
    const list = obj.labels === false ? [] : (rt.labelsList || []).concat(rt.picked ? [rt.picked] : []);
    if (!list.length || !rt.surface) { if (svg.childNodes.length) svg.innerHTML = ''; return; }
    const T = rt.T, w = stage.clientWidth, h = stage.clientHeight, v = new T.Vector3();
    const pts = list.map((l, i) => {
      v.set(...l.at); rt.surface.parent.localToWorld(v); v.project(rt.camera);
      return { i, text: String(l.text || '').slice(0, 40), x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, ok: v.z < 1, picked: l === rt.picked };
    }).filter((p) => p.ok);
    const sides = { L: pts.filter((p) => p.x < w / 2).sort((a, b) => a.y - b.y), R: pts.filter((p) => p.x >= w / 2).sort((a, b) => a.y - b.y) };
    let out = '';
    for (const [side, arr] of Object.entries(sides)) {
      let last = -99;
      arr.forEach((p) => {
        const ty = Math.max(p.y, last + 22, 16); last = ty;
        const tx = side === 'L' ? 14 : w - 14, ex = side === 'L' ? Math.max(tx + 90, p.x - 40) : Math.min(tx - 90, p.x + 40);
        out += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" class="h3-dot${p.picked ? ' pk' : ''}"/>`
          + `<polyline points="${p.x.toFixed(1)},${p.y.toFixed(1)} ${ex.toFixed(1)},${ty.toFixed(1)} ${(side === 'L' ? tx + 4 : tx - 4).toFixed(1)},${ty.toFixed(1)}" class="h3-lead"/>`
          + `<text x="${tx}" y="${(ty - 5).toFixed(1)}" text-anchor="${side === 'L' ? 'start' : 'end'}" class="h3-lbl${p.picked ? ' pk' : ''}">${esc(p.text)}</text>`;
      });
    }
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = out;
  }
  function applyExplode(obj, rt) {
    if (!rt.parts) return;
    const k = Number(obj.explode) || 0;
    for (const p of rt.parts) p.m.position.copy(p.base).addScaledVector(p.dir, k * 0.8);
  }

  root.AssimilisHoloMaterials = { HOLO_COLORS, holoColor, holoMats, floorMaterial, addDepthPrepass, sparkles, drawLabels, applyExplode };
})(window);
