/* The Core's voice: Voice on/off, Persona (JARVIS, Ultron, Roamie), Just Talk and the hands-free Loop.
 *
 * Speech out is the V3 speech engine (assimilis-jarvis.js, copied unchanged): Fish Audio voices when a key is set, the
 * free Edge voices otherwise, the browser's own voice last. The answer is spoken sentence by sentence while it streams,
 * so the first words play before the run ends. Speech in is the browser's Web Speech recogniser (ends after 1.2 s of
 * silence), with the server's /api/transcribe as the fallback where the browser has none.
 *
 * Loop gives a natural back and forth: once the answer and its speech finish, the mic opens again by itself. Speaking
 * while Assimilis talks cuts it off (barge-in). Ported from V3's assimilis-notes.js (justTalkState, toggleHandsFreeLoop,
 * justTalkWaitAndRearm, startWebSpeechCapture, jarvisVoiceCfg). Preferences use V3's localStorage keys. */
(function (root) {
  'use strict';
  const J = root.AssimilisJarvis, Comms = root.AssimilisCoreComms;
  const PERSONAS = ['jarvis', 'ultron', 'roamie'];
  const NAMES = { jarvis: 'JARVIS', ultron: 'Ultron', roamie: 'Roamie' };
  const V = { engine: null, view: null, on: true, persona: 'jarvis', loop: false, talking: false, rec: null, media: null,
    stream: null, stopRequested: false, serverStt: null, voiceState: null };

  const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch (_) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } };
  const $ = (id) => document.getElementById(id);
  const token = () => get('assimilis-token', '');

  function cfg() {
    const def = (J && J.PERSONAS && J.PERSONAS[V.persona]) || {};
    const fish = Boolean(V.voiceState && V.voiceState.fish && V.voiceState.fish.configured);
    return { engine: 'auto', persona: V.persona, preferFish: fish && Boolean(def.fishVoice), voice: def.edgeVoice,
      rate: def.rate, pitch: def.pitch, fishVoice: def.fishVoice, fishModel: def.fishModel || 's2.1-pro-free' };
  }

  function engine() {
    if (V.engine || !J || !J.createSpeechEngine) return V.engine;
    V.engine = J.createSpeechEngine({
      apiRoot: () => '',
      getCsrfToken: token, // remote browsers: the server reads the token from this header
      onBeat(rms) { if (V.view) V.view.beat(Math.max(0.2, Math.min(1, rms || 0.7))); },
      onStart() { if (V.view) V.view.setState('speaking'); },
      onEnd() { if (V.view && !Comms.state.busy && !V.talking) V.view.setState('idle'); },
    });
    return V.engine;
  }
  function hush() {
    if (V.stream) { try { V.stream.abort(); } catch (_) { /* already over */ } V.stream = null; }
    const e = V.engine;
    if (e) { try { e.stop(); } catch (_) { /* nothing playing */ } }
  }

  /* Comms hooks: speak the answer as it streams. */
  function replyStart() {
    hush();
    if (!V.on || !engine()) return;
    V.heard = '';
    try { V.stream = V.engine.speakStream(cfg()); } catch (_) { V.stream = null; }
  }
  function replyToken(text) { if (V.stream) { V.heard += text; try { V.stream.push(text); } catch (_) { V.stream = null; } } }
  async function replyEnd(msg) {
    const s = V.stream;
    V.stream = null;
    if (s) {
      if (msg && (msg.error || /^Response stopped/.test(msg.content || ''))) { hush(); }
      else {
        // a provider that does not stream sends the whole answer at the end; speak whatever was not pushed yet
        const rest = msg && msg.content && msg.content.startsWith(V.heard) ? msg.content.slice(V.heard.length) : '';
        if (rest) s.push(rest);
        try { await s.finish(); } catch (_) { /* spoken as far as it got */ }
      }
    }
    rearm();
  }

  /* ---- Speech in ---- */
  function webSpeech(onFinal) {
    const R = root.SpeechRecognition || root.webkitSpeechRecognition;
    if (!R) return null;
    const r = new R();
    r.lang = navigator.language || 'en-US'; r.interimResults = true; r.continuous = false;
    let said = '', silence = null, idle = null, ended = false, sent = false;
    const clear = () => { clearTimeout(silence); clearTimeout(idle); };
    const halt = () => { clear(); if (!ended) { try { r.stop(); } catch (_) { /* already stopped */ } } };
    idle = setTimeout(halt, 10000);
    r.onresult = (e) => {
      let done = '', interim = '';
      for (let i = 0; i < e.results.length; i += 1) {
        const t = String((e.results[i][0] || {}).transcript || '');
        if (e.results[i].isFinal) done += (done ? ' ' : '') + t; else interim += (interim ? ' ' : '') + t;
      }
      said = (done + (interim ? ' ' + interim : '')).trim();
      if (said) { clearTimeout(idle); clearTimeout(silence); silence = setTimeout(halt, 1200); hint(said); }
      if (done.trim() && !sent) { sent = true; clear(); onFinal(done.trim()); }
    };
    r.onerror = (e) => { if (e && (e.error === 'not-allowed' || e.error === 'service-not-allowed')) { V.loop = false; set('assimilis-handsfree', 'off'); flash('Microphone blocked'); } };
    r.onend = () => { ended = true; clear(); if (!sent && said) { sent = true; onFinal(said); } listening(false, !sent); };
    try { r.start(); } catch (_) { return null; }
    return r;
  }

  async function serverSpeech(onFinal) {
    if (V.serverStt === null) {
      try { V.serverStt = Boolean((await root.AssimilisApi.api('/api/transcribe/capability')).available); } catch (_) { V.serverStt = false; }
    }
    if (!V.serverStt || !navigator.mediaDevices || !root.MediaRecorder) return null;
    let streamIn;
    try { streamIn = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (_) { flash('Microphone blocked'); return null; }
    const rec = new MediaRecorder(streamIn), parts = [];
    const ctx = new (root.AudioContext || root.webkitAudioContext)(), an = ctx.createAnalyser(), buf = new Uint8Array(512);
    ctx.createMediaStreamSource(streamIn).connect(an);
    let heard = false, quietSince = Date.now(), start = Date.now(), raf = 0;
    const watch = () => {  // stop after 1.2 s of quiet once speech was heard, or 10 s of nothing
      an.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      if (peak > 12) { heard = true; quietSince = Date.now(); }
      if ((heard && Date.now() - quietSince > 1200) || (!heard && Date.now() - start > 10000) || Date.now() - start > 60000) {
        if (rec.state !== 'inactive') rec.stop(); return;
      }
      raf = requestAnimationFrame(watch);
    };
    rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
    rec.onstop = async () => {
      cancelAnimationFrame(raf); streamIn.getTracks().forEach((t) => t.stop()); ctx.close();
      let text = '';
      if (heard && parts.length) {
        try {
          const headers = token() ? { authorization: 'Bearer ' + token() } : {};
          const r = await fetch('/api/transcribe', { method: 'POST', headers, body: new Blob(parts, { type: rec.mimeType }) });
          text = ((await r.json()).text || '').trim();
        } catch (_) { /* no words this turn */ }
      }
      if (text) onFinal(text);
      listening(false, !text);
    };
    rec.start(); watch();
    return { stop: () => { if (rec.state !== 'inactive') rec.stop(); } };
  }

  async function talk(force) {
    const want = force == null ? !V.talking : Boolean(force);
    if (!want) { V.stopRequested = true; if (V.rec) { try { V.rec.stop(); } catch (_) { /* ended */ } } listening(false, false); return; }
    if (V.talking) return;
    hush();                                   // barge-in: talking over Assimilis stops its voice
    V.stopRequested = false;
    const heard = async (text) => {
      V.rec = null; hint('');
      if (Comms.state.busy) {                 // a new question while the last one still runs: stop it first
        Comms.stop(); V.stopRequested = false;
        for (let i = 0; i < 50 && Comms.state.busy; i += 1) await new Promise((r) => setTimeout(r, 60));
      }
      Comms.send(text);
    };
    V.rec = webSpeech(heard) || await serverSpeech(heard);
    if (!V.rec) { flash('This browser has no speech input. Install the voice extra (./start.sh --voice) for server speech.'); V.loop = false; sync(); return; }
    listening(true);
  }
  function listening(on, rearmIfLoop) {
    V.talking = on;
    if (!on) V.rec = null;
    if (V.view) V.view.setState(on ? 'listening' : (Comms.state.busy ? 'thinking' : 'idle'));
    sync();
    if (!on && rearmIfLoop && V.loop && !V.stopRequested) setTimeout(rearm, 600);  // heard nothing: listen again
  }

  /* Loop: once the answer has been spoken, listen again. */
  async function rearm() {
    if (!V.loop || V.stopRequested || V.talking) return;
    const deadline = Date.now() + 90000;
    await new Promise((r) => setTimeout(r, 420));
    while (Date.now() < deadline && V.loop && !V.stopRequested) {
      const e = V.engine, speaking = Boolean(e && (e.playing() || e.busy()));
      if (!Comms.state.busy && !speaking && !V.stream) break;
      await new Promise((r) => setTimeout(r, 180));
    }
    if (V.loop && !V.stopRequested && !V.talking && !document.hidden) setTimeout(() => { if (V.loop && !V.talking) talk(true); }, 360);
  }
  function toggleLoop(force) {
    V.loop = force == null ? !V.loop : Boolean(force);
    V.stopRequested = !V.loop;
    set('assimilis-handsfree', V.loop ? 'on' : 'off');
    flash(V.loop ? 'Hands-free Loop on: speak naturally' : 'Hands-free Loop off');
    if (V.loop && !V.talking && !Comms.state.busy) talk(true);
    else if (!V.loop && V.talking) talk(false);
    sync();
    return V.loop;
  }
  function toggleVoice() {
    V.on = !V.on;
    set('assimilis-jarvis-voice', V.on ? 'on' : 'off');
    if (!V.on) hush();
    sync();
  }
  function nextPersona() {
    V.persona = PERSONAS[(PERSONAS.indexOf(V.persona) + 1) % PERSONAS.length];
    set('assimilis-jarvis-persona', V.persona);
    sync();
    if (V.on && engine()) V.engine.speak(V.persona === 'ultron' ? 'Ultron online.' : V.persona === 'roamie' ? "Hey, it's Roamie." : 'JARVIS online.', cfg()).catch(() => {});
  }

  function sync() {
    const b = (id, on, text) => { const el = $(id); if (!el) return; el.classList.toggle('on', on); el.setAttribute('aria-pressed', on ? 'true' : 'false'); if (text) el.textContent = text; };
    b('awCoreVoiceBtn', V.on, V.on ? 'Voice: On' : 'Voice: Off');
    b('awCorePersonaBtn', false, 'Persona: ' + NAMES[V.persona]);
    b('awCoreTalkBtn', V.talking, V.talking ? 'Listening…' : 'Just Talk');
    b('awCoreLoopBtn', V.loop, V.loop ? 'Loop: On' : 'Loop: Off');
    const t = $('awCoreTalkBtn'); if (t) t.classList.toggle('recording', V.talking);
  }
  function hint(text) { const i = $('coreInput'); if (i && (!i.value || i.dataset.voice)) { i.value = text; i.dataset.voice = text ? '1' : ''; if (!text) delete i.dataset.voice; } }
  function flash(msg) {  // shown in the Comms input's placeholder for a few seconds
    const i = $('coreInput');
    if (!i) return;
    if (!i.dataset.ph) i.dataset.ph = i.placeholder;
    i.placeholder = msg; clearTimeout(flash.t);
    flash.t = setTimeout(() => { i.placeholder = i.dataset.ph; }, 4500);
  }

  const PILLS = `<button type="button" class="core-pill" id="awCoreVoiceBtn" title="Speak Assimilis's answers aloud" aria-pressed="true">Voice: On</button>
    <button type="button" class="core-pill" id="awCorePersonaBtn" title="Voice persona: JARVIS, Ultron or Roamie">Persona: JARVIS</button>
    <button type="button" class="core-pill" id="awCoreTalkBtn" title="Speak to Assimilis (ends after a pause)" aria-pressed="false">Just Talk</button>
    <button type="button" class="core-pill" id="awCoreLoopBtn" title="Hands-free: listen again after each answer" aria-pressed="false">Loop: Off</button>`;

  function mount(view, el) {
    V.view = view;
    V.on = get('assimilis-jarvis-voice', 'on') !== 'off';
    V.persona = PERSONAS.includes(get('assimilis-jarvis-persona', '')) ? get('assimilis-jarvis-persona', '') : 'jarvis';
    const q = (s) => el.querySelector(s);
    q('#awCoreVoiceBtn').addEventListener('click', toggleVoice);
    q('#awCorePersonaBtn').addEventListener('click', nextPersona);
    q('#awCoreTalkBtn').addEventListener('click', () => talk());
    q('#awCoreLoopBtn').addEventListener('click', () => toggleLoop());
    const unlock = () => { const e = engine(); if (e && e.unlock) e.unlock(); };
    document.addEventListener('pointerdown', unlock, { once: true, capture: true });
    document.addEventListener('keydown', unlock, { once: true, capture: true });
    Object.assign(Comms.hooks, { replyStart, replyToken, replyEnd, stopped: () => { hush(); V.stopRequested = true; } });
    root.AssimilisApi.api('/api/world/voice', { op: 'state' }).then((d) => { V.voiceState = d.state; }).catch(() => {});
    sync();
    if (get('assimilis-handsfree', 'off') === 'on') {  // browsers need a gesture before the mic: arm on the first click
      V.loop = true; sync();
      document.addEventListener('pointerdown', () => { if (V.loop && !V.talking) talk(true); }, { once: true });
    }
  }

  root.AssimilisCoreVoice = { PILLS, mount, talk, toggleLoop, toggleVoice, nextPersona, cfg, state: V, hush };
})(window);
