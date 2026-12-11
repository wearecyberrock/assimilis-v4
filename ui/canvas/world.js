/* The World canvas: an infinite pan/zoom plane of objects. No wires to hand-connect: objects may carry `provenance`
 * (what produced them), drawn as faint lines you can hide. Object kinds register themselves in AssimilisWorld.kinds. */
(function (root) {
  'use strict';
  const { api } = root.AssimilisApi;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const W = { kinds: {}, objs: new Map(), view: { x: 0, y: 0, zoom: 1 }, live: new Map(), showProv: true, esc, api };
  let host, layer, prov, saveT = 0, io = null;
  /* An object scrolled out of view tells its instance (inst.visible(false)) so a hologram stops rendering and a browser card stops polling. */
  const watchVisibility = () => {
    if (!('IntersectionObserver' in root)) return;
    io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        const l = W.live.get(en.target.dataset.id); if (!l) continue;
        l.visible = en.isIntersecting; if (l.inst.visible) l.inst.visible(en.isIntersecting);
      }
    }, { root: host, rootMargin: '120px' });
  };

  /* kind: { label, mount(obj, body, ctx) -> { update?(obj), dispose?() }, defaults?: props, teach?: bool } */
  W.register = (kind, def) => { W.kinds[kind] = def; };
  const changed = () => { if (W.onChange) W.onChange(W.objs.size); };

  let viewRaf = 0, provRaf = 0;
  const scheduleProv = () => { if (!provRaf) provRaf = requestAnimationFrame(() => { provRaf = 0; drawProvenance(); }); };
  function applyView() {
    if (viewRaf) return;
    viewRaf = requestAnimationFrame(() => { viewRaf = 0; paintView(); });
  }
  function paintView() {
    host.classList.toggle('lod', W.view.zoom < 0.35);   // zoomed far out: titles only, bodies are not drawn
    layer.style.transform = `translate(${W.view.x}px, ${W.view.y}px) scale(${W.view.zoom})`;
    host.style.backgroundPosition = `${W.view.x}px ${W.view.y}px`;
    host.style.backgroundSize = `${32 * W.view.zoom}px ${32 * W.view.zoom}px`;
    clearTimeout(saveT);
    saveT = setTimeout(() => api('/api/world/canvas/view', W.view).catch(() => {}), 600);
    const z = document.getElementById('zoomRead'); if (z) z.textContent = Math.round(W.view.zoom * 100) + '%';
  }

  function drawProvenance() {
    if (!prov) return;
    if (!W.showProv) { prov.innerHTML = ''; return; }
    let out = '';
    for (const o of W.objs.values()) for (const src of o.provenance || []) {
      const s = W.objs.get(src); if (!s) continue;
      const x1 = s.x + s.w / 2, y1 = s.y + s.h / 2, x2 = o.x + o.w / 2, y2 = o.y + o.h / 2, mx = (x1 + x2) / 2;
      out += `<path d="M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}"/><circle cx="${x2}" cy="${y2}" r="3"/>`;
    }
    prov.innerHTML = out;
  }

  function frame(o) {
    const el = document.createElement('section');
    el.className = 'wo'; el.dataset.id = o.id; el.dataset.kind = o.kind;
    el.innerHTML = `<header class="wo-head"><i class="wo-dot"></i><b class="wo-title"></b><span class="wo-kind"></span><span class="wo-owner" title="owner"></span><button class="wo-t" title="Teach this object" aria-expanded="false">Teach</button><button class="wo-btn wo-min" title="Collapse" aria-label="Collapse">−</button><button class="wo-btn wo-max" title="Full screen" aria-label="Full screen">⤢</button><button class="wo-btn wo-x" title="Remove" aria-label="Remove">×</button></header>
      <div class="wo-body"></div><div class="wo-teach"></div><i class="wo-resize"></i>`;
    layer.appendChild(el);
    return el;
  }
  function place(o, el) {
    Object.assign(el.style, { left: o.x + 'px', top: o.y + 'px', width: o.w + 'px', height: o.h + 'px' });
    el.querySelector('.wo-title').textContent = o.title;
    const kl = (W.kinds[o.kind] || {}).label || o.kind, kEl = el.querySelector('.wo-kind'); kEl.textContent = kl; kEl.hidden = kl.toLowerCase() === String(o.title).toLowerCase();
    el.querySelector('.wo-owner').textContent = o.owner;
  }

  function addToDom(o) {
    W.objs.set(o.id, o);
    const el = frame(o); place(o, el);
    const def = W.kinds[o.kind], body = el.querySelector('.wo-body');
    let inst = {};
    try { inst = (def && def.mount(o, body, { el, save: (patch) => save(o.id, patch), world: W })) || {}; }
    catch (e) { body.innerHTML = `<div class="wo-err">${esc(o.kind)} failed to load: ${esc(e.message)}</div>`; }
    W.live.set(o.id, { el, inst });
    if (def && def.teach !== false && root.AssimilisTeaching) root.AssimilisTeaching.attach(o, el.querySelector('.wo-teach'), inst);
    wire(o, el);
    if (io) io.observe(el);
  }
  function wire(o, el) {
    el.querySelector('.wo-min').addEventListener('click', () => el.classList.toggle('min'));
    el.querySelector('.wo-max').addEventListener('click', () => { el.classList.toggle('max'); const l = W.live.get(o.id); if (l && l.inst.resize) setTimeout(() => l.inst.resize(), 30); });
    el.addEventListener('pointerdown', () => { layer.querySelectorAll('.wo.sel').forEach((x) => x !== el && x.classList.remove('sel')); el.classList.add('sel'); });
    const tbtn = el.querySelector('.wo-t');
    tbtn.addEventListener('click', () => { const on = el.classList.toggle('teach-open'); tbtn.setAttribute('aria-expanded', on); tbtn.classList.toggle('on', on); });
    el.querySelector('.wo-x').addEventListener('click', async () => { await api('/api/world/canvas/objects/' + o.id, undefined, 'DELETE'); remove(o.id); });
    el.querySelector('.wo-head').addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.stopPropagation(); el.setPointerCapture(e.pointerId); el.classList.add('drag');
      const sx = e.clientX, sy = e.clientY, ox = o.x, oy = o.y;
      const mv = (m) => { o.x = ox + (m.clientX - sx) / W.view.zoom; o.y = oy + (m.clientY - sy) / W.view.zoom; place(o, el); scheduleProv(); };
      const up = () => { el.classList.remove('drag'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); save(o.id, { x: o.x, y: o.y }); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    });
    el.querySelector('.wo-resize').addEventListener('pointerdown', (e) => {
      e.stopPropagation(); el.setPointerCapture(e.pointerId);
      const sx = e.clientX, sy = e.clientY, ow = o.w, oh = o.h;
      const mv = (m) => { o.w = Math.max(240, ow + (m.clientX - sx) / W.view.zoom); o.h = Math.max(160, oh + (m.clientY - sy) / W.view.zoom); place(o, el); const l = W.live.get(o.id); if (l && l.inst.resize) l.inst.resize(); };
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); save(o.id, { w: o.w, h: o.h }); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    });
    el.addEventListener('wheel', (e) => { if (!e.ctrlKey) e.stopPropagation(); }, { passive: true });  // scroll inside an object, don't zoom the plane
  }

  async function save(id, patch) {
    const o = W.objs.get(id); if (!o) return;
    const fresh = await api('/api/world/canvas/objects/' + id, patch);
    Object.assign(o, fresh);
    const l = W.live.get(id); if (l && l.inst.update) l.inst.update(o);
    return o;
  }
  function remove(id) {
    const l = W.live.get(id); if (l) { if (io) io.unobserve(l.el); if (l.inst.dispose) l.inst.dispose(); l.el.remove(); }
    W.live.delete(id); W.objs.delete(id); scheduleProv(); changed();
  }
  async function add(kind, extra) {
    const c = host.getBoundingClientRect();
    const x = (c.width / 2 - W.view.x) / W.view.zoom - 200, y = (c.height / 2 - W.view.y) / W.view.zoom - 150;
    const def = W.kinds[kind] || {};
    const o = await api('/api/world/canvas/objects', Object.assign({ kind, x: Math.round(x), y: Math.round(y), title: def.label, props: Object.assign({}, def.defaults) }, extra));
    addToDom(o); drawProvenance(); changed(); return o;
  }

  function bindViewport() {
    let drag = null;
    host.addEventListener('pointerdown', (e) => { if (e.target !== host && e.target !== layer) return; drag = { x: e.clientX, y: e.clientY, vx: W.view.x, vy: W.view.y }; host.setPointerCapture(e.pointerId); host.classList.add('pan'); });
    host.addEventListener('pointermove', (e) => { if (!drag) return; W.view.x = drag.vx + e.clientX - drag.x; W.view.y = drag.vy + e.clientY - drag.y; applyView(); });
    host.addEventListener('pointerup', () => { drag = null; host.classList.remove('pan'); });
    host.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = host.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const z0 = W.view.zoom, z1 = Math.max(0.1, Math.min(4, z0 * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))));
      W.view.x = mx - (mx - W.view.x) * (z1 / z0); W.view.y = my - (my - W.view.y) * (z1 / z0); W.view.zoom = z1; applyView();
    }, { passive: false });
  }

  W.mount = async function (hostEl) {
    host = hostEl;
    host.innerHTML = '<div class="world-layer" id="worldLayer"><svg class="world-prov" id="worldProv"></svg></div>';
    layer = host.querySelector('#worldLayer'); prov = host.querySelector('#worldProv');
    watchVisibility();
    bindViewport();
    const doc = await api('/api/world/canvas');
    W.view = Object.assign({ x: 0, y: 0, zoom: 1 }, doc.view);
    applyView();
    doc.objects.forEach(addToDom);
    drawProvenance(); changed();
    return W;
  };
  /* Fit: zoom and pan so every object is on screen. */
  W.fit = () => {
    const list = [...W.objs.values()]; if (!list.length) return W.resetView();
    const x0 = Math.min(...list.map((o) => o.x)), y0 = Math.min(...list.map((o) => o.y));
    const x1 = Math.max(...list.map((o) => o.x + o.w)), y1 = Math.max(...list.map((o) => o.y + o.h));
    const r = host.getBoundingClientRect(), pad = 48;
    const z = Math.max(0.1, Math.min(1.5, Math.min((r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0))));
    W.view = { zoom: z, x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z };
    applyView();
  };
  /* Tidy: lay objects out in rows with no overlap, keeping their order (top to bottom, then left to right). */
  W.tidy = async () => {
    const list = [...W.objs.values()].sort((a, b) => a.y - b.y || a.x - b.x), gap = 24, rowW = 1800;
    let x = 0, y = 0, rowH = 0;
    for (const o of list) {
      if (x && x + o.w > rowW) { x = 0; y += rowH + gap; rowH = 0; }
      o.x = x; o.y = y; x += o.w + gap; rowH = Math.max(rowH, o.h);
      const l = W.live.get(o.id); if (l) place(o, l.el);
    }
    scheduleProv();
    await Promise.all(list.map((o) => api('/api/world/canvas/objects/' + o.id, { x: o.x, y: o.y }).catch(() => {})));
    W.fit();
  };
  W.add = add; W.save = save; W.remove = remove; W.drawProvenance = scheduleProv;
  W.toggleProvenance = () => { W.showProv = !W.showProv; drawProvenance(); return W.showProv; };
  W.resetView = () => { W.view = { x: 0, y: 0, zoom: 1 }; applyView(); };
  root.AssimilisWorld = W;
})(window);
