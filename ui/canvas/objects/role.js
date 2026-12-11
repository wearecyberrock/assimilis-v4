/* Role-Folder Inspector: read a role folder (AGENTS.md map, _system voice/rules/tools, stages) and the rules taught to it. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, { api, esc } = W;
  W.register('role', {
    label: 'Role Folder',
    defaults: { role: 'default' },
    teach: false,
    mount(obj, body, ctx) {
      body.innerHTML = '<div class="rf-bar"><select class="rf-pick" aria-label="Role"></select></div><div class="rf-tabs"></div><pre class="rf-text"></pre>';
      const pick = body.querySelector('.rf-pick'), tabs = body.querySelector('.rf-tabs'), text = body.querySelector('.rf-text');
      let data = null, tab = 'map';
      const show = () => {
        if (!data) return;
        const rules = data.taught.map((r) => `- ${r.rule}  (by ${r.owner})`).join('\n') || '(nothing taught yet)';
        const st = (data.stages || []).map((s) => `## ${s.name}\nInput: ${s.input}\nDo: ${s.do}\nOutput: ${s.output}\nCheck: ${s.check}`).join('\n\n') || '(one step)';
        const map = { map: data.role, voice: data.opinion, rules: (data.rules || '') + '\n\nTaught rules:\n' + rules, tools: JSON.stringify(data.tools, null, 2), stages: st };
        tabs.innerHTML = ['map', 'voice', 'rules', 'stages', 'tools'].map((t) => `<button class="${t === tab ? 'on' : ''}" data-t="${t}">${t.toUpperCase()}</button>`).join('');
        tabs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.t; show(); }));
        text.textContent = map[tab] || '(empty)';
      };
      async function load(name) {
        const [r, rules] = await Promise.all([api('/api/world/roles/' + encodeURIComponent(name)), api('/api/memory/rules?scope=' + encodeURIComponent(name))]);
        data = Object.assign(r, { taught: rules.rules }); show();
      }
      api('/api/world/roles').then((d) => { pick.innerHTML = d.roles.map((r) => `<option ${r === obj.props.role ? 'selected' : ''}>${esc(r)}</option>`).join(''); return load(pick.value || obj.props.role); }).catch((e) => { text.textContent = e.message; });
      pick.addEventListener('change', () => { load(pick.value); ctx.save({ props: { role: pick.value } }); });
      return { update() { load(pick.value || obj.props.role).catch(() => {}); } };
    },
  });
})(window);
