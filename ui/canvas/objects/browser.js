/* Live Browser card: shows the PC-Hands Chrome session (screenshots via /api/pc/browser/shot) and lets you steer it. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, { api, esc } = W;
  W.register('browser', {
    label: 'Live Browser',
    defaults: { url: 'https://example.com', session: 'default', fps: 1 },
    mount(obj, body) {
      body.innerHTML = '<form class="lb-bar"><input type="text" class="lb-url" aria-label="Address"><button>Go</button></form><div class="lb-view"><img alt="Live browser view" hidden><p class="wo-hint">Not connected: start PC Hands (Phase 3) or press Go.</p></div>';
      const img = body.querySelector('img'), hint = body.querySelector('.lb-view p'), input = body.querySelector('.lb-url');
      input.value = obj.props.url || '';
      let timer = 0, alive = true, last = '', vis = true, delay = 0;
      const base = () => Math.max(500, 1000 / (obj.props.fps || 1));
      async function poll() {
        if (!alive) return;
        if (!vis || document.hidden) { timer = setTimeout(poll, 1500); return; }   // off-screen or hidden tab: no requests
        try {
          const r = await fetch(`/api/pc/browser/shot?session=${encodeURIComponent(obj.props.session)}&t=${Date.now()}`);
          if (r.status === 404) throw Object.assign(new Error('PC Hands is not running, so there is no browser to show yet.'), { soft: true });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
          const blob = await r.blob(), u = URL.createObjectURL(blob);
          if (last) URL.revokeObjectURL(last); last = u; img.src = u; img.hidden = false; hint.hidden = true; delay = base();
        } catch (e) {
          img.hidden = true; hint.hidden = false; hint.textContent = e.soft ? e.message : 'Browser unavailable: ' + e.message;
          delay = Math.min(30000, (delay || base()) * 2);   // back off while it is down
        }
        if (alive) timer = setTimeout(poll, delay || base());
      }
      body.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api('/api/pc/browser/action', { session: obj.props.session, action: 'goto', url: input.value }); await W.save(obj.id, { props: { url: input.value } }); delay = base(); clearTimeout(timer); poll(); } catch (er) { hint.hidden = false; hint.textContent = er.message; }
      });
      img.addEventListener('click', (e) => {
        const r = img.getBoundingClientRect();
        api('/api/pc/browser/action', { session: obj.props.session, action: 'click', x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }).then(poll).catch(() => {});
      });
      poll();
      return { visible(v) { vis = v; }, dispose() { alive = false; clearTimeout(timer); if (last) URL.revokeObjectURL(last); }, pinpoint(cb) { img.style.cursor = 'crosshair'; img.addEventListener('click', (e) => { const r = img.getBoundingClientRect(); img.style.cursor = ''; cb({ label: 'screen point', x: +((e.clientX - r.left) / r.width).toFixed(3), y: +((e.clientY - r.top) / r.height).toFixed(3) }); }, { once: true }); } };
    },
  });
})(window);
