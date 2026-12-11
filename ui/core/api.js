/* Tiny API client. Same-origin; remote browsers keep the server token in localStorage ("assimilis-token"). */
(function (root) {
  'use strict';
  function token() {
    try {
      const q = new URLSearchParams(location.search).get('token');
      if (q) { localStorage.setItem('assimilis-token', q); history.replaceState(null, '', location.pathname); }
      return localStorage.getItem('assimilis-token') || '';
    } catch (_) { return ''; }
  }
  async function api(path, body, method) {
    const headers = { 'content-type': 'application/json' };
    const t = token();
    if (t) headers.authorization = 'Bearer ' + t;
    const r = await fetch(path, { method: method || (body === undefined ? 'GET' : 'POST'), headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || ('HTTP ' + r.status)); e.status = r.status; e.data = data; throw e; }
    return data;
  }
  /* POST and read a server-sent-event stream: onEvent(name, data) for each event. */
  async function stream(path, body, onEvent, signal) {
    const headers = { 'content-type': 'application/json' };
    const t = token();
    if (t) headers.authorization = 'Bearer ' + t;
    const r = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body), signal });
    if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block), data = /^data: (.*)$/m.exec(block);
        if (ev && data) { try { onEvent(ev[1], JSON.parse(data[1])); } catch (_) { /* ignore a bad frame */ } }
      }
    }
  }
  root.AssimilisApi = { api, stream };
})(window);
