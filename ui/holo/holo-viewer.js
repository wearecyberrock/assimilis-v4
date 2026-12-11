/* Holo 3D viewer: the V3 hologram (three.js, bloom, scan, callouts) as a standalone module.
 * AssimilisHolo.mount(stageEl, opts) -> { load(modelOrSpec), set(opts), png(), dispose() }.
 * Meshing runs in ONE shared web worker (holo-models.js doubles as the worker). The worker path is idempotent:
 * every job settles exactly once (answer, error, or 6s timeout), a worker failure fails every waiter once and the next
 * job starts a fresh worker, and an identical spec is meshed once (cache). */
(function (root) {
  'use strict';
  const HM = () => root.AssimilisHoloMaterials;
  const BASE = (document.currentScript && document.currentScript.src.replace(/[^/]*$/, '')) || 'holo/';
  let threePromise = null, modelsPromise = null, worker = null, seq = 0;
  const waiters = new Map(), CACHE = new Map();
  const reduced = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const graphite = () => document.documentElement.dataset.coreTheme === 'graphite';

  const loadThree = () => threePromise || (threePromise = import(BASE + '../vendor/three/holo3d.bundle.min.js'));
  const loadModels = () => modelsPromise || (modelsPromise = root.AssimilisHoloModels ? Promise.resolve(root.AssimilisHoloModels)
    : new Promise((res, rej) => { const s = document.createElement('script'); s.src = BASE + 'holo-models.js'; s.onload = () => res(root.AssimilisHoloModels); s.onerror = () => rej(new Error('holo-models.js failed to load')); document.head.appendChild(s); }));

  function failAll() {
    try { worker && worker.terminate(); } catch (_) { /* already gone */ }
    worker = null;
    const pending = [...waiters.values()];
    waiters.clear();
    pending.forEach((fn) => fn(null, true));
  }
  function meshInWorker(M, s) {
    if (!s || !Array.isArray(s.parts) || !s.parts.length) return Promise.resolve(null);
    const key = JSON.stringify([s.parts, s.detail]);
    if (CACHE.has(key)) return CACHE.get(key);
    const job = new Promise((res) => {
      let settled = false;
      const id = ++seq;
      const done = (val) => { if (settled) return; settled = true; clearTimeout(timer); waiters.delete(id); res(val); };
      const fallback = () => { try { done(M.meshOf(s)); } catch (_) { done(null); } };
      const timer = setTimeout(fallback, 6000);
      try {
        if (!worker) {
          worker = new Worker(BASE + 'holo-models.js');
          worker.onmessage = (e) => { const w = waiters.get(e.data && e.data.id); if (w) w(e.data.error ? null : e.data.mesh, !!e.data.error); };
          worker.onerror = failAll; worker.onmessageerror = failAll;
        }
        waiters.set(id, (mesh, isErr) => (isErr ? fallback() : done(mesh)));
        worker.postMessage({ id, spec: { parts: s.parts, detail: s.detail, _resolved: true } });
      } catch (_) { fallback(); }
    });
    CACHE.set(key, job);
    if (CACHE.size > 12) CACHE.delete(CACHE.keys().next().value);
    return job;
  }

  async function mount(stage, opts) {
    const o = Object.assign({ spin: true, explode: 0, trueColor: false, labels: true, color: 'cyan' }, opts || {});
    const [T, M] = await Promise.all([loadThree(), loadModels()]);
    const H = HM();
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.domElement.className = 'h3-gl';
    stage.insertBefore(renderer.domElement, stage.firstChild);
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(38, 1, 0.01, 200);
    const controls = new T.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.minDistance = 0.4; controls.maxDistance = 30;
    const composer = new T.EffectComposer(renderer);
    composer.addPass(new T.RenderPass(scene, camera));
    const bloom = new T.UnrealBloomPass(new T.Vector2(256, 256), 0.6, 0.45, 0.22);
    composer.addPass(bloom); composer.addPass(new T.OutputPass());
    const rt = { T, camera, alive: true, root: null, extras: [], parts: [], buildSeq: 0, framedFor: '', useBloom: true };
    const state = { model: 'human', spec: null };

    async function rebuild() {
      const mySeq = ++rt.buildSeq;
      const isG = graphite();
      scene.background = new T.Color(isG ? 0x16181d : 0x01050b);
      let s;
      try { s = M.resolve(state.spec || state.model); } catch (_) { s = M.resolve('human'); }
      if (!s || !Array.isArray(s.parts) || !s.parts.length) s = M.resolve('human');
      const mesh = await meshInWorker(M, s);
      if (mySeq !== rt.buildSeq || !rt.alive) return;
      const color = H.holoColor(o, s);
      const mats = H.holoMats(T, renderer, color, !!o.trueColor, isG, s && s.finish);
      if (rt.root) { scene.remove(rt.root); rt.root.traverse((m) => { if (m.geometry) m.geometry.dispose(); }); }
      rt.extras.forEach((m) => { scene.remove(m); if (m.geometry) m.geometry.dispose(); });
      rt.extras = [];
      const holo = !o.trueColor && !isG, wrapper = new T.Group();
      const built = M.build(T, s, mats, mesh);
      wrapper.add(built.group);
      if (built.surface && holo) H.addDepthPrepass(T, built.surface);
      built.group.traverse((m) => { if (m.isMesh && m !== built.surface && m.material === mats.surface && holo) H.addDepthPrepass(T, m); });
      if (built.surface) {
        built.surface.add(new T.LineSegments(new T.EdgesGeometry(built.surface.geometry, 42), mats.line));
        if (holo) wrapper.add(H.sparkles(T, built.surface, color));
      }
      scene.add(wrapper);
      Object.assign(rt, { root: wrapper, spec: s, surface: built.surface, glow: built.glow, labelsList: built.labels, picked: null,
        sway: !!(s.animate && s.animate.sway), useBloom: !isG, polys: built.surface ? Math.round(built.surface.geometry.index.count / 3) : 0 });
      bloom.strength = o.trueColor ? 0.22 : 0.6; bloom.threshold = o.trueColor ? 0.85 : 0.22;
      const box = new T.Box3().setFromObject(wrapper), size = box.getSize(new T.Vector3()), center = box.getCenter(new T.Vector3());
      const footR = Math.max(0.6, Math.hypot(size.x, size.z) * 0.55);
      const floor = new T.Mesh(new T.PlaneGeometry(footR * 2, footR * 2), isG ? new T.MeshBasicMaterial({ color: 0x22262e }) : H.floorMaterial(T, new T.Color(color).lerp(new T.Color(0xffffff), 0.1)));
      floor.rotation.x = -Math.PI / 2; floor.position.y = box.min.y - 0.005;
      if (!(s.floor === false)) { scene.add(floor); rt.extras.push(floor); }
      if (o.trueColor || isG) {
        const lights = [new T.HemisphereLight(0xdfe8ff, 0x1a1410, 0.6), new T.DirectionalLight(0xffffff, 1.6), new T.DirectionalLight(new T.Color(color), 1.2)];
        lights[1].position.set(3, 5, 4); lights[2].position.set(-4, 2, -3);
        lights.forEach((l) => { scene.add(l); rt.extras.push(l); });
      }
      rt.u = { minY: box.min.y, maxY: box.max.y, mats: [mats.surface, ...built.beams.map((b) => b.material), floor.material, ...wrapper.children.filter((c) => c.isPoints).map((c) => c.material)] };
      const key = JSON.stringify([state.model, s.title]);
      if (rt.framedFor !== key) {
        const target = s.target ? new T.Vector3(...s.target) : center, radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
        camera.position.copy(s.camera ? new T.Vector3(...s.camera) : target.clone().add(new T.Vector3(0.62, 0.22, 1).normalize().multiplyScalar(radius * 3.3)));
        controls.target.copy(target); controls.update(); rt.framedFor = key;
      }
      rt.parts = [];
      wrapper.traverse((m) => { if (m.isMesh && m !== rt.surface && m !== floor && !m.userData.prepass) rt.parts.push({ m, base: m.position.clone(), dir: m.position.clone().sub(center).setY(0).normalize() }); });
      H.applyExplode(o, rt);
      stage.dispatchEvent(new CustomEvent('holo-built', { detail: { title: s.title || state.model, polys: rt.polys } }));
    }

    renderer.domElement.addEventListener('pointerdown', (e) => e.stopPropagation());
    renderer.domElement.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    const labels = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    labels.setAttribute('class', 'h3-labels'); stage.appendChild(labels);
    const resize = () => {
      const w = stage.clientWidth || 300, h = stage.clientHeight || 200;
      renderer.setSize(w, h, false); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize); ro.observe(stage); resize();
    let raf = 0; const t0 = performance.now();
    const tick = (t) => {
      if (!rt.alive) return;
      raf = requestAnimationFrame(tick);
      if (rt.paused || document.hidden || !stage.isConnected || stage.clientWidth < 4) return;   // stop drawing when hidden
      const time = (t - t0) / 1000, still = reduced();
      if (rt.root) {
        if (o.spin && !still) rt.root.rotation.y += 0.0035;
        if (rt.sway && !still) rt.root.rotation.y = Math.sin(time * 0.35) * 0.35;
      }
      if (rt.u) {
        const span = rt.u.maxY - rt.u.minY;
        const scan = rt.spec && rt.spec.animate && rt.spec.animate.scan === false ? -99 : rt.u.minY - 0.1 + ((time * 0.22) % 1) * (span + 0.2);
        rt.u.mats.forEach((m) => { if (m.uniforms) { if (m.uniforms.uTime) m.uniforms.uTime.value = time; if (m.uniforms.uScan) m.uniforms.uScan.value = still ? -99 : scan; } });
      }
      controls.update();
      if (rt.useBloom) composer.render(); else renderer.render(scene, camera);
      if (o.labels) H.drawLabels(o, rt, stage); else if (labels.childNodes.length) labels.innerHTML = '';
    };
    raf = requestAnimationFrame(tick);
    const api = {
      async load(modelOrSpec) { if (typeof modelOrSpec === 'string') { state.model = modelOrSpec; state.spec = null; } else { state.model = 'spec'; state.spec = modelOrSpec; } await rebuild(); return rt.polys; },
      async set(patch) { const rebuildNeeded = 'trueColor' in patch || 'color' in patch; Object.assign(o, patch); if ('explode' in patch) H.applyExplode(o, rt); if (rebuildNeeded) await rebuild(); },
      png() { (rt.useBloom ? composer.render() : renderer.render(scene, camera)); return renderer.domElement.toDataURL('image/png'); },
      pause(on) { rt.paused = !!on; },
      models() { return Object.keys(M.BUILTINS); },
      spec() { const { _resolved, ...rest } = rt.spec || {}; return rt.spec ? JSON.parse(JSON.stringify(rest)) : null; },
      dispose() { rt.alive = false; cancelAnimationFrame(raf); ro.disconnect(); renderer.dispose(); renderer.domElement.remove(); labels.remove(); },
      get info() { return { polys: rt.polys, ready: !!rt.root }; },
    };
    await api.load(o.spec || o.model || 'human');
    return api;
  }
  root.AssimilisHolo = { mount, meshInWorker, _workerState: () => ({ worker: !!worker, waiting: waiters.size, cached: CACHE.size }) };
})(window);
