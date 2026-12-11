/* The teaching bar on every object: Approve · Pinpoint · Correct · Save Rule · Re-Run.
 * Every action goes to /api/world/teach/<id> with the owner, is written to OPINION.md / rules.jsonl / IMPROVEMENTS.md
 * on the server, and Re-Run dispatches an iteration turn to Hermes that already carries every saved rule. */
(function (root) {
  'use strict';
  const { api, esc } = root.AssimilisWorld;
  function attach(obj, host, inst) {
    host.innerHTML = `<div class="tb" role="toolbar" aria-label="Teach this object">
      <button data-a="approve" title="This is right: remember the style">✓ Approve</button>
      <button data-a="pinpoint" title="Click the exact part you mean">⌖ Pinpoint</button>
      <button data-a="correct" title="Say what is wrong">✎ Correct</button>
      <button data-a="save_rule" title="Make it a rule for next time">⚑ Save rule</button>
      <button data-a="rerun" title="Iterate with everything taught so far">↻ Re-run</button>
      <span class="tb-pin" hidden></span></div>
      <form class="tb-form" hidden><input type="text" autocomplete="off" aria-label="Teaching note"><button type="submit">Send</button></form>
      <div class="tb-status" role="status"></div>`;
    const form = host.querySelector('.tb-form'), input = form.querySelector('input'), status = host.querySelector('.tb-status'), pinEl = host.querySelector('.tb-pin');
    let pending = null, pin = null;
    const say = (t, bad) => { status.textContent = t; status.classList.toggle('bad', !!bad); };
    async function send(action, text) {
      say(action === 'rerun' ? 'Re-running with your rules…' : 'Saving…');
      try {
        const r = await api('/api/world/teach/' + obj.id, { action, text: text || '', pin });
        if (action === 'rerun') {
          const fresh = await api('/api/world/canvas/objects/' + obj.id);
          Object.assign(obj, fresh); if (inst.update) inst.update(obj);
          say(r.run.ok ? `Re-run done: ${r.run.changed} changed` : 'Re-run failed: ' + (r.run.error || 'no answer'), !r.run.ok);
        } else say({ approve: 'Approved: remembered', pinpoint: 'Pinned', correct: 'Correction noted', save_rule: 'Rule saved to rules.jsonl' }[action]);
      } catch (e) { say(e.message, true); }
    }
    host.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => {
      const a = b.getAttribute('data-a');
      if (a === 'approve') return send('approve');
      if (a === 'pinpoint') {
        if (!inst.pinpoint) return say('Nothing to point at on this object', true);
        say('Click the part you mean…');
        return inst.pinpoint((p) => { pin = p; pinEl.hidden = !p; pinEl.textContent = p ? '⌖ ' + (p.label || p.item || 'selected') : ''; send('pinpoint'); });
      }
      pending = a; form.hidden = false; input.placeholder = a === 'correct' ? 'What is wrong?' : a === 'save_rule' ? 'Rule to follow from now on' : 'Optional instruction for this re-run';
      input.focus();
      if (a === 'rerun' && !input.value) { form.requestSubmit(); }
    }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text && pending !== 'rerun') return;
      const a = pending; input.value = ''; form.hidden = true; pending = null;
      send(a, text);
    });
  }
  root.AssimilisTeaching = { attach };
})(window);
