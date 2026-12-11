/* Variation Grid: N variations of something, virtualised so 100+ items stay smooth (only visible cells exist). */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, esc = W.esc;
  const CELL_H = 112, GAP = 8, MIN_W = 170;
  W.register('grid', {
    label: 'Variation Grid',
    defaults: { items: [], columns: 0, role: 'default' },
    mount(obj, body, ctx) {
      body.innerHTML = '<div class="vg-bar"><span class="vg-count"></span><button class="vg-gen" title="Generate variations">+ Generate</button></div><div class="vg-scroll"><div class="vg-spacer"></div></div>';
      const scroll = body.querySelector('.vg-scroll'), spacer = body.querySelector('.vg-spacer'), count = body.querySelector('.vg-count');
      let cols = 1, raf = 0, pinCb = null, picked = null;
      const items = () => obj.props.items || [];
      function layout() {
        const w = scroll.clientWidth || 400;
        cols = obj.props.columns || Math.max(1, Math.floor((w + GAP) / (MIN_W + GAP)));
        spacer.style.height = Math.ceil(items().length / cols) * (CELL_H + GAP) + 'px';
        count.innerHTML = '<b>' + items().length + '</b> variations';
        draw();
      }
      function draw() {
        raf = 0;
        const top = scroll.scrollTop, h = scroll.clientHeight || 300, rowH = CELL_H + GAP;
        const r0 = Math.max(0, Math.floor(top / rowH) - 1), r1 = Math.ceil((top + h) / rowH) + 1;
        const cw = ((scroll.clientWidth || 400) - GAP * (cols - 1)) / cols;
        let out = '';
        for (let r = r0; r <= r1; r++) for (let c = 0; c < cols; c++) {
          const i = r * cols + c, it = items()[i];
          if (!it) continue;
          out += `<div class="vg-cell${picked === it.id ? ' picked' : ''} st-${esc(it.status || 'new')}" data-i="${i}" style="left:${c * (cw + GAP)}px;top:${r * rowH}px;width:${cw}px;height:${CELL_H}px"><b>${esc(it.id)}</b><p>${esc(String(it.content || '').slice(0, 160))}</p></div>`;
        }
        spacer.querySelectorAll('.vg-cell').forEach((n) => n.remove());
        spacer.insertAdjacentHTML('beforeend', out);
      }
      scroll.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(draw); }, { passive: true });
      scroll.addEventListener('click', (e) => {
        const cell = e.target.closest('.vg-cell'); if (!cell) return;
        const it = items()[Number(cell.dataset.i)]; picked = it.id; draw();
        if (pinCb) { const cb = pinCb; pinCb = null; cb({ item: it.id, label: 'variation ' + it.id }); }
      });
      body.querySelector('.vg-gen').addEventListener('click', async () => {
        const n = Number(prompt('How many variations?', '12')) || 0; if (!n) return;
        const cur = items().length, add = Array.from({ length: n }, (_, k) => ({ id: 'v' + (cur + k + 1), content: 'Variation ' + (cur + k + 1) + ' (empty: re-run to fill)', status: 'new' }));
        await ctx.save({ props: { items: items().concat(add) } });
      });
      new ResizeObserver(layout).observe(scroll);
      layout();
      return { update() { layout(); }, resize: layout, pinpoint(cb) { pinCb = cb; } };
    },
  });
})(window);
