/* External Harness Object: another tool (a studio, an MCP-backed app) connected, never copied in. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, esc = W.esc;
  W.register('external', {
    label: 'External Harness',
    defaults: { name: 'External tool', url: '', mcp: '', tools: [] },
    mount(obj, body) {
      const draw = (o) => {
        const p = o.props, safe = /^https?:\/\//i.test(p.url || '');
        body.innerHTML = `<div class="ex-meta"><b>${esc(p.name)}</b>${p.mcp ? ` <code>MCP: ${esc(p.mcp)}</code>` : ''}${(p.tools || []).length ? `<div class="ex-tools">${p.tools.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}</div>`
          + (safe ? `<iframe class="wo-frame" src="${esc(p.url)}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerpolicy="no-referrer"></iframe>` : '<p class="wo-hint">Set a URL or an MCP server for this harness.</p>');
      };
      draw(obj);
      return { update: draw, pinpoint(cb) { cb({ label: obj.props.name }); } };
    },
  });
})(window);
