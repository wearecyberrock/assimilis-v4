/* Coordinate Comms: the Core's conversation panel. Streams a Hermes run over /api/hermes/run (SSE) and drives the orb:
 * thinking while it works, `reading(ids)` for the accounts and tools it touches; replyStart/replyToken/replyEnd let the
 * voice speak the answer while it streams. DOM classes match the V3 Core CSS. */
(function (root) {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sessionId = 'core-' + Math.random().toString(36).slice(2, 10);
  const S = { msgs: [], busy: false, ctl: null, hooks: {} };

  const $ = (id) => document.getElementById(id);
  function render() {
    const host = $('awCoreMsgs'), strip = $('awCoreThink'), stopBtn = $('awCoreStopBtn'), send = $('coreSend');
    if (!host) return;
    if (stopBtn) stopBtn.classList.toggle('hidden', !S.busy);
    if (send) {
      const typed = Boolean((($('coreInput') || {}).value || '').trim());
      send.classList.toggle('stop', S.busy && !typed);
      send.textContent = S.busy && !typed ? '■' : '➤';
      send.title = S.busy && !typed ? 'Stop the answer' : 'Send to Core (Enter)';
    }
    const near = host.scrollHeight - host.scrollTop - host.clientHeight < 52;
    if (!S.msgs.length) {
      host.innerHTML = '<div class="core-msg it hint">Assimilis Core ready. Ask below; drag or double-click any HUD window to move, morph or expand it.</div>';
      if (strip) strip.classList.add('hidden');
      return;
    }
    const last = S.msgs[S.msgs.length - 1];
    if (strip) {
      const running = last.role === 'assistant' && S.busy;
      strip.classList.toggle('hidden', !running);
      if (running) {
        const tool = [...(last.tools || [])].reverse().find((t) => !t.done);
        strip.querySelector('.core-think-tag').textContent = tool ? 'Tool' : (last.content ? 'Streaming' : 'Thinking');
        $('awCoreThinkText').textContent = tool ? 'Running ' + tool.name + '…' : (last.reasoning ? last.reasoning.replace(/\s+/g, ' ').slice(-180) : (last.content ? 'Generating response…' : 'Reasoning…'));
      }
    }
    host.innerHTML = S.msgs.map((m, i) => {
      const tools = (m.tools || []).slice(-12).map((t) => `<span class="core-tool-pill ${t.error ? 'err' : t.done ? 'done' : 'run'}">${t.done ? '✓ ' : '⟳ '}${esc(t.name)}</span>`).join('');
      const reason = m.role === 'assistant' && (m.reasoning || tools)
        ? `<details class="core-reason${S.busy && i === S.msgs.length - 1 && !m.content ? ' is-live' : ''}" ${S.busy && i === S.msgs.length - 1 && !m.content ? 'open' : ''}><summary><span class="core-reason-dot"></span><span>${m.content ? 'Reasoning' : 'Thinking'}</span></summary>${tools ? `<div class="core-reason-tools">${tools}</div>` : ''}${m.reasoning ? `<div class="core-reason-text">${esc(m.reasoning.trim())}</div>` : ''}</details>` : '';
      const tag = m.role === 'assistant' ? '<span class="core-role-tag">ASSIMILIS</span>' : '';
      return `<div class="core-msg ${m.role === 'user' ? 'me' : 'it'}${m.error ? ' err' : ''}${m.streaming ? ' live' : ''}">${tag}${reason}${esc(m.content)}${m.cost ? `<span class="core-reason-meta"> · $${m.cost.toFixed(4)}</span>` : ''}</div>`;
    }).join('');
    if (near) host.scrollTop = host.scrollHeight;
    if (S.hooks.anchors) S.hooks.anchors();
  }

  async function send(text) {
    text = String(text || '').trim();
    if (!text || S.busy) return;
    S.msgs.push({ role: 'user', content: text });
    const a = { role: 'assistant', content: '', reasoning: '', tools: [], streaming: true };
    S.msgs.push(a);
    S.busy = true; S.ctl = new AbortController();
    if (S.hooks.state) S.hooks.state('thinking');
    if (S.hooks.replyStart) S.hooks.replyStart();
    render();
    try {
      await root.AssimilisApi.stream('/api/hermes/run', { prompt: text, session_id: sessionId, role: S.hooks.role ? S.hooks.role() : 'default' }, (ev, d) => {
        if (ev === 'token') { a.content += d.text; if (S.hooks.replyToken) S.hooks.replyToken(d.text); }
        else if (ev === 'reasoning') a.reasoning += d.text;
        else if (ev === 'tool_start') { a.tools.push({ id: d.id, name: d.name }); if (S.hooks.reading) S.hooks.reading(['tool:' + d.name]); }
        else if (ev === 'tool_done') { const t = a.tools.find((x) => x.id === d.id); if (t) t.done = true; }
        else if (ev === 'done') {
          a.streaming = false; a.cost = d.cost || 0;
          if (!d.ok) { a.error = true; a.content = a.content || d.error || 'The run failed.'; }
          else if (d.text) a.content = d.text;
          if (S.hooks.reading) S.hooks.reading((d.routes || []).map((r) => 'acct:' + r));
        }
        render();
      }, S.ctl.signal);
    } catch (e) {
      a.streaming = false;
      if (e.name === 'AbortError') a.content = a.content || 'Response stopped.'; else { a.error = true; a.content = a.content || 'Could not reach Assimilis: ' + e.message; }
    }
    a.streaming = false; S.busy = false; S.ctl = null;
    if (S.hooks.state) S.hooks.state('idle');
    if (S.hooks.replyEnd) S.hooks.replyEnd(a);
    if (S.hooks.refresh) S.hooks.refresh();
    render();
  }
  function stop() { if (S.ctl) S.ctl.abort(); if (S.hooks.stopped) S.hooks.stopped(); }
  function sendOrStop() {
    const input = $('coreInput');
    const typed = input && input.value.trim();
    if (S.busy && !typed) return stop();
    if (typed) { input.value = ''; autosize(); send(typed); }
  }
  function autosize() { const el = $('coreInput'); if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 140) + 'px'; } }
  function key(e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendOrStop(); } else if (e.key === 'Escape' && S.busy) { e.stopPropagation(); stop(); } }
  function fresh() { stop(); S.msgs = []; render(); }

  root.AssimilisCoreComms = { hooks: S.hooks, render, send, stop, sendOrStop, autosize, key, fresh, state: S };
})(window);
