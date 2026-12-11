/* Hologram object: the native HOLO viewer (three.js WebGL) with Spin, Explode, True Colour, Labels, .PNG and Save.
 * Specs saved here land in data/addons/<id>/spec.json and appear in the model list of every hologram object. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, { api, esc } = W;
  W.register('hologram', {
    label: 'Hologram',
    defaults: { model: 'human', spec: null, color: 'cyan', spin: true, explode: 0, trueColor: false, labels: true },
    mount(obj, body, ctx) {
      body.innerHTML = `<div class="h3-bar"><select class="h3-model" aria-label="Model"></select>
        <button data-k="spin" class="on" title="Spin">Spin</button>
        <label class="h3-ex" title="Explode"><span>Explode</span><input type="range" min="0" max="1" step="0.05" value="0"></label>
        <button data-k="trueColor" title="True colour">True Colour</button><button data-k="labels" class="on" title="Callout labels">Labels</button>
        <button data-k="png" title="Export image">.PNG</button><button data-k="save" title="Save as an add-on hologram">Save</button><span class="h3-read"></span></div>
        <div class="h3-stage"><div class="h3-msg">Building hologram…</div></div>`;
      const stage = body.querySelector('.h3-stage'), sel = body.querySelector('.h3-model'), msg = body.querySelector('.h3-msg'), read = body.querySelector('.h3-read');
      let viewer = null, alive = true;
      stage.addEventListener('holo-built', (e) => { msg.hidden = true; read.textContent = `${(e.detail.polys || 0).toLocaleString()} POLYS`; });
      const p = obj.props;
      (async () => {
        try {
          const specs = (await api('/api/world/holo/specs')).specs;
          viewer = await root.AssimilisHolo.mount(stage, p);
          if (!alive) return viewer.dispose();
          sel.innerHTML = viewer.models().map((m) => `<option ${m === p.model ? 'selected' : ''}>${esc(m)}</option>`).join('')
            + specs.map((s) => `<option value="spec:${esc(s.id)}">★ ${esc(s.id)}</option>`).join('');
          sel.addEventListener('change', async () => {
            const v = sel.value;
            if (v.startsWith('spec:')) { const s = specs.find((x) => 'spec:' + x.id === v); await viewer.load(s.spec); ctx.save({ props: { model: 'spec', spec: s.spec } }); }
            else { await viewer.load(v); ctx.save({ props: { model: v, spec: null } }); }
          });
        } catch (e) { msg.hidden = false; msg.textContent = 'Hologram unavailable: ' + e.message; }
      })();
      body.querySelectorAll('.h3-bar button').forEach((b) => b.addEventListener('click', async () => {
        const k = b.dataset.k; if (!viewer) return;
        if (k === 'png') { const a = document.createElement('a'); a.href = viewer.png(); a.download = (p.model || 'hologram') + '.png'; a.click(); return; }
        if (k === 'save') {
          const id = prompt('Name for this hologram (letters, numbers, dashes)', obj.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')); if (!id) return;
          const spec = (viewer.spec && viewer.spec()) || p.spec; if (!spec) { msg.hidden = false; msg.textContent = 'Only custom specs can be saved'; return; }
          await api('/api/world/holo/specs', { id, spec }); return;
        }
        p[k] = !p[k]; b.classList.toggle('on', p[k]); await viewer.set({ [k]: p[k] }); ctx.save({ props: { [k]: p[k] } });
      }));
      body.querySelector('.h3-ex input').addEventListener('input', (e) => { p.explode = Number(e.target.value); if (viewer) viewer.set({ explode: p.explode }); });
      return { visible(v) { if (viewer) viewer.pause(!v); }, dispose() { alive = false; if (viewer) viewer.dispose(); }, pinpoint(cb) { cb({ label: 'whole hologram' }); } };
    },
  });
})(window);
