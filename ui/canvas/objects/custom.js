/* Custom AI-Built Object: HTML the agent wrote, run in a sandbox with no access to Assimilis, the vault or its keys. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld;
  W.register('custom', {
    label: 'Custom Object',
    defaults: { html: '<p style="font-family:system-ui;padding:16px">Ask Assimilis to build something here.</p>' },
    mount(obj, body) {
      const f = document.createElement('iframe');
      f.className = 'wo-frame'; f.setAttribute('sandbox', 'allow-scripts'); f.setAttribute('referrerpolicy', 'no-referrer');
      f.srcdoc = obj.props.html || '';
      body.appendChild(f);
      return { update(o) { if (f.srcdoc !== o.props.html) f.srcdoc = o.props.html || ''; }, pinpoint(cb) { cb({ label: 'whole object' }); } };
    },
  });
})(window);
