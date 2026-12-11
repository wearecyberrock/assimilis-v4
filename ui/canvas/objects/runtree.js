/* Run tree: one job, live. Job -> stage -> worker / reviewer / subagent, each node with its account, model, tokens,
 * cost, tool calls, output and check verdict. Follows /api/jobs/{id}/events while on screen; Stop and Correct act on it.
 * A correction becomes a rule tied to its job and stage (and changes the role's own rules the second time). */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, esc = W.esc, api = W.api;
  const money = (c) => (c ? '$' + (c < 0.01 ? c.toFixed(4) : c.toFixed(2)) : '$0');
  const k = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n || 0));
  const ICON = { job: '◆', stage: '▸', worker: '●', reviewer: '✓', subagent: '↳' };
  const ended = (s) => /^(done|blocked|failed)/.test(s || '');
  const tokenQ = () => { try { const t = localStorage.getItem('assimilis-token'); return t ? '?token=' + encodeURIComponent(t) : ''; } catch (_) { return ''; } };

  W.register('runtree', {
    label: 'Run tree',
    defaults: { job: null, role: 'default' },
    mount(obj, body, ctx) {
      body.innerHTML = '<div class="rt-bar"><select class="rt-pick" aria-label="Job"></select><button class="ctl rt-new">+ Job</button><button class="ctl rt-stop" hidden>Stop</button></div>'
        + '<form class="rt-form" hidden><select class="rt-role" aria-label="Role"></select><input type="text" class="rt-goal" placeholder="What should this job do?" aria-label="Goal"><button class="ctl">Run</button></form>'
        + '<div class="rt-sum"></div><div class="rt-tree" role="tree"></div>';
      const $ = (s) => body.querySelector(s);
      const pick = $('.rt-pick'), form = $('.rt-form'), sum = $('.rt-sum'), treeEl = $('.rt-tree'), stopB = $('.rt-stop');
      let es = null, vis = true, data = null, raf = 0;
      const open = new Set();

      async function loadJobs() {
        try {
          const d = await api('/api/jobs');
          pick.innerHTML = '<option value="">' + (d.jobs.length ? 'Pick a job…' : 'No jobs yet') + '</option>'
            + d.jobs.map((j) => `<option value="${esc(j.id)}" ${j.id === obj.props.job ? 'selected' : ''}>${esc(j.goal.slice(0, 48))} · ${esc(j.status.split(':')[0])}</option>`).join('');
        } catch (e) { sum.textContent = e.message; }
      }
      function follow() {
        if (es) { es.close(); es = null; }
        if (!obj.props.job || !vis) return;
        es = new EventSource('/api/jobs/' + encodeURIComponent(obj.props.job) + '/events' + tokenQ());
        es.onmessage = (ev) => { try { data = JSON.parse(ev.data); } catch (_) { return; } if (!raf) raf = requestAnimationFrame(draw); };
        es.addEventListener('end', () => { es.close(); es = null; loadJobs(); });
        es.onerror = () => { if (es) { es.close(); es = null; } };  // one shot; reopened when it scrolls back into view
      }
      function row(n, kids) {
        const v = n.verify ? `<span class="rt-v ${n.verify.status === 'pass' ? 'ok' : 'bad'}" title="${esc(n.verify.why || '')}">${esc(n.verify.status)}</span>` : '';
        const who = n.provider ? `<span class="rt-who">${esc(n.provider)}${n.model ? ' · ' + esc(n.model) : ''}</span>` : '';
        const nums = (n.tokens_in || n.tokens_out || n.cost || n.tools.length)
          ? `<span class="rt-num">${k(n.tokens_in + n.tokens_out)} tok · ${money(n.cost)}${n.tools.length ? ' · ' + n.tools.length + ' tools' : ''}</span>` : '';
        const isOpen = open.has(n.id);
        let detail = '';
        if (isOpen) {
          const tools = n.tools.slice(-12).map((t) => `<li><b>${esc(t.name)}</b> ${esc(String(t.args).slice(0, 90))}</li>`).join('');
          detail = `<div class="rt-detail">${n.reason ? `<p class="rt-why">${esc(n.reason)}</p>` : ''}`
            + (n.verify && n.verify.why ? `<p class="rt-why">check: ${esc(n.verify.why)}</p>` : '')
            + (n.same_provider ? '<p class="rt-why">reviewed on the same provider: no other was available</p>' : '')
            + (n.output ? `<pre>${esc(n.output.slice(0, 1200))}</pre>` : '')
            + (tools ? `<ul class="rt-tools">${tools}</ul>` : '')
            + (n.kind === 'stage' ? `<button class="ctl rt-fix" data-step="${esc(n.label)}">Correct this stage</button>` : '')
            + '</div>';
        }
        return `<li role="treeitem" aria-expanded="${isOpen}" class="rt-n k-${esc(n.kind)} st-${esc(n.status)}"><div class="rt-row" data-id="${esc(n.id)}">`
          + `<i>${ICON[n.kind] || '·'}</i><span class="rt-l">${esc(n.label)}</span>${v}${who}${nums}</div>${detail}`
          + (kids ? `<ul role="group">${kids}</ul>` : '') + '</li>';
      }
      function draw() {
        raf = 0;
        if (!data) { treeEl.innerHTML = obj.props.job ? '<p class="rt-empty">Loading…</p>' : '<p class="rt-empty">Start a job with <b>+ Job</b>, or pick one above.</p>'; sum.textContent = ''; return; }
        const nodes = data.tree.nodes, by = {};
        Object.values(nodes).forEach((n) => { (by[n.parent || ''] = by[n.parent || ''] || []).push(n); });
        Object.values(by).forEach((l) => l.sort((a, b) => a.started - b.started));
        const walk = (n) => row(n, (by[n.id] || []).map(walk).join(''));
        treeEl.innerHTML = data.tree.root && nodes[data.tree.root] ? '<ul>' + walk(nodes[data.tree.root]) + '</ul>' : '<p class="rt-empty">Starting…</p>';
        const t = data.tree.totals || {}, m = data.meter;
        sum.innerHTML = `<b class="rt-status st-${esc(data.status.split(':')[0])}">${esc(data.status)}</b>`
          + `<span>${k(t.tokens)} tok · ${money(t.cost)} · ${t.tool_calls || 0} tools · ${t.nodes || 0} steps</span>`
          + (m && m.budget ? `<span class="rt-budget">budget ${money(m.cost)} / ${money(m.budget.max_cost)}</span>` : '');
        stopB.hidden = ended(data.status);
      }
      async function fetchOnce() {
        if (!obj.props.job) { data = null; draw(); return; }
        try { data = await api('/api/jobs/' + encodeURIComponent(obj.props.job)); } catch (e) { data = null; sum.textContent = e.message; }
        draw();
        if (data && !ended(data.status)) follow();
      }

      pick.addEventListener('change', async () => { open.clear(); await ctx.save({ props: { job: pick.value || null } }); });
      $('.rt-new').addEventListener('click', async () => {
        form.hidden = !form.hidden;
        if (!form.hidden) {
          try { const d = await api('/api/world/roles'); $('.rt-role').innerHTML = d.roles.map((r) => `<option ${r === obj.props.role ? 'selected' : ''}>${esc(r)}</option>`).join(''); } catch (_) { /* the form still works with the default role */ }
          $('.rt-goal').focus();
        }
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const goal = $('.rt-goal').value.trim(); if (!goal) return;
        try {
          const d = await api('/api/jobs', { role: $('.rt-role').value || 'default', goal });
          form.hidden = true; $('.rt-goal').value = '';
          await ctx.save({ props: { job: d.id, role: $('.rt-role').value || 'default' }, title: goal.slice(0, 40) });
        } catch (err) { sum.textContent = err.message; }
      });
      stopB.addEventListener('click', async () => { try { await api('/api/jobs/' + encodeURIComponent(obj.props.job) + '/stop', { reason: 'stopped from the canvas' }); } catch (e) { sum.textContent = e.message; } });
      treeEl.addEventListener('click', async (e) => {
        const fix = e.target.closest('.rt-fix');
        if (fix) {
          const text = prompt('What should be different next time? (becomes a rule for this role)'); if (!text) return;
          try {
            const r = await api('/api/jobs/' + encodeURIComponent(obj.props.job) + '/correct', { step: fix.dataset.step, text });
            sum.insertAdjacentHTML('beforeend', `<span class="rt-ok">${r.promoted ? 'Rule written into the role (second time)' : 'Rule saved for ' + esc(r.role)}</span>`);
          } catch (err) { sum.textContent = err.message; }
          return;
        }
        const r = e.target.closest('.rt-row'); if (!r) return;
        open.has(r.dataset.id) ? open.delete(r.dataset.id) : open.add(r.dataset.id);
        draw();
      });

      loadJobs(); fetchOnce();
      return {
        update() { loadJobs(); fetchOnce(); },
        visible(v) { vis = v; if (!v && es) { es.close(); es = null; } else if (v && !es && data && !ended(data.status)) follow(); },
        dispose() { if (es) es.close(); cancelAnimationFrame(raf); },
      };
    },
  });
})(window);
