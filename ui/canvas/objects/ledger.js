/* Spend: the token and cost ledger on the canvas, grouped by member, account, run or provider (today). Shows what TPU
 * saved (prompt tokens trimmed) and how many loop nudges it gave. Refreshes every 10 s while on screen, never off it. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, esc = W.esc, api = W.api;
  const money = (c) => '$' + (c < 0.01 ? (c || 0).toFixed(4) : c.toFixed(2));
  const k = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n || 0));
  const BY = [['member', 'Member'], ['account', 'Account'], ['run', 'Run'], ['provider', 'Provider']];

  W.register('ledger', {
    label: 'Spend', defaults: { by: 'member' }, teach: false,
    mount(obj, body, ctx) {
      body.innerHTML = `<div class="lg-bar" role="group" aria-label="Group by">${BY.map(([v, l]) => `<button class="ctl lg-by" data-by="${v}">${l}</button>`).join('')}</div>
        <div class="lg-sum" aria-live="polite"></div><table class="lg-tab"><thead><tr><th>${''}</th><th>Calls</th><th>Tokens</th><th>Saved</th><th>Cost</th></tr></thead><tbody></tbody></table>`;
      const sum = body.querySelector('.lg-sum'), rows = body.querySelector('tbody');
      let vis = true, timer = 0, alive = true;
      const marks = () => body.querySelectorAll('.lg-by').forEach((b) => b.classList.toggle('on', b.dataset.by === obj.props.by));
      async function load() {
        clearTimeout(timer);
        if (!alive) return;
        if (vis) {
          try {
            const d = await api('/api/team/ledger?by=' + encodeURIComponent(obj.props.by || 'member'));
            sum.textContent = `Today: ${money(d.cost)} · ${k(d.tokens)} tokens · ${d.calls} calls · TPU saved ${k(d.saved)} tokens`;
            const g = Object.entries(d.groups).sort((a, b) => b[1].cost - a[1].cost || b[1].tokens - a[1].tokens);
            rows.innerHTML = g.length ? g.map(([name, x]) => `<tr><td title="${esc(name)}">${esc(name === 'None' ? '—' : name)}</td><td>${x.calls}</td><td>${k(x.tokens)}</td><td>${k(x.saved)}${x.nudges ? ` <span class="lg-nudge" title="loop nudges">↺${x.nudges}</span>` : ''}</td><td>${money(x.cost)}</td></tr>`).join('')
              : '<tr><td colspan="5" class="lg-empty">No model calls today.</td></tr>';
          } catch (e) { sum.textContent = e.message; }
        }
        timer = setTimeout(load, 10000);
      }
      body.querySelectorAll('.lg-by').forEach((b) => b.addEventListener('click', () => { ctx.save({ props: { by: b.dataset.by } }); obj.props.by = b.dataset.by; marks(); load(); }));
      marks(); load();
      return { update(o) { marks(); }, visible(v) { const was = vis; vis = v; if (v && !was) load(); }, dispose() { alive = false; clearTimeout(timer); } };
    },
  });
})(window);
