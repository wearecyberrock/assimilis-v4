/* Note: plain text the owner (or Assimilis) keeps on the canvas. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld;
  W.register('note', {
    label: 'Note', defaults: { text: '' }, teach: false,
    mount(obj, body, ctx) {
      const t = document.createElement('textarea'); t.className = 'note-text'; t.value = obj.props.text || ''; t.setAttribute('aria-label', 'Note');
      let timer = 0; t.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => ctx.save({ props: { text: t.value } }), 500); });
      body.appendChild(t);
      return { update(o) { if (document.activeElement !== t) t.value = o.props.text || ''; } };
    },
  });
})(window);
