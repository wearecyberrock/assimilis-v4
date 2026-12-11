/* World page glue: the add menu, the toolbar, the Core colour dots (shared with the Core through localStorage) and the
 * live mini Core in the corner, which links back to the Core and pauses when the tab is hidden. */
(function (root) {
  'use strict';
  const W = root.AssimilisWorld, { api } = root.AssimilisApi;
  const THEMES = ['violet', 'amber', 'cyan', 'graphite'];
  const $ = (id) => document.getElementById(id);
  let mini = null;

  const pref = () => { try { const t = localStorage.getItem('assimilis-core-theme'); return THEMES.includes(t) ? t : 'violet'; } catch (_) { return 'violet'; } };
  function setTheme(t) {
    document.body.dataset.theme = t; document.documentElement.dataset.coreTheme = t;
    try { localStorage.setItem('assimilis-core-theme', t); } catch (_) { /* private mode */ }
    document.querySelectorAll('.wt-themes [data-theme]').forEach((b) => { const on = b.dataset.theme === t; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    if (mini) mini.setTheme(t);
  }

  const sel = $('addKind');
  Object.entries(W.kinds).forEach(([k, d]) => sel.insertAdjacentHTML('beforeend', `<option value="${k}">${d.label}</option>`));
  sel.addEventListener('change', () => { if (sel.value) W.add(sel.value); sel.value = ''; });
  $('provBtn').addEventListener('click', (e) => e.currentTarget.classList.toggle('on', W.toggleProvenance()));
  $('fitBtn').addEventListener('click', W.fit);
  $('tidyBtn').addEventListener('click', W.tidy);
  $('resetBtn').addEventListener('click', W.resetView);
  document.querySelectorAll('.wt-themes [data-theme]').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.theme)));
  W.onChange = (n) => { $('objRead').textContent = n; $('worldEmpty').hidden = n > 0; };
  setTheme(pref());

  W.mount($('world')).then(() => {
    if (!root.AssimilisCore || root.matchMedia('(max-width: 720px)').matches) return;
    mini = root.AssimilisCore.mount($('miniCore'), { theme: pref(), eye: false, particles: 260, label: 'The Core' });
    mini.setGraph({ rings: {}, memories: [], links: [] });   // the plain orb: labels are unreadable at this size
    mini.start();
  });
})(window);
