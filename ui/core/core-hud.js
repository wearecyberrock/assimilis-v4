/* The Core's HUD windows: drag, resize, scale, shape morph, double-click fullscreen, declutter, reset.
 * Taken verbatim from Assimilis V3 (assimilis-notes.js, "Unified Morphable Core HUD Engine"); only the wrapper below
 * changed, so it no longer depends on the old monolith. The page hooks in through AssimilisCoreHud.ctx. */
(function (root) {
  'use strict';
  let coreEl = null;
  const ctx = {
    setEl(el) { coreEl = el; },
    anchors() {}, card() {}, frame() {}, flash() {},
  };
  const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const coreAnchors = () => ctx.anchors();
  const coreCard = (id) => ctx.card(id);
  const coreFrame = () => ctx.frame();
  const flashCommandHint = (m) => ctx.flash(m);
  const CORE_HUD_KEY = 'assimilis-core-hud-v1';
  const CORE_MORPHS = ['chamfer', 'stepped', 'glass', 'pill', 'chart', 'minimal'];
  const CORE_HUD_HANDLES = '<span class="hud-resize-se" data-hud-res="se" title="Resize"></span><span class="hud-resize-e" data-hud-res="e"></span><span class="hud-resize-s" data-hud-res="s"></span>';
  let coreHudState = {};
  try { coreHudState = JSON.parse(localStorage.getItem(CORE_HUD_KEY) || '{}') || {}; } catch (_) { coreHudState = {}; }

  function saveCoreHud() {
    try { localStorage.setItem(CORE_HUD_KEY, JSON.stringify(coreHudState)); } catch (_) {}
  }
  function coreHudHeadHtml(hudId, label, extraCtrl) {
    return `<div class="core-hud-head" data-hud-drag="${escHtml(hudId)}" title="Drag to move · Double-click to expand">
      <span class="core-hud-label"><i></i><span>${escHtml(label)}</span></span>
      <span class="core-hud-ctrls">
        <button type="button" class="core-hud-btn" data-hud-scale="-0.1" title="Scale down" aria-label="Scale down">−</button>
        <button type="button" class="core-hud-btn" data-hud-scale="0.1" title="Scale up" aria-label="Scale up">+</button>
        <button type="button" class="core-hud-btn" data-hud-morph="${escHtml(hudId)}" title="Morph shape" aria-label="Morph shape">◇</button>
        <button type="button" class="core-hud-btn" data-hud-full="${escHtml(hudId)}" title="Expand fullscreen (Double-click)" aria-label="Fullscreen">⤢</button>
        ${extraCtrl || ''}
      </span>
    </div>`;
  }
  function coreHudApply(el, hudId) {
    if (!el || !hudId) return;
    const st = coreHudState[hudId] || {};
    el.classList.add('core-hud-win');
    CORE_MORPHS.forEach((m) => el.classList.remove('morph-' + m));
    const morph = CORE_MORPHS.includes(st.morph) ? st.morph : 'chamfer';
    el.classList.add('morph-' + morph);
    el.style.setProperty('--hud-scale', String(st.scale || 1));
    if (st.left != null && st.top != null && typeof window !== 'undefined') {
      el.classList.add('hud-moved');
      el.style.position = 'fixed';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.transformOrigin = 'top left';
      el.style.left = Math.max(6, Math.min(window.innerWidth - 100, Number(st.left) || 0)) + 'px';
      el.style.top = Math.max(48, Math.min(window.innerHeight - 80, Number(st.top) || 0)) + 'px';
    }
    if (st.width != null) el.style.width = Math.max(140, Number(st.width) || 140) + 'px';
    if (st.height != null) el.style.height = Math.max(70, Number(st.height) || 70) + 'px';
  }
  function coreHudToggleFull(el, hudId) {
    if (!el) return false;
    const next = !el.classList.contains('hud-fullscreen');
    if (next && typeof document !== 'undefined') {
      document.querySelectorAll('.core-hud-win.hud-fullscreen').forEach((n) => n.classList.remove('hud-fullscreen'));
    }
    el.classList.toggle('hud-fullscreen', next);
    if (typeof window !== 'undefined' && window.Roamie && window.Roamie.sfx) {
      window.Roamie.sfx.play(next ? 'expand' : 'pop');
    }
    coreAnchors();
    return next;
  }
  function coreHudAttach(el, hudId, opts) {
    if (!el || !hudId) return;
    coreHudApply(el, hudId);
    if (el._hudBound === hudId) return;
    el._hudBound = hudId;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const dragSel = (opts && opts.dragSelector) || '[data-hud-drag]';

    el.addEventListener('click', (e) => {
      const sBtn = e.target && e.target.closest ? e.target.closest('[data-hud-scale]') : null;
      if (sBtn && el.contains(sBtn)) {
        e.stopPropagation();
        const d = Number(sBtn.getAttribute('data-hud-scale')) || 0;
        const st = (coreHudState[hudId] = Object.assign({}, coreHudState[hudId]));
        st.scale = Number(clamp((st.scale || 1) + d, 0.72, 1.45).toFixed(2));
        saveCoreHud();
        coreHudApply(el, hudId);
        coreAnchors();
        return;
      }
      const mBtn = e.target && e.target.closest ? e.target.closest('[data-hud-morph]') : null;
      if (mBtn && el.contains(mBtn)) {
        e.stopPropagation();
        const st = (coreHudState[hudId] = Object.assign({}, coreHudState[hudId]));
        const cur = CORE_MORPHS.indexOf(st.morph || 'chamfer');
        st.morph = CORE_MORPHS[(cur + 1) % CORE_MORPHS.length];
        saveCoreHud();
        coreHudApply(el, hudId);
        if (typeof window !== 'undefined' && window.Roamie && window.Roamie.sfx) window.Roamie.sfx.play('pop');
        coreAnchors();
        return;
      }
      const fBtn = e.target && e.target.closest ? e.target.closest('[data-hud-full]') : null;
      if (fBtn && el.contains(fBtn)) {
        e.stopPropagation();
        coreHudToggleFull(el, hudId);
      }
    });

    const dragTarget = (opts && opts.dragAnywhere) ? el : (el.querySelector(dragSel) || el);
    if (dragTarget && !dragTarget._hudDragBound) {
      dragTarget._hudDragBound = true;
      dragTarget.addEventListener('dblclick', (e) => {
        if (e.target && e.target.closest && e.target.closest('button, input, textarea, select, a, .core-msgs, .core-card-scroll, .aw-cmd-log')) return;
        e.preventDefault();
        e.stopPropagation();
        coreHudToggleFull(el, hudId);
      });
      dragTarget.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target && e.target.closest && e.target.closest('button, input, textarea, select, a, [data-hud-res]')) return;
        if (!(opts && opts.dragAnywhere) && !(e.target && e.target.closest && e.target.closest(dragSel))) return;
        const sx = e.clientX, sy = e.clientY;
        const r = el.getBoundingClientRect();
        const sc = Number((coreHudState[hudId] || {}).scale) || 1;
        const uw = el.offsetWidth || (r.width / sc);
        let moved = false;
        el._dragMoved = false;
        const ox = sx - r.left, oy = sy - r.top;

        const onMove = (ev) => {
          const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
          if (!moved && dist < 5) return;
          if (!moved) {
            moved = true;
            el._dragMoved = true;
            if (el.classList.contains('hud-fullscreen')) el.classList.remove('hud-fullscreen');
            el.classList.add('hud-moved', 'hud-dragging');
            el.style.position = 'fixed';
            el.style.right = 'auto';
            el.style.bottom = 'auto';
            el.style.transformOrigin = 'top left';
            el.style.width = Math.round(uw) + 'px';
          }
          const nx = clamp(ev.clientX - ox, 6, Math.max(6, window.innerWidth - Math.min(r.width, 160) - 6));
          const ny = clamp(ev.clientY - oy, 48, Math.max(48, window.innerHeight - 76));
          el.style.left = Math.round(nx) + 'px';
          el.style.top = Math.round(ny) + 'px';
          coreAnchors();
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          el.classList.remove('hud-dragging');
          if (moved) {
            const rr = el.getBoundingClientRect();
            coreHudState[hudId] = Object.assign({}, coreHudState[hudId], { left: Math.round(rr.left), top: Math.round(rr.top) });
            saveCoreHud();
            coreAnchors();
            setTimeout(() => { el._dragMoved = false; }, 40);
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    }

    el.addEventListener('pointerdown', (e) => {
      const rh = e.target && e.target.closest ? e.target.closest('[data-hud-res]') : null;
      if (!rh || !el.contains(rh)) return;
      e.preventDefault();
      e.stopPropagation();
      const mode = rh.getAttribute('data-hud-res') || 'se';
      const sx = e.clientX, sy = e.clientY;
      const r = el.getBoundingClientRect();
      const sc = Number((coreHudState[hudId] || {}).scale) || 1;
      const uw = el.offsetWidth || (r.width / sc);
      const uh = el.offsetHeight || (r.height / sc);
      if (el.classList.contains('hud-fullscreen')) el.classList.remove('hud-fullscreen');
      el.classList.add('hud-moved', 'hud-dragging');
      el.style.position = 'fixed';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.transformOrigin = 'top left';
      el.style.left = Math.round(r.left) + 'px';
      el.style.top = Math.round(r.top) + 'px';

      const onMove = (ev) => {
        const dx = (ev.clientX - sx) / sc, dy = (ev.clientY - sy) / sc;
        if (mode === 'se' || mode === 'e') {
          const nw = clamp(uw + dx, 148, Math.max(240, (window.innerWidth - r.left - 12) / sc));
          el.style.width = Math.round(nw) + 'px';
        }
        if (mode === 'se' || mode === 's') {
          const nh = clamp(uh + dy, 74, Math.max(160, (window.innerHeight - r.top - 78) / sc));
          el.style.height = Math.round(nh) + 'px';
        }
        coreAnchors();
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        el.classList.remove('hud-dragging');
        const rr = el.getBoundingClientRect();
        const fw = el.offsetWidth || Math.round(rr.width / sc);
        const fh = el.offsetHeight || Math.round(rr.height / sc);
        coreHudState[hudId] = Object.assign({}, coreHudState[hudId], {
          left: Math.round(rr.left), top: Math.round(rr.top),
          width: Math.round(fw), height: Math.round(fh),
        });
        saveCoreHud();
        coreAnchors();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }
  function corePlaceSmart(el, hudId) {
    if (!el || !hudId || typeof window === 'undefined') return;
    if (coreHudState[hudId] && coreHudState[hudId].left != null) return;
    if (el.classList.contains('hud-moved') || el.classList.contains('hud-fullscreen')) return;
    el.style.removeProperty('position');
    el.style.removeProperty('left');
    el.style.removeProperty('right');
    el.style.removeProperty('top');
    el.style.removeProperty('bottom');
    const W = window.innerWidth || 1280, H = window.innerHeight || 800;
    const r = el.getBoundingClientRect();
    const cw = Math.max(240, el.offsetWidth || 0, r.width || 0);
    const ch = Math.max(140, el.offsetHeight || 0, r.height || 0);
    const obstacles = [];
    let minTop = 58;
    let maxBottom = H - 84;
    const topBarEl = document.querySelector('.core-top');
    if (topBarEl) {
      const tb = topBarEl.getBoundingClientRect();
      if (tb.height > 0) minTop = Math.max(58, Math.round(tb.bottom + 8));
    }
    const cmdBarEl = document.getElementById('worldCommand');
    if (cmdBarEl && !cmdBarEl.classList.contains('hidden')) {
      const cb = cmdBarEl.getBoundingClientRect();
      if (cb.height > 0 && cb.top > H * 0.5) maxBottom = Math.min(maxBottom, Math.round(cb.top - 10));
    }
    document.querySelectorAll('.core-read, #awCoreThread, #awReminders, .core-top, #awCoreSay.hud-visible, .aw-roamie-dock:not(.hidden), .rec-dock:not(.hidden)').forEach((n) => {
      if (!n || n === el || n.classList.contains('hidden')) return;
      const b = n.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) obstacles.push({ l: b.left - 8, t: b.top - 8, r: b.right + 8, b: b.bottom + 8 });
    });
    const coreRad = Math.min(W, H) * 0.21;
    obstacles.push({ l: W / 2 - coreRad, t: H / 2 - coreRad, r: W / 2 + coreRad, b: H / 2 + coreRad });
    const score = (x, y) => {
      const box = { l: x, t: y, r: x + cw, b: y + ch };
      if (box.l < 8 || box.t < minTop || box.r > W - 8 || box.b > maxBottom) return 1e9;
      let hit = 0;
      for (const o of obstacles) {
        const ow = Math.max(0, Math.min(box.r, o.r) - Math.max(box.l, o.l));
        const oh = Math.max(0, Math.min(box.b, o.b) - Math.max(box.t, o.t));
        hit += ow * oh;
      }
      return hit;
    };
    const rightX = Math.max(12, W - cw - 20);
    const candidates = [
      [rightX, Math.max(minTop, Math.round(H * 0.20) + 190)],
      [rightX, minTop + 4],
      [20, Math.max(minTop, Math.round(H * 0.20) + 278)],
      [20, minTop + 4],
      [rightX, Math.max(minTop, maxBottom - ch - 10)],
      [20, Math.max(minTop, maxBottom - ch - 10)],
    ];
    let best = candidates[0], bestS = score(best[0], best[1]);
    for (let i = 1; i < candidates.length; i++) {
      const s = score(candidates[i][0], candidates[i][1]);
      if (s < bestS) { bestS = s; best = candidates[i]; }
    }
    const curRightEdge = r.left + cw;
    const curOffscreen = r.left < 8 || curRightEdge > W - 8 || r.top < minTop || r.top + ch > maxBottom;
    if (curOffscreen || bestS < score(r.left, r.top)) {
      el.style.position = 'fixed';
      el.style.bottom = 'auto';
      if (best[0] === rightX) {
        el.style.left = 'auto';
        el.style.right = '20px';
      } else {
        el.style.right = 'auto';
        el.style.left = Math.round(Math.max(12, Math.min(W - cw - 16, best[0]))) + 'px';
      }
      el.style.top = Math.round(Math.max(minTop, Math.min(maxBottom - ch, best[1]))) + 'px';
    }
  }
  function coreDeclutter(mode) {
    const m = String(mode || 'tidy').toLowerCase();
    if (m === 'clear_ink' || m === 'clear') {
      if (typeof window !== 'undefined' && window.Roamie && window.Roamie.ink) window.Roamie.ink.clear({ all: true, stop: true });
      coreAnchors();
      flashCommandHint('Ink cleared');
      return 'Ink cleared';
    }
    if (m === 'zen') {
      const next = coreEl ? coreEl.classList.toggle('zen-mode') : false;
      if (next) {
        coreCard('');
        if (typeof window !== 'undefined' && window.Roamie && window.Roamie.panel) window.Roamie.panel.close();
        if (typeof window !== 'undefined' && window.Roamie && window.Roamie.ink) window.Roamie.ink.clear({ all: true, stop: true });
      }
      coreAnchors();
      flashCommandHint(next ? 'Zen mode enabled' : 'Zen mode off');
      return next ? 'Zen mode enabled' : 'Zen mode off';
    }
    if (m === 'reset') {
      coreHudReset();
      if (coreEl) coreEl.classList.remove('zen-mode');
      if (typeof window !== 'undefined' && window.Roamie && window.Roamie.ink) window.Roamie.ink.clear({ all: true, stop: true });
      if (typeof window !== 'undefined' && window.Roamie && window.Roamie.panel) window.Roamie.panel.close();
      coreAnchors();
      return 'GUI & HUD reset';
    }
    if (coreEl) coreEl.classList.remove('zen-mode');
    coreCard('');
    const say = typeof document !== 'undefined' && document.getElementById('awCoreSay');
    if (say) { say.textContent = ''; say.classList.remove('hud-visible'); }
    if (typeof window !== 'undefined' && window.Roamie && window.Roamie.panel) window.Roamie.panel.close();
    if (typeof window !== 'undefined' && window.Roamie && window.Roamie.ink) window.Roamie.ink.clear({ all: true, stop: true });
    if (typeof window !== 'undefined' && window.Roamie && window.Roamie.sfx) window.Roamie.sfx.play('poof');
    coreAnchors();
    flashCommandHint('GUI decluttered');
    return 'GUI decluttered';
  }
  function coreHudReset() {
    coreHudState = {};
    try { localStorage.removeItem(CORE_HUD_KEY); } catch (_) {}
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.core-hud-win').forEach((el) => {
        el.classList.remove('hud-moved', 'hud-fullscreen', ...CORE_MORPHS.map((m) => 'morph-' + m));
        el.classList.add('morph-chamfer');
        el.style.removeProperty('position');
        el.style.removeProperty('left');
        el.style.removeProperty('top');
        el.style.removeProperty('right');
        el.style.removeProperty('bottom');
        el.style.removeProperty('width');
        el.style.removeProperty('height');
        el.style.removeProperty('transform-origin');
        el.style.setProperty('--hud-scale', '1');
      });
    }
    coreFrame();
    coreAnchors();
    flashCommandHint('HUD layout reset');
  }


  root.AssimilisCoreHud = {
    ctx, MORPHS: CORE_MORPHS, HANDLES: CORE_HUD_HANDLES, headHtml: coreHudHeadHtml, attach: coreHudAttach,
    apply: coreHudApply, toggleFull: coreHudToggleFull, place: corePlaceSmart, declutter: coreDeclutter, reset: coreHudReset,
  };
})(typeof window !== 'undefined' ? window : globalThis);
