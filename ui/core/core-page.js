/* The Core page: builds the Core layer around assimilis-core.js (the orb, unchanged from V3), feeds it real data from
 * the server, and draws the readouts frame, node cards and top bar. Layout, ids and classes match V3 so core.css
 * (extracted from V3) styles it exactly as before. The voice pills come from core-voice.js; the Apps menu and
 * business-app rings are gone by design. */
(function (root) {
  'use strict';
  const Hud = root.AssimilisCoreHud, Comms = root.AssimilisCoreComms, Voice = root.AssimilisCoreVoice, { api } = root.AssimilisApi;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const THEMES = [['violet', 'Violet'], ['amber', 'Amber'], ['cyan', 'Cyan'], ['graphite', 'Graphite']];
  const P = { view: null, el: null, main: null, graph: null, card: '', hist: { cpu: [], ram: [], spend: [] } };

  function themePref() {
    try { const t = localStorage.getItem('assimilis-core-theme'); if (THEMES.some(([k]) => k === t)) return t; } catch (_) { /* private mode */ }
    const d = document.documentElement.getAttribute('data-default-look');
    return THEMES.some(([k]) => k === d) ? d : 'violet';
  }
  function when(sec) {
    const d = new Date(Number(sec) * 1000);
    return isFinite(d.getTime()) ? d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  }
  const usd = (v) => '$' + (Number(v) || 0).toFixed(Number(v) >= 1 ? 2 : 4);
  const count = (n) => (n < 1000 ? String(n) : n < 1e6 ? (n / 1000).toFixed(1) + 'k' : (n / 1e6).toFixed(1) + 'M');

  function build() {
    const el = document.createElement('div');
    P.el = el;
    el.className = 'core-layer'; el.id = 'awCore'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'The Core');
    el.innerHTML = `<div class="core-stage" id="awCoreStage"></div>
      <div class="core-top">
        <span class="core-title">Assimilis<span>Core</span></span>
        <button type="button" class="core-pill core-stop hidden" id="awCoreStopBtn" title="Stop the agent (Esc)" aria-label="Stop the agent">■ STOP</button>
        ${Voice ? Voice.PILLS : ''}
        <button type="button" class="core-pill" data-card="__system__" title="Show System telemetry inside the Core">System</button>
        <button type="button" class="core-pill" data-card="__account__" title="Show account spend inside the Core">Account</button>
        <button type="button" class="core-pill" id="awCoreDeclutterBtn" title="Declutter open cards">Clean GUI</button>
        <button type="button" class="core-pill" id="awCoreResetBtn" title="Reset overlay positions & shapes">Reset HUD</button>
        <span class="core-themes" role="group" aria-label="Core colour">${THEMES.map(([k, l]) => `<button type="button" data-theme="${k}" title="${l}" aria-label="${l}"><i></i></button>`).join('')}</span>
        <a class="core-exit" href="/canvas.html" title="Open the World canvas" aria-label="Open the World canvas"><span>Canvas</span></a>
      </div>
      <div class="core-frame" id="awCoreFrame" aria-label="Readouts"></div>
      <div class="core-card core-hud-win morph-chamfer hidden" id="awCoreCard" role="dialog" aria-label="Node"></div>
      <div class="core-thread core-hud-win morph-chamfer" id="awCoreThread" aria-live="polite">
        ${Hud.headHtml('core-thread', 'Coordinate Comms // ASSIMILIS')}
        <div class="core-think-strip hidden" id="awCoreThink"><span class="core-think-tag">Thinking</span><span class="core-think-text" id="awCoreThinkText"></span></div>
        <div class="core-msgs" id="awCoreMsgs"></div>
        <form class="core-compose" id="awCoreCompose">
          <button type="button" class="core-cmp-icon" id="coreNewBtn" title="New Core conversation" aria-label="New Core conversation">+</button>
          <textarea id="coreInput" rows="1" placeholder="Type directly to Assimilis Core…" aria-label="Ask Assimilis Core"></textarea>
          <button type="submit" class="core-cmp-send" id="coreSend" title="Send to Core (Enter)" aria-label="Send to Core">➤</button>
        </form>
        ${Hud.HANDLES}
      </div>`;
    document.body.appendChild(el);
    Hud.ctx.setEl(el);
    P.view = root.AssimilisCore.mount(document.getElementById('awCoreStage'), {
      theme: themePref(), eye: false,
      label: 'The Core: every memory and object around the centre. Drag to turn it, scroll to come closer, click a light to open it.',
      onPick: pick, onView: chrome,
    });
    Hud.attach(document.getElementById('awCoreThread'), 'core-thread');
    dockComms(document.getElementById('awCoreThread'));
    wire();
    if (Voice) Voice.mount(P.view, el);
    themeMarks();
    window.addEventListener('resize', anchors);
  }

  /* With no saved layout, Comms docks bottom-right (as the owner keeps it) so the orb stays clear. Dragging or Reset HUD work as before. */
  function dockComms(el) {
    let saved = {};
    try { saved = (JSON.parse(localStorage.getItem('assimilis-core-hud-v1') || '{}') || {})['core-thread'] || {}; } catch (_) { /* private mode */ }
    if (!el || saved.left != null || root.innerWidth < 900) return;
    const w = Math.min(420, root.innerWidth * 0.32), h = Math.min(330, root.innerHeight * 0.46);
    el.classList.add('hud-moved');
    Object.assign(el.style, { position: 'fixed', right: 'auto', bottom: 'auto', transformOrigin: 'top left', width: w + 'px', height: h + 'px',
      left: (root.innerWidth - w - 18) + 'px', top: (root.innerHeight - h - 16) + 'px' });
  }

  function wire() {
    const q = (s) => P.el.querySelector(s);
    P.el.querySelectorAll('[data-card]').forEach((b) => b.addEventListener('click', () => card(b.getAttribute('data-card'))));
    P.el.querySelectorAll('.core-themes [data-theme]').forEach((b) => b.addEventListener('click', () => setTheme(b.getAttribute('data-theme'))));
    q('#awCoreDeclutterBtn').addEventListener('click', () => Hud.declutter('tidy'));
    q('#awCoreResetBtn').addEventListener('click', () => Hud.reset());
    q('#awCoreStopBtn').addEventListener('click', () => Comms.stop());
    q('#awCoreCompose').addEventListener('submit', (e) => { e.preventDefault(); Comms.sendOrStop(); });
    const input = q('#coreInput');
    input.addEventListener('input', () => { Comms.autosize(); Comms.render(); });
    input.addEventListener('keydown', (e) => Comms.key(e));
    q('#coreNewBtn').addEventListener('click', () => Comms.fresh());
    Object.assign(Hud.ctx, { anchors, card, frame, flash: (m) => { const s = document.getElementById('awCoreSay'); if (s) s.textContent = m; } });
    Object.assign(Comms.hooks, { anchors, state: (s) => P.view.setState(s), reading: (ids) => P.view.reading(ids), refresh: () => refresh(true) });
  }

  function setTheme(name) {
    P.view.setTheme(name);
    try { localStorage.setItem('assimilis-core-theme', name); } catch (_) { /* private mode */ }
    themeMarks();
  }
  function themeMarks() {
    const now = P.view.theme();
    P.el.querySelectorAll('.core-themes [data-theme]').forEach((b) => {
      const on = b.getAttribute('data-theme') === now;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    P.el.dataset.theme = now;
    document.documentElement.dataset.coreTheme = now;
  }
  function chrome() {
    const r = document.documentElement;
    if (P.view.zoom() > 1.05) r.dataset.coreChrome = 'on'; else delete r.dataset.coreChrome;
  }

  async function refresh(force) {
    const now = Date.now();
    if (!force && now - (refresh.at || 0) < 15000) return;
    refresh.at = now;
    const [main, graph] = await Promise.all([api('/api/world/main').catch((e) => ({ _error: e.message })), api('/api/world/graph').catch(() => null)]);
    P.main = main;
    if (graph) { P.graph = graph; P.view.setGraph(graph); }
    record();
    frame();
    if (P.card === '__system__' || P.card === '__account__') card(P.card);
    anchors();
  }
  function record() {
    const m = P.main && !P.main._error ? P.main : null, h = m && m.health && !m.health.unavailable ? m.health : null;
    if (!h) return;
    const push = (a, v) => { if (!a.length) a.push(v, v); a.push(v); if (a.length > 18) a.shift(); };
    push(P.hist.cpu, h.cpus ? Math.min(100, Math.round(100 * h.load / h.cpus)) : 0);
    push(P.hist.ram, Math.round(h.memory_pct || 0));
    push(P.hist.spend, m.money ? Number(m.money.today.cost) || 0 : 0);
  }

  function readouts() {
    const m = P.main && !P.main._error ? P.main : null, h = m && m.health && !m.health.unavailable ? m.health : null, out = [];
    if (h && typeof h.load === 'number' && h.cpus) {
      const pct = Math.round(100 * h.load / h.cpus);
      out.push({ k: 'load', label: 'System Load', value: pct + '%', sub: `${h.load.toFixed(2)} (${h.cpus} CPU)${typeof h.memory_pct === 'number' ? ' · RAM ' + Math.round(h.memory_pct) + '%' : ''}`, bar: Math.min(100, pct), card: '__system__' });
    } else out.push({ k: 'load', label: 'System Load', value: '—', sub: m ? 'not reported here' : 'checking…', card: '__system__' });
    const accts = P.graph ? P.graph.rings.brains : [];
    const live = accts.filter((a) => a.state !== 'cooling' && a.state !== 'off').length;
    out.push({ k: 'agents', label: 'AI brains ready', value: String(live), sub: `${accts.length} account${accts.length === 1 ? '' : 's'} in the Brain Pool${accts.length - live ? ' · ' + (accts.length - live) + ' cooling/off' : ''}`, card: '__system__' });
    if (m && m.money) out.push({ k: 'spend', label: 'Account Spend', value: usd(m.money.today.cost), sub: `${count(m.money.today.tokens)} tokens · ${m.money.today.calls} calls today`, card: '__account__' });
    else out.push({ k: 'spend', label: 'Account Spend', value: '—', sub: m ? 'not recorded' : 'checking…', card: '__account__' });
    const facts = m && m.memory ? m.memory.facts : 0;
    out.push({ k: 'memory', label: 'Memories', value: String(facts), sub: 'facts in the vault', card: '__account__' });
    const open = P.graph ? P.graph.rings.promises : [], next = open.find((p) => p.due);
    out.push({ k: 'promises', label: 'Promises', value: String(open.length), sub: next ? `next: ${next.label.slice(0, 28)} · ${when(next.due)}` : open.length ? 'none with a time' : 'say "remind me to…"' });
    return out;
  }
  function frame() {
    const el = document.getElementById('awCoreFrame');
    if (!el) return;
    el.innerHTML = readouts().map((r) => `<div class="core-read core-hud-win morph-chamfer${r.card ? ' clickable' : ''}" data-k="${esc(r.k)}" data-card="${esc(r.card || '')}">
        ${Hud.headHtml('read:' + r.k, r.label)}
        <b class="core-read-v">${esc(r.value)}</b><span class="core-read-sub">${esc(r.sub)}</span>${r.bar != null ? `<i class="core-read-bar" style="--v:${Math.max(0, Math.min(100, r.bar))}%"></i>` : ''}
        ${Hud.HANDLES}</div>`).join('');
    el.querySelectorAll('.core-read').forEach((c) => {
      Hud.attach(c, 'read:' + c.getAttribute('data-k'), { dragAnywhere: true });
      const cid = c.getAttribute('data-card');
      if (cid) c.addEventListener('click', (e) => { if (c._dragMoved || (e.target.closest && e.target.closest('.core-hud-ctrls, [data-hud-res]'))) return; card(cid); });
    });
    anchors();
  }

  /* Where each HUD overlay's hairline starts, so the orb can draw lines to the windows. */
  function anchors() {
    if (!P.view || !P.el) return;
    const stage = document.getElementById('awCoreStage');
    if (!stage) return;
    const box = stage.getBoundingClientRect(), cx = box.width / 2, cy = box.height / 2;
    const list = [...P.el.querySelectorAll('.core-read'), document.getElementById('awCoreCard'), document.getElementById('awCoreThread')]
      .filter((el) => el && !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none')
      .map((el) => {
        const r = el.getBoundingClientRect();
        const b = { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height };
        if (b.width < 28 || b.height < 22) return null;
        const bx = b.left + b.width / 2, by = b.top + b.height / 2, vert = Math.abs(cy - by) > Math.abs(cx - bx) * 1.18;
        return { x: vert ? bx : (cx >= bx ? b.left + b.width : b.left), y: vert ? (cy >= by ? b.top + b.height : b.top) : by, box: b, skip: el.classList.contains('hud-fullscreen') };
      }).filter(Boolean);
    P.view.setAnchors(list);
  }

  function spark(a, color) {
    if (!a.length) return '';
    const max = Math.max(1e-9, ...a), pts = a.map((v, i) => `${(i / (a.length - 1)) * 100},${28 - (v / max) * 26}`).join(' ');
    return `<svg viewBox="0 0 100 30" width="100%" height="30" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="1.5" points="${pts}"/></svg>`;
  }
  function card(id) {
    const el = document.getElementById('awCoreCard');
    if (!el) return;
    P.card = id || '';
    if (!id) { el.classList.add('hidden'); anchors(); return; }
    let title = id, body = '';
    const m = P.main && !P.main._error ? P.main : null;
    if (id === '__system__') {
      const h = m && m.health || {};
      title = 'System';
      body = `<div class="core-card-k">CPU load</div>${spark(P.hist.cpu, 'currentColor')}<div class="core-card-k">RAM</div>${spark(P.hist.ram, 'currentColor')}
        <div class="core-card-i">${esc(h.cpus || '?')} CPUs · disk ${h.disk_pct != null ? Math.round(h.disk_pct) + '%' : '—'}</div>`;
    } else if (id === '__account__') {
      title = 'Account & spend';
      const t = m && m.money ? m.money.today : null;
      body = t ? `<div class="core-card-i">${usd(t.cost)} today · ${count(t.tokens)} tokens · ${t.calls} calls</div>${spark(P.hist.spend, 'currentColor')}` : '<div class="core-card-i">Nothing recorded yet.</div>';
    } else {
      const n = findNode(id);
      title = n ? n.label : id;
      body = n ? `<div class="core-card-k">${esc(n.sub || '')}</div><div class="core-card-i">${esc(n.info || '')}</div>${n.state ? `<div class="core-card-i">state: ${esc(n.state)}</div>` : ''}` : '';
    }
    el.innerHTML = `${Hud.headHtml('core-card', title, '<button type="button" class="core-hud-btn" data-card-close title="Close" aria-label="Close">×</button>')}<div class="core-card-scroll">${body}</div>${Hud.HANDLES}`;
    el.classList.remove('hidden');
    Hud.attach(el, 'core-card');
    el.querySelector('[data-card-close]').addEventListener('click', () => card(''));
    anchors();
  }
  function findNode(id) {
    if (!P.graph) return null;
    for (const ring of Object.values(P.graph.rings)) { const n = ring.find((x) => x.id === id); if (n) return n; }
    return null;
  }
  function pick(n) { if (n && n.id) card(n.id); }

  function mount() {
    build();
    P.view.setGraph({ rings: {}, memories: [], links: [] });
    P.view.start();
    Comms.render();
    frame();
    refresh(true);
    setInterval(() => { if (!document.hidden) refresh(false); }, 15000);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && P.card) card(''); });
    return P;
  }
  root.AssimilisCorePage = { mount, refresh, card, state: P };
})(window);
