/* Assimilis Jarvis Engine: Roamies' Jarvis behavior model + Assimilis neon magenta/purple orbital arc-reactor,
 * synchronized typewriter reveal, live SVG chart builder, CueFilter/SpeechText, and WebAudio RMS speech output.
 *
 * Dual-mode: attaches window.AssimilisJarvis in browser and exports for Node tests.
 */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

  const JARVIS_DEFAULTS = {
    profileId: 'vp-jarvis',
    name: 'JARVIS (Assimilis)',
    edgeVoice: 'en-GB-RyanNeural',
    rate: -6,
    pitch: -3,
    fishVoice: 'e13fa398a7f445a685316a3de6089ce7', // JARVIS's own Fish voice (Ultron's is below)
    fishModel: 's2.1-pro-free',
  };

  const ULTRON_DEFAULTS = {
    profileId: 'vp-ultron',
    name: 'Ultron (Assimilis)',
    edgeVoice: 'en-US-ChristopherNeural',
    rate: -4,
    pitch: -8,
    fishVoice: '06cfdb3653a4496983d6ad77f98cc184',
    fishModel: 's2.1-pro-free',
  };

  const ROAMIE_DEFAULTS = {
    profileId: 'vp-roamie',
    name: 'Roamie (Assimilis)',
    edgeVoice: 'en-US-AndrewMultilingualNeural',
    rate: 0,
    pitch: 0,
    fishVoice: '2680da81de8348a68e1f4dbaa79272f1',
    fishModel: 's2.1-pro-free',
  };

  // Voice choices only: the assistant is always Assimilis.
  const PERSONAS = { jarvis: JARVIS_DEFAULTS, ultron: ULTRON_DEFAULTS, roamie: ROAMIE_DEFAULTS };

  const BEATS = [
    'One sec.', 'On it.', 'Hang on.', 'Hold on.', 'Got it.', 'Okay.', 'Sure.', 'Right.', 'Alright.', 'Gotcha.',
    'Checking.', "Let's see.", 'Sure thing.', 'Coming up.', 'Sec.', 'One moment.', 'Bear with.', 'Hmm, okay.',
    'Got you.', 'Right, sec.', 'Sure, sec.', 'Okay, sec.', 'Roger.', 'Yep.', 'Yep, sec.', 'Two secs.',
    'Hold tight.', 'Mm-hmm.', 'Will do.', 'Righto.', 'Moment.', 'Okay, checking.', 'Sure, checking.', 'Okie-dokie.',
  ];

  // ---- EchoFilter & ReplyStream (MIT adapted from wearecyberrock/clean-r-2 sidecar/reply.mjs) ----------------------
  const REPLY_EMOTES = ['hype', 'upset', 'remind', 'motivate', 'wave'];
  const EMOTE_TAG_RX = new RegExp(`\\[(${REPLY_EMOTES.join('|')})\\]\\s*`, 'i');
  const EMOTE_LONGEST = Math.max(...REPLY_EMOTES.map((e) => e.length)) + 2;
  const replyNorm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const ECHO_STARTS = ['[called ', 'Tool use: ', 'Tool result: '];
  const ECHO_LINE = /^[ \t]*(?:\[called [\w.-]+(?: [^\n]*)?\]|Tool (?:use|result): [^\n]*)[ \t]*$/;

  class EchoFilter {
    constructor() { this.buf = ''; }
    push(text) {
      this.buf += String(text ?? '');
      let out = '';
      for (;;) {
        const nl = this.buf.indexOf('\n');
        const line = nl < 0 ? this.buf : this.buf.slice(0, nl);
        let at = this._echoAt(line, nl < 0);
        if (at < 0 && nl < 0) at = line.replace(/[ \t]+$/, '').length;
        if (at < 0) { out += line + '\n'; this.buf = this.buf.slice(nl + 1); continue; }
        const from = line.slice(0, at).replace(/[ \t]+$/, '').length;
        out += line.slice(0, from);
        if (nl < 0) { this.buf = line.slice(from); return out; }
        const held = line.slice(from);
        if (!ECHO_LINE.test(held.slice(at - from))) out += held + '\n';
        else if (from) out += '\n';
        this.buf = this.buf.slice(nl + 1);
      }
    }
    flush() { const b = this.buf; this.buf = ''; return ECHO_LINE.test(b) ? '' : b; }
    _echoAt(line, open) {
      const i = line.indexOf('[called ');
      if (i >= 0) return i;
      const t = line.replace(/^[ \t]+/, '');
      if (ECHO_STARTS.some((s) => s !== '[called ' && t.startsWith(s))) return line.length - t.length;
      if (open) for (const s of ECHO_STARTS) for (let k = Math.min(s.length - 1, line.length); k > 0; k--) {
        const tail = line.slice(line.length - k);
        if (s.startsWith(tail) && (s === '[called ' || !line.slice(0, line.length - k).trim())) return line.length - k;
      }
      return -1;
    }
  }

  class ReplyStream {
    constructor(emit) {
      this.emit = emit;
      this.pending = '';
      this.turn = '';
      this.held = '';
      this.prev = '';
      this.shown = false;
      this.started = false;
    }
    push(delta) {
      this.pending += String(delta ?? '');
      for (;;) {
        const m = EMOTE_TAG_RX.exec(this.pending);
        if (!m) break;
        this.visible(this.pending.slice(0, m.index));
        this.emit({ type: 'emote', action: m[1].toLowerCase() });
        this.pending = this.pending.slice(m.index + m[0].length);
      }
      const open = this.pending.lastIndexOf('[');
      let keep = '';
      if (open >= 0 && this.pending.length - open <= EMOTE_LONGEST) {
        const tail = this.pending.slice(open + 1).toLowerCase();
        if (!tail.includes(']') && REPLY_EMOTES.some((e) => e.startsWith(tail))) keep = this.pending.slice(open);
      }
      this.visible(this.pending.slice(0, this.pending.length - keep.length));
      this.pending = keep;
    }
    visible(text) {
      if (!text) return;
      this.turn += text;
      if (this.prev && !this.started) {
        if (this.prev.startsWith(replyNorm(this.turn))) { this.held += text; return; }
        text = this.held + text;
        this.held = '';
      }
      this.release(text);
    }
    release(text) {
      if (!this.started) {
        text = text.replace(/^\s+/, '');
        if (!text) return;
        if (this.shown) text = ' ' + text;
        this.started = true;
      }
      this.shown = true;
      this.emit({ type: 'text', text });
    }
    endTurn() {
      this.flushPending();
      this.held = '';
      if (replyNorm(this.turn)) this.prev = replyNorm(this.turn);
      this.turn = '';
      this.started = false;
    }
    finish() { this.flushPending(); this.held = ''; }
    flushPending() {
      if (this.pending) { const p = this.pending; this.pending = ''; this.visible(p); }
    }
  }

  // ---- Voice Cues, CueFilter, ControlTagFilter & SpeechText (Roamies speech.mjs adapted for full-reply reading) ----
  const SENTENCE_END = /[.!?…]+["'”’)\]]*(?=\s)/g;
  const SCREEN_ONLY = /^\s*(?:[-*_]{3,}\s*$|={3,}\s*$|sources?\s*:\s*(?:$|https?:|<|\[)|<\/?(?:think|CANVAS_MUTATE|canvas_mutate|desktop_actions)\b)/i;
  const TABLE_DIVIDER = /^\s*\|?[\s:-]+(?:\|[\s:-]+)+\|?\s*$/;
  const LONG = 220;
  const CONTROL_TAGS = ['think', 'canvas_mutate', 'desktop_actions'];

  class ControlTagFilter {
    constructor() { this.buf = ''; this.inside = null; }
    push(text) {
      this.buf += String(text ?? '');
      let out = '';
      for (;;) {
        if (this.inside) {
          const close = `</${this.inside}>`;
          const idx = this.buf.toLowerCase().indexOf(close);
          if (idx < 0) {
            const keep = Math.min(this.buf.length, close.length - 1);
            this.buf = this.buf.slice(this.buf.length - keep);
            return out;
          }
          this.buf = this.buf.slice(idx + close.length);
          this.inside = null;
          continue;
        }
        const lt = this.buf.indexOf('<');
        if (lt < 0) { out += this.buf; this.buf = ''; return out; }
        out += this.buf.slice(0, lt);
        this.buf = this.buf.slice(lt);
        const gt = this.buf.indexOf('>');
        if (gt < 0) {
          if (this.buf.length <= 24) return out;
          out += this.buf[0];
          this.buf = this.buf.slice(1);
          continue;
        }
        const tag = this.buf.slice(1, gt).trim().toLowerCase();
        const found = CONTROL_TAGS.find((t) => tag === t || tag.startsWith(t + ' '));
        if (found) {
          this.buf = this.buf.slice(gt + 1);
          this.inside = found;
          continue;
        }
        out += this.buf.slice(0, gt + 1);
        this.buf = this.buf.slice(gt + 1);
      }
    }
    flush() {
      if (this.inside) { this.buf = ''; this.inside = null; return ''; }
      const b = this.buf;
      this.buf = '';
      return b;
    }
  }

  const VOICE_CUES = {
    emotions: [
      'happy', 'sad', 'angry', 'excited', 'calm', 'nervous', 'confident', 'surprised', 'satisfied', 'delighted',
      'scared', 'worried', 'upset', 'frustrated', 'depressed', 'empathetic', 'embarrassed', 'disgusted', 'moved',
      'proud', 'relaxed', 'grateful', 'curious', 'sarcastic', 'disdainful', 'unhappy', 'anxious', 'hysterical',
      'indifferent', 'uncertain', 'doubtful', 'confused', 'disappointed', 'regretful', 'guilty', 'ashamed',
      'jealous', 'envious', 'hopeful', 'optimistic', 'pessimistic', 'nostalgic', 'lonely', 'bored', 'contemptuous',
      'sympathetic', 'compassionate', 'determined', 'resigned', 'friendly', 'enthusiastic', 'encouraging',
      'mysterious', 'relieved', 'urgent', 'furious', 'terrified', 'interested', 'ecstatic', 'helpful', 'concerned',
      'triumphant', 'brave', 'narrator', 'warm', 'playful', 'amused', 'thoughtful', 'serious', 'gentle', 'teasing',
      'dry', 'caring', 'kind', 'soothing', 'reassuring', 'cheerful', 'apologetic', 'sincere', 'tender', 'upbeat',
      'solemn', 'sheepish', 'impressed', 'wistful', 'mischievous', 'deadpan', 'cheeky',
    ],
    tones: ['in a hurry tone', 'shouting', 'screaming', 'whispering', 'soft tone', 'emphasis'],
    sounds: ['laughing', 'chuckling', 'sobbing', 'crying loudly', 'sighing', 'groaning', 'panting', 'gasping', 'yawning', 'snoring', 'clear throat'],
    effects: ['audience laughing', 'background laughter', 'crowd laughing', 'break', 'long-break'],
  };
  const CUE_INTENSITY = ['slightly', 'very', 'extremely', 'a bit', 'a little', 'quietly', 'deeply'];
  const alt = (list) => list.slice().sort((a, b) => b.length - a.length).map((x) => x.replace(/[-]/g, '\\-')).join('|');
  const MOOD = alt(VOICE_CUES.emotions);
  const DELIVERY = alt([...VOICE_CUES.tones, ...VOICE_CUES.sounds, ...VOICE_CUES.effects]);
  const CUE_BODY = `(?:(?:${alt(CUE_INTENSITY)})\\s+)?(?:(?:${MOOD})(?:(?:,\\s*|\\s+and\\s+)(?:${MOOD}))?|${DELIVERY})`;
  const CUE = new RegExp(`\\[(?:${CUE_BODY})\\]`, 'gi');
  const IS_CUE = new RegExp(`^\\[(?:${CUE_BODY})\\]$`, 'i');
  const LOOSE = /^\[[a-z]+(?:[ ,-]+[a-z]+){0,3}\]$/;
  const SENTENCE_START = /(?:^|[.!?…]["'”’)]*)\s*$/;
  const EMOTE_TONE = { hype: '[excited]', upset: '[frustrated]', motivate: '[encouraging]', wave: '[warm]', remind: '[serious]' };

  class CueFilter {
    constructor() { this.held = ''; this.trim = true; this.space = true; this.before = ''; }
    push(text) {
      let s = this.held + String(text ?? '');
      let out = '';
      this.held = '';
      if (this.trim) { s = s.replace(/^[ \t]+/, ''); if (!s) return ''; this.trim = false; }
      for (;;) {
        const i = s.indexOf('[');
        if (i < 0) { out += s; return this.shown(out); }
        out += s.slice(0, i);
        const j = s.indexOf(']', i);
        if (j < 0) {
          if (s.length - i <= 40) { this.held = s.slice(i); return this.shown(out); }
          out += s[i]; s = s.slice(i + 1); continue;
        }
        const tag = s.slice(i, j + 1);
        const loose = !IS_CUE.test(tag) && LOOSE.test(tag) && SENTENCE_START.test(this.before + out);
        if (loose && j + 1 === s.length) { this.held = s.slice(i); return this.shown(out); }
        if (IS_CUE.test(tag) || (loose && s[j + 1] !== '(')) {
          s = s.slice(j + 1);
          if (/\s$/.test(out) || (!out && this.space)) { s = s.replace(/^[ \t]+/, ''); if (!s) this.trim = true; }
        } else {
          out += s[i]; s = s.slice(i + 1);
        }
      }
    }
    shown(out) { if (out) { this.space = /\s$/.test(out); this.before = (this.before + out).slice(-12); } return out; }
    flush() { const h = this.held; this.held = ''; return h; }
  }

  function cleanDisplayText(text) {
    const f = new CueFilter();
    return f.push(String(text ?? '')) + f.flush();
  }

  function stripCues(text) {
    return String(text ?? '').replace(CUE, '').replace(/\s+/g, ' ').trim();
  }

  function speakable(text) {
    let s = String(text ?? '');
    if (TABLE_DIVIDER.test(s)) return '';
    s = s
      .replace(/<(?:think|canvas_mutate|CANVAS_MUTATE|desktop_actions)>[\s\S]*?(?:<\/(?:think|canvas_mutate|CANVAS_MUTATE|desktop_actions)>|$)/gi, ' ')
      .replace(/```[\s\S]*?(?:```|$)/g, ' ')
      .replace(/~~~[\s\S]*?(?:~~~|$)/g, ' ')
      .replace(/MEDIA:\S+/g, ' ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s*#{1,6}\s+/gm, '')
      .replace(/^\s*>\s*/gm, '')
      .replace(/^\s*[-*•+]\s+(?:\[[ xX]\]\s+)?/gm, '')
      .replace(/\|/g, ', ')
      .replace(/\[([^\]]*)\]\((?:https?:|mailto:)[^)]*\)/g, '$1')
      .replace(/<?\b(?:https?:\/\/|www\.)\S+/gi, (u) => {
        const m = u.match(/[.,!?;:)>]*$/);
        return m ? m[0].replace(/>/g, '') : '';
      })
      .replace(/`([^`]*)`/g, (_, c) => (c.length > 48 || /[/\\{}();=<>[\]$|&~^]/.test(c) || /^\s*(?:cd|bash|sh|python3?|node|npm|git|pytest|curl|grep|sed|awk)\b/i.test(c) ? '' : c))
      .replace(/\[\\s\\S\]\??/g, ' ')
      .replace(/(\*\*|__|\*|~~)(?=\S)([^*~]*?\S)\1/g, '$2')
      .replace(/(?:^|\s)(?:~|\/)?(?:[\w.-]+\/){2,}[\w-]*(?:\.\w+)*/g, ' ')
      .replace(/\[([^\]]{1,40})\]/g, (m, inner, at, all) => (IS_CUE.test(m) || (LOOSE.test(m) && SENTENCE_START.test(all.slice(0, at))) ? m.toLowerCase() : inner))
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
      .replace(/\(\s*\)|\[\s*\]/g, '')
      .replace(/,\s*,+/g, ',')
      .replace(/^\s*,\s*|\s*,\s*$/g, '')
      .replace(/\s+([,.!?;:])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    return /[A-Za-z0-9\u00C0-\u024F]/.test(s.replace(CUE, '')) ? s : '';
  }

  class SpeechText {
    constructor(emit) {
      this.emit = emit;
      this.buf = '';
      this.atLineStart = true;
      this.fence = false;
      this.skip = false;
      this.tone = null;
    }
    emote(action) { if (EMOTE_TONE[action]) this.tone = EMOTE_TONE[action]; }
    push(text) { this.buf += String(text ?? ''); this.drain(false); }
    flush() { this.drain(true); }
    out(s) {
      let t = speakable(s);
      if (!t) return;
      if (this.tone) { if (!/^\[/.test(t)) t = `${this.tone} ${t}`; this.tone = null; }
      this.emit(t);
    }
    drain(all) {
      for (;;) {
        if (!this.buf) return;
        if (this.fence) {
          const closeIdx = this.buf.search(/```|~~~/);
          if (closeIdx < 0) {
            if (all) { this.buf = ''; this.fence = false; this.skip = false; }
            else if (this.buf.length > 2) this.buf = this.buf.slice(-2);
            return;
          }
          const afterFence = this.buf.slice(closeIdx + 3);
          const nlAfter = afterFence.indexOf('\n');
          this.buf = nlAfter >= 0 ? afterFence.slice(nlAfter + 1) : afterFence;
          this.fence = false;
          this.skip = false;
          this.atLineStart = true;
          continue;
        }
        const inlineFence = this.buf.search(/```|~~~/);
        const firstNl = this.buf.indexOf('\n');
        if (inlineFence > 0 && (firstNl < 0 || inlineFence < firstNl)) {
          this.out(this.buf.slice(0, inlineFence));
          this.buf = this.buf.slice(inlineFence);
          this.atLineStart = true;
        }
        if (this.atLineStart) {
          const nl = this.buf.indexOf('\n');
          const head = (nl < 0 ? this.buf : this.buf.slice(0, nl)).trimStart();
          const maybeSources = head && 'sources:'.startsWith(head.toLowerCase().replace(/\s+$/, ''));
          const maybeFence = head && ('```'.startsWith(head.slice(0, 3)) || '~~~'.startsWith(head.slice(0, 3)) || '---'.startsWith(head.slice(0, 3)));
          if (nl < 0 && !all && (maybeSources || (head.length < 4 && (maybeFence || !/[A-Za-z0-9]/.test(head))))) return;
          this.atLineStart = false;
          if (/^```|^~~~/.test(head)) {
            const restOnLine = head.slice(3);
            const closingOnSameLine = restOnLine.search(/```|~~~/);
            if (closingOnSameLine >= 0) {
              this.skip = true;
            } else {
              this.fence = true;
              this.buf = nl < 0 ? '' : this.buf.slice(nl + 1);
              this.atLineStart = true;
              continue;
            }
          } else {
            this.skip = this.fence || SCREEN_ONLY.test(head) || TABLE_DIVIDER.test(head);
          }
        }
        const nl = this.buf.indexOf('\n');
        if (this.skip) {
          if (nl < 0) { if (all) this.buf = ''; return; }
          this.buf = this.buf.slice(nl + 1);
          this.atLineStart = true; this.skip = false;
          continue;
        }
        if (nl === 0) { this.buf = this.buf.slice(1); this.atLineStart = true; continue; }
        const line = nl < 0 ? this.buf : this.buf.slice(0, nl);
        SENTENCE_END.lastIndex = 0;
        let cut = -1, m;
        const listNum = line.match(/^\s*\d{1,3}\.\s/);
        const minAfterNum = listNum ? listNum[0].length : 0;
        while ((m = SENTENCE_END.exec(line))) {
          const endPos = m.index + m[0].length;
          if (endPos <= minAfterNum) continue;
          if (endPos < line.length || nl >= 0) { cut = endPos; break; }
        }
        if (cut < 0 && nl >= 0) cut = nl;
        if (cut < 0 && line.length > LONG) {
          const sp = line.lastIndexOf(', ', LONG);
          cut = sp > 40 ? sp + 1 : line.lastIndexOf(' ', LONG);
          if (cut <= 0) cut = LONG;
        }
        if (cut <= 0) {
          if (all) { this.out(this.buf); this.buf = ''; }
          return;
        }
        this.out(line.slice(0, cut));
        this.buf = this.buf.slice(cut);
        if (cut === nl || /^\n/.test(this.buf)) { this.buf = this.buf.replace(/^\n/, ''); this.atLineStart = true; }
        else this.buf = this.buf.replace(/^[ \t]+/, '');
      }
    }
  }

  // ---- Synchronized Typewriter --------------------------------------------------------------------------------------
  function createTypewriter(opts) {
    opts = opts || {};
    const onStep = typeof opts.onStep === 'function' ? opts.onStep : () => {};
    const onDone = typeof opts.onDone === 'function' ? opts.onDone : () => {};
    const reduced = () => {
      try { return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
      catch (_) { return false; }
    };
    let target = '', shown = 0, raf = 0, lastAt = 0, rate = Number(opts.cps) || 26, active = false;

    function stopTimer() {
      if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      else if (raf) clearTimeout(raf);
      raf = 0;
    }
    function schedule() {
      if (raf || !active) return;
      if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick);
      else raf = setTimeout(tick, 32);
    }
    function tick() {
      raf = 0;
      if (!active) return;
      const now = Date.now();
      const dt = Math.max(0.016, Math.min(0.12, (now - lastAt) / 1000));
      lastAt = now;
      if (reduced()) {
        shown = target.length;
      } else {
        const behind = target.length - shown;
        const speed = behind > 120 ? Math.max(rate, behind * 1.4) : rate;
        shown = Math.min(target.length, shown + Math.max(1, Math.round(speed * dt)));
        // Snap cleanly to word boundary when within a couple chars of space for readable phrasing.
        if (shown < target.length && target[shown] === ' ') shown += 1;
      }
      onStep(target.slice(0, shown), shown < target.length);
      if (shown >= target.length) {
        active = false;
        onDone(target);
      } else {
        schedule();
      }
    }
    return {
      setTarget(rawText, immediate) {
        target = cleanDisplayText(rawText || '');
        if (immediate || reduced()) {
          stopTimer();
          shown = target.length;
          active = false;
          onStep(target, false);
          onDone(target);
          return;
        }
        if (shown > target.length) shown = 0;
        if (shown < target.length) {
          if (!active) { active = true; lastAt = Date.now(); }
          schedule();
        }
      },
      setCps(cps) {
        const n = Number(cps);
        if (Number.isFinite(n) && n >= 8 && n <= 120) rate = n;
      },
      finish() {
        stopTimer();
        shown = target.length;
        active = false;
        onStep(target, false);
        onDone(target);
      },
      stop() {
        stopTimer();
        active = false;
      },
      progress() { return { shown, total: target.length, active }; },
    };
  }

  // ---- AudioSpeechEngine (Roamie.voiceOut PCM + CSRF auth + /api/world/voice + /api/tts + speechSynthesis) -------
  function createSpeechEngine(opts) {
    opts = opts || {};
    const win = typeof window !== 'undefined' ? window : null;
    const doc = typeof document !== 'undefined' ? document : null;
    let ac = null, out = null, meter = null, buf = null, lv = 0, meterRaf = 0;
    let currentEl = null, activeSources = [], endAt = 0, rate = 18, secs = 0, runSeq = 0;
    let busySynthCount = 0, streamSpeakerActive = 0;
    let lastBeatAt = 0, recentBeats = [];
    const listeners = {
      onBeat: typeof opts.onBeat === 'function' ? opts.onBeat : () => {},
      onStart: typeof opts.onStart === 'function' ? opts.onStart : () => {},
      onEnd: typeof opts.onEnd === 'function' ? opts.onEnd : () => {},
      onError: typeof opts.onError === 'function' ? opts.onError : () => {},
    };

    const getVo = () => (win && (win.Roamie?.voiceOut || win.AssimilisRoamies?.voiceOut)) || null;

    function getCsrfToken() {
      if (typeof opts.getCsrfToken === 'function') {
        try { const v = opts.getCsrfToken(); if (v) return String(v); } catch (_) {}
      }
      try {
        if (win && win.__HERMES_CONFIG__ && win.__HERMES_CONFIG__.csrfToken) return String(win.__HERMES_CONFIG__.csrfToken);
        if (win && win.parent && win.parent !== win && win.parent.__HERMES_CONFIG__ && win.parent.__HERMES_CONFIG__.csrfToken) {
          return String(win.parent.__HERMES_CONFIG__.csrfToken);
        }
        if (win && win.opener && win.opener.__HERMES_CONFIG__ && win.opener.__HERMES_CONFIG__.csrfToken) {
          return String(win.opener.__HERMES_CONFIG__.csrfToken);
        }
        if (win && win.__HERMES_CSRF__) return String(win.__HERMES_CSRF__);
        if (doc) {
          const m = doc.cookie.match(/(?:^|;\s*)(?:hermes_csrf|csrf_token)=([^;]+)/i);
          if (m) return decodeURIComponent(m[1]);
          const meta = doc.querySelector('meta[name="csrf-token"]');
          if (meta && meta.content) return meta.content;
        }
      } catch (_) {}
      return '';
    }

    function authHeaders(extra) {
      const h = { 'Content-Type': 'application/json', ...(extra || {}) };
      const csrf = getCsrfToken();
      if (csrf) h['X-Hermes-CSRF-Token'] = csrf;
      return h;
    }

    const apiUrl = (p) => {
      const base = typeof opts.apiRoot === 'function' ? String(opts.apiRoot() || '') : '';
      return base ? (base.replace(/\/+$/, '') + '/' + String(p || '').replace(/^\/+/, '')) : p;
    };

    function fetchOpts(bodyObj, signal) {
      return {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
        body: JSON.stringify(bodyObj),
        ...(signal ? { signal } : {}),
      };
    }

    function ensureAudio() {
      const vo = getVo();
      if (vo && typeof vo.ctx === 'function') {
        const ctx = vo.ctx();
        if (ctx) return ctx;
      }
      if (!win || (!win.AudioContext && !win.webkitAudioContext)) return null;
      if (!ac) {
        const AC = win.AudioContext || win.webkitAudioContext;
        try { ac = new AC({ latencyHint: 'interactive' }); } catch (_) { return null; }
        out = ac.createGain();
        meter = ac.createAnalyser();
        meter.fftSize = 512;
        buf = new Float32Array(meter.fftSize);
        out.connect(meter);
        meter.connect(ac.destination);
      }
      if (ac.state === 'suspended' && typeof ac.resume === 'function') {
        try { ac.resume(); } catch (_) {}
      }
      return ac;
    }

    const localAudioPlaying = () => Boolean(
      (activeSources.length && ac && ac.currentTime < endAt + 0.06)
      || (currentEl && !currentEl.paused && !currentEl.ended)
      || (win && win.speechSynthesis && win.speechSynthesis.speaking)
    );

    function level() {
      const vo = getVo();
      if (vo && vo.playing()) return (lv = vo.level());
      if (!meter || !buf || !localAudioPlaying()) return (lv = 0);
      meter.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
      const v = clamp(Math.sqrt(sum / buf.length) * 4.2, 0, 1);
      return (lv += (v - lv) * (v > lv ? 0.52 : 0.16));
    }

    function pumpMeter(seq) {
      if (meterRaf) { if (win && win.cancelAnimationFrame) win.cancelAnimationFrame(meterRaf); meterRaf = 0; }
      const tick = () => {
        meterRaf = 0;
        if (seq !== runSeq || !playing()) {
          lv = 0;
          listeners.onBeat(0);
          return;
        }
        const rms = level();
        if (localAudioPlaying() || (getVo() && getVo().playing())) {
          listeners.onBeat(rms > 0.04 ? rms : 0.14);
        }
        if (win && win.requestAnimationFrame) meterRaf = win.requestAnimationFrame(tick);
      };
      if (win && win.requestAnimationFrame) meterRaf = win.requestAnimationFrame(tick);
    }

    function playing() {
      if (busySynthCount > 0 || streamSpeakerActive > 0) return true;
      const vo = getVo();
      if (vo && vo.playing()) return true;
      if (localAudioPlaying()) return true;
      return false;
    }

    function stop() {
      runSeq += 1;
      busySynthCount = 0;
      streamSpeakerActive = 0;
      if (meterRaf && win && win.cancelAnimationFrame) { win.cancelAnimationFrame(meterRaf); meterRaf = 0; }
      const vo = getVo();
      if (vo) { try { vo.stop(); } catch (_) {} }
      activeSources.forEach((s) => { try { s.stop(0); } catch (_) {} });
      activeSources = [];
      endAt = 0;
      if (currentEl) {
        try { currentEl.pause(); currentEl.src = ''; } catch (_) {}
        currentEl = null;
      }
      if (win && win.speechSynthesis) {
        try { win.speechSynthesis.cancel(); } catch (_) {}
      }
      lv = 0;
      listeners.onBeat(0);
    }

    async function decodeAndPlay(bytes, textLen, seq, meta, rid) {
      const vo = getVo();
      if (vo && typeof vo.decodeAudio === 'function' && typeof vo.playBuffer === 'function') {
        try {
          const audioBuf = await vo.decodeAudio(bytes);
          if (seq !== runSeq || !audioBuf) return false;
          const waitMs = vo.playBuffer(audioBuf, rid || `r${seq}`);
          secs += audioBuf.duration;
          if (textLen > 12 && secs > 0.6) rate = clamp(rate * 0.6 + (textLen / secs) * 0.4, 10, 34);
          listeners.onStart({ ...meta, duration: audioBuf.duration, cps: Math.max(rate, vo.cps ? vo.cps() : rate) });
          pumpMeter(seq);
          if (!meta.nonBlocking) {
            await new Promise((resolve) => setTimeout(resolve, Math.max(30, waitMs)));
          }
          return true;
        } catch (_) { /* fallback below */ }
      }
      const a = ensureAudio();
      if (!a) return playBlobFallback(bytes, seq, meta);
      const ab = bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const audioBuf = await new Promise((res, rej) => {
        try {
          const p = a.decodeAudioData(ab, res, rej);
          if (p && typeof p.then === 'function') p.then(res, rej);
        } catch (err) { rej(err); }
      });
      if (seq !== runSeq) return false;
      const src = a.createBufferSource();
      src.buffer = audioBuf;
      src.connect(out);
      const now = a.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(1, now);
      const at = Math.max(endAt, now + 0.04);
      src.start(at);
      endAt = at + audioBuf.duration;
      secs += audioBuf.duration;
      if (textLen > 12 && secs > 0.6) rate = clamp(rate * 0.6 + (textLen / secs) * 0.4, 10, 34);
      activeSources.push(src);
      listeners.onStart({ ...meta, duration: audioBuf.duration, cps: rate });
      pumpMeter(seq);
      if (meta.nonBlocking) return true;
      await new Promise((resolve) => {
        src.onended = () => {
          activeSources = activeSources.filter((x) => x !== src);
          resolve();
        };
      });
      return true;
    }

    async function playBlobFallback(bytes, seq, meta) {
      if (!win || typeof Audio === 'undefined') return false;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
      const audio = new Audio(url);
      currentEl = audio;
      listeners.onStart(meta);
      let beatTimer = setInterval(() => {
        if (seq !== runSeq || audio.paused || audio.ended) { clearInterval(beatTimer); return; }
        listeners.onBeat(0.38 + 0.35 * Math.abs(Math.sin(Date.now() * 0.012)));
      }, 65);
      await new Promise((resolve) => {
        audio.onended = resolve;
        audio.onerror = resolve;
        audio.play().catch(resolve);
      });
      clearInterval(beatTimer);
      try { URL.revokeObjectURL(url); } catch (_) {}
      if (currentEl === audio) currentEl = null;
      return true;
    }

    function b64ToBytes(b64) {
      const bin = atob(b64);
      const outArr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) outArr[i] = bin.charCodeAt(i);
      return outArr;
    }

    function chunkBrowserText(raw, maxLen) {
      const limit = maxLen || 180;
      const clean = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!clean) return [];
      if (clean.length <= limit) return [clean];
      const out = [];
      let rest = clean;
      while (rest.length > limit) {
        let cut = -1;
        for (const sep of ['. ', '! ', '? ', '; ', ': ', ', ', ' ']) {
          const idx = rest.lastIndexOf(sep, limit);
          if (idx > Math.floor(limit * 0.35)) { cut = idx + sep.length; break; }
        }
        if (cut <= 0) cut = limit;
        const piece = rest.slice(0, cut).trim();
        if (piece) out.push(piece);
        rest = rest.slice(cut).trim();
      }
      if (rest) out.push(rest);
      return out;
    }

    async function speakBrowser(text, seq, meta) {
      if (!win || !win.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
        return false;
      }
      const chunks = chunkBrowserText(text, 180);
      if (!chunks.length) return false;
      const vs = win.speechSynthesis.getVoices() || [];
      const isFemale = (v) => /\b(female|zira|hazel|susan|samantha|victoria|kate|serena|aria|jenny|sonia|libby|natasha|catherine|karen|moira|tessa|fiona)\b/i.test(v.name || '');
      const isMale = (v) => !isFemale(v) && /\b(ryan|daniel|george|arthur|oliver|alfie|david|mark|andrew|guy|christopher|james|brian|paul|alex|thomas|male)\b/i.test(v.name || '');
      const pick = vs.find((v) => /en[-_]GB/i.test(v.lang) && isMale(v))
        || vs.find((v) => /^en/i.test(v.lang) && isMale(v))
        || vs.find((v) => /en[-_]GB/i.test(v.lang) && !isFemale(v))
        || vs.find((v) => /^en/i.test(v.lang) && !isFemale(v))
        || vs.find((v) => /en[-_]GB/i.test(v.lang))
        || vs.find((v) => /^en/i.test(v.lang))
        || vs[0];
      listeners.onStart({ ...meta, engine: 'browser', voice: pick ? pick.name : 'browser' });
      let anyOk = false;
      for (const part of chunks) {
        if (seq !== runSeq) break;
        const ok = await new Promise((resolve) => {
          let settled = false;
          let pulse = 0;
          let timer = 0;
          const finish = (v) => {
            if (settled) return;
            settled = true;
            if (pulse) clearInterval(pulse);
            if (timer) clearTimeout(timer);
            resolve(v);
          };
          try {
            const u = new SpeechSynthesisUtterance(part);
            if (pick) u.voice = pick;
            u.rate = 0.96;
            u.pitch = 0.92;
            pulse = setInterval(() => {
              if (seq !== runSeq || !win.speechSynthesis.speaking) {
                if (pulse) { clearInterval(pulse); pulse = 0; }
                return;
              }
              listeners.onBeat(0.32 + 0.32 * Math.abs(Math.sin(Date.now() * 0.014)));
            }, 85);
            // Guard against Chromium speechSynthesis silently dropping onend on long queues.
            timer = setTimeout(() => {
              try { win.speechSynthesis.cancel(); } catch (_) {}
              finish(false);
            }, Math.max(6000, part.length * 140 + 4000));
            u.onboundary = () => { if (seq === runSeq) listeners.onBeat(0.72); };
            u.onend = () => finish(true);
            u.onerror = () => finish(false);
            try { if (win.speechSynthesis.paused) win.speechSynthesis.resume(); } catch (_) {}
            win.speechSynthesis.speak(u);
          } catch (_) {
            finish(false);
          }
        });
        if (ok) anyOk = true;
      }
      return anyOk;
    }

    function resolveCfg(cfg) {
      cfg = cfg || {};
      const fromProfile = Object.keys(PERSONAS).find((k) => PERSONAS[k].profileId === String(cfg.profile || '')) || '';
      const wanted = String(cfg.persona || fromProfile || 'jarvis').toLowerCase();
      const personaKey = PERSONAS[wanted] ? wanted : 'jarvis';
      const def = PERSONAS[personaKey];
      const engine = (cfg.engine || 'auto').toLowerCase();
      const fishVoiceId = cfg.fishVoice || def.fishVoice;
      // A voice with no Fish Audio id uses Edge, never another voice's Fish id.
      const preferFish = !!fishVoiceId && (cfg.preferFish !== undefined ? !!cfg.preferFish : (engine === 'fish' || engine === 'auto'));
      const keepCues = engine === 'fish' || (engine === 'auto' && preferFish);
      return {
        persona: personaKey,
        engine,
        preferFish,
        keepCues,
        voice: cfg.voice || def.edgeVoice,
        profile: cfg.profile || def.profileId,
        rate: cfg.rate != null ? cfg.rate : def.rate,
        pitch: cfg.pitch != null ? cfg.pitch : def.pitch,
        fishVoice: fishVoiceId,
        fishModel: cfg.fishModel || def.fishModel,
      };
    }

    const ttsAudioCache = new Map();
    let serverVoiceDownUntil = 0;
    function cachePut(key, val) {
      if (!key || !val || val.aborted || val.kind === 'browser') return val;
      if (ttsAudioCache.size >= 40) {
        const oldest = ttsAudioCache.keys().next().value;
        if (oldest) ttsAudioCache.delete(oldest);
      }
      ttsAudioCache.set(key, val);
      return val;
    }

    async function synthesizeSentence(part, cfg, signal) {
      const rc = resolveCfg(cfg);
      const forServer = rc.keepCues ? part : stripCues(part);
      if (!forServer || !win || typeof fetch !== 'function') return null;
      const vo = getVo();
      const wantPcm = !!vo && (rc.engine === 'fish' || (rc.engine === 'auto' && rc.preferFish));
      const cacheKey = `${rc.persona}|${rc.engine}|${rc.voice}|${rc.fishVoice}|${wantPcm ? 'pcm' : 'mp3'}|${forServer}`;
      if (ttsAudioCache.has(cacheKey)) {
        return ttsAudioCache.get(cacheKey);
      }
      if (Date.now() < serverVoiceDownUntil) {
        return { kind: 'browser', text: stripCues(part), plainLen: stripCues(part).length };
      }
      busySynthCount += 1;
      try {
        try {
          const res = await fetch(apiUrl('/api/world/voice'), fetchOpts({
            op: wantPcm ? 'speak_pcm' : 'speak',
            text: forServer,
            engine: rc.engine,
            persona: rc.persona,
            profile: rc.profile,
            voice: rc.voice,
            fish_voice: rc.fishVoice,
            fish_model: rc.fishModel,
            rate: rc.rate,
            pitch: rc.pitch,
            prefer_fish: rc.preferFish,
            format: wantPcm ? 'pcm' : 'mp3',
          }, signal));
          if (res.ok) {
            const data = await res.json();
            if (data && data.pcm_b64) {
              return cachePut(cacheKey, {
                kind: 'pcm',
                pcm_b64: data.pcm_b64,
                rate: data.rate || 44100,
                engine: data.engine || 'fish',
                model: data.model,
                voice: data.voice || rc.fishVoice,
                text: forServer,
                plainLen: stripCues(forServer).length || forServer.length,
              });
            }
            if (data && data.audio_b64) {
              return cachePut(cacheKey, {
                kind: 'bytes',
                bytes: b64ToBytes(data.audio_b64),
                mime: data.mime || 'audio/mpeg',
                engine: data.engine,
                voice: data.voice,
                text: forServer,
                plainLen: stripCues(forServer).length || forServer.length,
              });
            }
          } else if (rc.engine === 'fish' || rc.engine === 'elevenlabs') {
            // If Fish or ElevenLabs isn't configured on this machine, immediately retry Edge (JARVIS male voice)
            // instead of dropping to /api/tts or Windows' default browser voice.
            const edgeRes = await fetch(apiUrl('/api/world/voice'), fetchOpts({
              op: 'speak',
              text: stripCues(part),
              engine: 'edge',
              persona: rc.persona,
              profile: rc.profile,
              voice: rc.voice,
              rate: rc.rate,
              pitch: rc.pitch,
              prefer_fish: false,
              format: 'mp3',
            }, signal));
            if (edgeRes.ok) {
              const ed = await edgeRes.json();
              if (ed && ed.audio_b64) {
                return cachePut(cacheKey, {
                  kind: 'bytes',
                  bytes: b64ToBytes(ed.audio_b64),
                  mime: ed.mime || 'audio/mpeg',
                  engine: ed.engine || 'edge',
                  voice: ed.voice || rc.voice,
                  text: stripCues(part),
                  plainLen: stripCues(part).length,
                });
              }
            }
          }
        } catch (err) {
          if (err && err.name === 'AbortError') return { aborted: true };
        }
        if (signal && signal.aborted) return { aborted: true };
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (signal && signal.aborted) return { aborted: true };
          try {
            const ttsRes = await fetch(apiUrl('/api/tts'), fetchOpts({
              text: rc.keepCues ? part : stripCues(part),
              voice: rc.voice,
              fish_voice: rc.fishVoice,
              persona: rc.persona,
              model: rc.fishModel,
              engine: rc.engine === 'fish' || (rc.engine === 'auto' && rc.preferFish) ? 'fish' : 'edge',
              format: wantPcm ? 'pcm' : 'mp3',
            }, signal));
            if (ttsRes.status === 429 && attempt === 0) {
              await new Promise((r) => setTimeout(r, 2100));
              continue;
            }
            if (ttsRes.ok) {
              const ct = (ttsRes.headers && ttsRes.headers.get('content-type')) || '';
              const ab = await ttsRes.arrayBuffer();
              if (ab && ab.byteLength > 0) {
                if (ct.includes('audio/pcm') && vo) {
                  const u8 = new Uint8Array(ab);
                  let bin = '';
                  for (let i = 0; i < u8.length; i += 8192) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
                  return cachePut(cacheKey, {
                    kind: 'pcm', pcm_b64: btoa(bin), rate: 44100,
                    engine: 'fish', voice: rc.fishVoice, text: forServer,
                    plainLen: stripCues(forServer).length || forServer.length,
                  });
                }
                return cachePut(cacheKey, {
                  kind: 'bytes', bytes: ab, mime: 'audio/mpeg',
                  engine: 'tts', voice: rc.voice, text: forServer,
                  plainLen: stripCues(forServer).length || forServer.length,
                });
              }
            }
            break;
          } catch (err) {
            if (err && err.name === 'AbortError') return { aborted: true };
            break;
          }
        }
        serverVoiceDownUntil = Date.now() + 20000;
        return { kind: 'browser', text: stripCues(part), plainLen: stripCues(part).length };
      } finally {
        busySynthCount = Math.max(0, busySynthCount - 1);
      }
    }

    async function schedulePrepared(item, seq, rid, waitPlayback = true) {
      if (!item || item.aborted || seq !== runSeq) return false;
      const vo = getVo();
      if (item.kind === 'pcm' && vo) {
        const remainMs = vo.handle({ id: rid, rate: item.rate || 44100, pcm: item.pcm_b64 });
        const durEstimate = (atob(item.pcm_b64).length / 2) / (item.rate || 44100);
        secs += durEstimate;
        if (item.plainLen > 12 && secs > 0.6) rate = clamp(rate * 0.6 + (item.plainLen / secs) * 0.4, 10, 34);
        listeners.onStart({ engine: item.engine, voice: item.voice, model: item.model, text: item.text, duration: durEstimate, cps: Math.max(rate, vo.cps ? vo.cps() : rate) });
        pumpMeter(seq);
        if (waitPlayback && remainMs > 0) {
          await new Promise((r) => setTimeout(r, Math.max(20, remainMs - 40)));
        }
        return true;
      }
      if (item.kind === 'bytes') {
        return decodeAndPlay(item.bytes, item.plainLen, seq, {
          engine: item.engine, voice: item.voice, text: item.text, nonBlocking: !waitPlayback,
        }, rid);
      }
      if (item.kind === 'browser') {
        return speakBrowser(item.text, seq, { text: item.text });
      }
      return false;
    }

    async function playBeat(cfg, seq, rid) {
      const now = Date.now();
      if (now - lastBeatAt < 12000) return false;
      if (!win || typeof fetch !== 'function') return false;
      const rc = resolveCfg(cfg);
      const fresh = BEATS.filter((p) => !recentBeats.includes(p));
      const pool = fresh.length ? fresh : BEATS;
      const phrase = pool[Math.floor(Math.random() * pool.length)] || BEATS[0];
      lastBeatAt = now;
      recentBeats = [...recentBeats, phrase].slice(-8);
      try {
        const res = await fetch(apiUrl('/api/world/voice'), fetchOpts({
          op: 'beat',
          phrase,
          persona: rc.persona,
          model: rc.fishModel,
        }));
        if (!res.ok || seq !== runSeq) return false;
        const data = await res.json();
        if (seq !== runSeq) return false;
        const vo = getVo();
        if (data.pcm_b64 && vo) {
          vo.handle({ id: rid, rate: data.rate || 24000, pcm: data.pcm_b64 });
          listeners.onStart({ engine: data.engine || 'beat-pack', voice: data.voice, text: phrase, beat: true, cps: rate });
          pumpMeter(seq);
          return true;
        }
        if (data.audio_b64) {
          return decodeAndPlay(b64ToBytes(data.audio_b64), phrase.length, seq, {
            engine: data.engine || 'beat-edge', voice: data.voice, text: phrase, beat: true, nonBlocking: true,
          }, rid);
        }
      } catch (_) {}
      return false;
    }

    async function speakText(rawText, cfg) {
      cfg = cfg || {};
      const seq = cfg.queue ? runSeq : (stop(), runSeq);
      const rid = cfg.id || `s${seq}`;
      const cleaned = speakable(rawText);
      if (!cleaned) return { ok: false, reason: 'empty', id: rid };
      streamSpeakerActive += 1;
      try {
        const sentences = [];
        const st = new SpeechText((line) => sentences.push(line));
        const tagFilter = new ControlTagFilter();
        const visible = tagFilter.push(rawText) + tagFilter.flush();
        st.push(visible);
        st.flush();
        const parts = sentences.length ? sentences : [cleaned];
        secs = 0;

        // Prefetch N+1 sentence in parallel while N synthesizes/plays
        const acCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        let nextPromise = synthesizeSentence(parts[0], cfg, acCtrl ? acCtrl.signal : undefined);
        let spokenChars = 0;
        for (let i = 0; i < parts.length; i += 1) {
          if (seq !== runSeq) break;
          const curPromise = nextPromise;
          nextPromise = i + 1 < parts.length
            ? synthesizeSentence(parts[i + 1], cfg, acCtrl ? acCtrl.signal : undefined)
            : null;
          try {
            const item = await curPromise;
            if (seq !== runSeq) break;
            if (item && !item.aborted) {
              const ok = await schedulePrepared(item, seq, rid, true);
              if (ok) spokenChars += item.plainLen || 0;
            }
          } catch (_) {
            // Keep reading remaining sentences even if one chunk fails to synthesize/decode
            try { await speakBrowser(parts[i], seq, { text: parts[i] }); } catch (_) {}
          }
        }
        if (seq === runSeq) {
          const vo = getVo();
          if (vo) {
            vo.handle({ id: rid, end: true, chars: spokenChars });
            await vo.waitFinished(rid);
          }
          lv = 0;
          listeners.onBeat(0);
          listeners.onEnd();
        } else if (acCtrl) {
          try { acCtrl.abort(); } catch (_) {}
        }
        return { ok: true, id: rid };
      } finally {
        streamSpeakerActive = Math.max(0, streamSpeakerActive - 1);
      }
    }

    // Streaming speaker for live LLM SSE turns (ControlTagFilter -> EchoFilter -> ReplyStream -> SpeechText -> pipelined prefetch)
    function createStreamSpeaker(cfg) {
      const rc = resolveCfg(cfg);
      if (!cfg || !cfg.queue) stop();
      const seq = runSeq;
      const rid = (cfg && cfg.id) || `stream_${seq}_${Date.now()}`;
      const acCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const sig = acCtrl ? acCtrl.signal : undefined;
      let ended = false, aborted = false, saidCount = 0, spokenChars = 0, beatTimer = null, beatFired = false;
      let streamReleased = false;
      streamSpeakerActive += 1;
      const releaseStream = () => {
        if (!streamReleased) {
          streamReleased = true;
          streamSpeakerActive = Math.max(0, streamSpeakerActive - 1);
        }
      };
      const pendingSynth = [];
      let drainChain = Promise.resolve();
      const onEmote = typeof cfg?.onEmote === 'function' ? cfg.onEmote : () => {};

      const cancelBeatTimer = () => { if (beatTimer) { clearTimeout(beatTimer); beatTimer = null; } };

      const speechTxt = new SpeechText((sentence) => {
        if (aborted || seq !== runSeq) return;
        saidCount += 1;
        cancelBeatTimer();
        const synthPromise = synthesizeSentence(sentence, cfg, sig);
        pendingSynth.push({ promise: synthPromise, sentence });
        drainChain = drainChain.then(async () => {
          if (aborted || seq !== runSeq) return;
          try {
            const item = await synthPromise;
            if (aborted || seq !== runSeq || !item || item.aborted) return;
            const vo = getVo();
            const nonBlock = !!(vo && (item.kind === 'pcm' || item.kind === 'bytes'));
            const ok = await schedulePrepared(item, seq, rid, !nonBlock);
            if (ok) spokenChars += item.plainLen || 0;
          } catch (_) {
            try { await speakBrowser(sentence, seq, { text: sentence }); } catch (_) {}
          }
        });
      });

      const replyStream = new ReplyStream((ev) => {
        if (ev.type === 'emote') { speechTxt.emote(ev.action); onEmote(ev.action); }
        else if (ev.type === 'text') { speechTxt.push(ev.text); }
      });
      const echoFilter = new EchoFilter();
      const tagFilter = new ControlTagFilter();

      return {
        id: rid,
        push(delta) {
          if (aborted || ended || seq !== runSeq || !delta) return;
          const stripped = tagFilter.push(delta);
          if (!stripped) return;
          const clean = echoFilter.push(stripped);
          if (clean) replyStream.push(clean);
        },
        endTurn() {
          if (aborted || ended) return;
          const tTail = tagFilter.flush();
          if (tTail) {
            const c = echoFilter.push(tTail);
            if (c) replyStream.push(c);
          }
          const tail = echoFilter.flush();
          if (tail) replyStream.push(tail);
          replyStream.endTurn();
        },
        noteThinking() {
          if (aborted || ended || beatFired || saidCount > 0 || beatTimer || seq !== runSeq) return;
          beatTimer = setTimeout(() => {
            beatTimer = null;
            if (!aborted && !ended && !beatFired && saidCount === 0 && seq === runSeq) {
              beatFired = true;
              playBeat(rc, seq, rid);
            }
          }, 700);
        },
        async finish() {
          if (aborted || ended) { releaseStream(); return { saidCount, id: rid }; }
          ended = true;
          cancelBeatTimer();
          try {
            const tTail = tagFilter.flush();
            if (tTail) {
              const c = echoFilter.push(tTail);
              if (c) replyStream.push(c);
            }
            const tail = echoFilter.flush();
            if (tail) replyStream.push(tail);
            replyStream.finish();
            speechTxt.flush();
            await drainChain;
            if (!aborted && seq === runSeq) {
              const vo = getVo();
              if (vo) {
                vo.handle({ id: rid, end: true, chars: spokenChars });
                await vo.waitFinished(rid);
              }
              lv = 0;
              listeners.onBeat(0);
              listeners.onEnd();
            }
            return { saidCount, spokenChars, id: rid };
          } finally {
            releaseStream();
          }
        },
        abort() {
          if (aborted) return;
          aborted = true;
          ended = true;
          releaseStream();
          cancelBeatTimer();
          if (acCtrl) { try { acCtrl.abort(); } catch (_) {} }
          if (seq === runSeq) stop();
        },
        waitFinished() {
          const vo = getVo();
          if (vo) return drainChain.then(() => vo.waitFinished(rid));
          return drainChain;
        },
        stats: () => ({ id: rid, saidCount, spokenChars, aborted, ended }),
      };
    }

    async function playUrl(url, meta) {
      stop();
      const seq = runSeq;
      try {
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) throw new Error('Could not load audio');
        const ab = await res.arrayBuffer();
        const ok = await decodeAndPlay(ab, (meta && meta.textLength) || 80, seq, meta || { engine: 'preview' });
        if (seq === runSeq) { listeners.onBeat(0); listeners.onEnd(); }
        return ok;
      } catch (err) {
        listeners.onError(err);
        return false;
      }
    }

    const localPlaying = () => busySynthCount > 0 || streamSpeakerActive > 0 || localAudioPlaying();

    if (win) {
      const vo = (win.Roamie ??= {}).voiceOut;
      if (vo && !vo.__assimilisSpeechBridged) {
        const origPlaying = vo.playing ? vo.playing.bind(vo) : () => false;
        const origLevel = vo.level ? vo.level.bind(vo) : () => 0;
        const origCps = vo.cps ? vo.cps.bind(vo) : () => rate;
        vo.__assimilisSpeechBridged = true;
        vo.playing = () => origPlaying() || !!localPlaying();
        vo.level = () => {
          if (origPlaying()) return origLevel();
          if (!localAudioPlaying()) return 0;
          if (meter && buf && ac && activeSources.length) {
            meter.getFloatTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
            return clamp(Math.sqrt(sum / buf.length) * 4.2, 0, 1);
          }
          return clamp(0.32 + 0.28 * Math.abs(Math.sin(Date.now() * 0.013)), 0, 1);
        };
        vo.cps = () => Math.max(origCps(), rate);
      }
    }

    return {
      speak: speakText,
      speakStream: createStreamSpeaker,
      createStreamSpeaker,
      playBeat: (cfg) => playBeat(cfg, runSeq, `beat_${runSeq}`),
      synthesizeSentence,
      playUrl,
      stop,
      playing,
      busy: () => busySynthCount > 0 || streamSpeakerActive > 0 || playing(),
      level,
      cps: () => {
        const vo = getVo();
        return vo && vo.cps ? Math.max(rate, vo.cps()) : rate;
      },
      waitFinished: (rid) => {
        const vo = getVo();
        return vo && vo.waitFinished ? vo.waitFinished(rid) : Promise.resolve();
      },
      unlock: () => !!ensureAudio(),
    };
  }

  // ---- Roamies JARVIS Arc-Reactor Renderer (520/260 golden-spiral particle sphere + Assimilis Neon Core) --------
  const sphere = (n) => Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.39996;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
  const DOTS_FULL = sphere(520);
  const DOTS_MINI = sphere(260);

  const GLYPH = {
    heart: ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'],
    bolt: ['...##', '..##.', '.##..', '#####', '..##.', '.##..', '##...'],
    clock: ['..###..', '.#...#.', '#..#..#', '#..##.#', '#.....#', '.#...#.', '..###..'],
    flame: ['..#...', '..##..', '.###.#', '.#####', '######', '##.###', '#...##', '.####.'],
    screen: ['#######', '#.....#', '#.###.#', '#.###.#', '#.....#', '#######', '..###..'],
  };

  const ARC_THEMES = {
    violet: { line: [144, 81, 225], glow: [230, 20, 120], hot: [255, 243, 251], bg: [10, 7, 18] },
    amber: { line: [232, 137, 42], glow: [255, 179, 71], hot: [255, 244, 224], bg: [14, 9, 5] },
    cyan: { line: [26, 167, 201], glow: [94, 231, 255], hot: [239, 252, 255], bg: [5, 12, 18] },
    graphite: { line: [141, 145, 153], glow: [122, 167, 238], hot: [246, 246, 247], bg: [17, 18, 20] },
  };
  const rgbStr = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  function mountArcReactor(host, opts) {
    opts = opts || {};
    const doc = host.ownerDocument || document;
    const win = doc.defaultView || root;
    const cv = doc.createElement('canvas');
    cv.className = 'jarvis-arc-canvas';
    cv.setAttribute('aria-hidden', 'true');
    host.appendChild(cv);

    const reduced = () => {
      try { return !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); }
      catch (_) { return false; }
    };

    const S = {
      mode: opts.mode || 'idle', // idle | listen | think | talk | control
      theme: ARC_THEMES[opts.theme] || ARC_THEMES.violet,
      mini: opts.size === 'mini',
      voice: 0,
      spin: 0,
      t: 0,
      lastTs: Date.now(),
      act: null,
      actAt: 0,
      actDur: 2.2,
      raf: 0,
      running: false,
      hidden: false,
      w: 0,
      h: 0,
      dpr: 1,
      look: [0, 0],
      frames: 0,
    };

    function size() {
      const w = host.clientWidth || opts.width || (S.mini ? 88 : 220);
      const h = host.clientHeight || opts.height || (S.mini ? 88 : 220);
      const dpr = Math.min(2, (win && win.devicePixelRatio) || 1);
      if (w !== S.w || h !== S.h || dpr !== S.dpr) {
        S.w = w; S.h = h; S.dpr = dpr;
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      return w > 0 && h > 0;
    }

    function level() {
      const t = S.t;
      if (S.mode === 'talk' && S.voice > 0.01) return clamp(0.28 + S.voice * 0.85, 0, 1);
      if (S.mode === 'talk') return clamp(0.42 + 0.32 * Math.abs(Math.sin(t * 11.3)) * Math.abs(Math.sin(t * 2.9 + 1)), 0, 1);
      if (S.mode === 'listen') return clamp(0.34 + 0.28 * Math.abs(Math.sin(t * 4.1)), 0, 1);
      if (S.mode === 'think' || S.mode === 'control') return 0.34;
      return 0.12 + 0.05 * Math.sin(t * 1.4);
    }

    function draw() {
      if (!size()) return;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const still = reduced();
      const C = S.theme;
      const w = S.w, h = S.h;
      const cx = w / 2, cy = h / 2;
      const rad = Math.min(w, h) * 0.34;
      const t = still ? 0 : S.t;
      const v = level();

      ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Ambient reactor aura
      const bg = ctx.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad * 1.45);
      bg.addColorStop(0, rgbStr(C.glow, 0.35 + v * 0.25));
      bg.addColorStop(0.45, rgbStr(C.line, 0.24));
      bg.addColorStop(1, rgbStr(C.line, 0));
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      ctx.globalCompositeOperation = 'lighter';

      // Counter-rotating segmented arc-reactor rings
      const rings = [
        [rad * 1.24, 10, 0.7, 2.2, C.line, 0.65],
        [rad * 1.08, 24, -1.1, 1.4, C.glow, 0.75],
        [rad * 0.90, 6, 0.45, 2.6, C.hot, 0.55],
      ];
      rings.forEach(([rr, segs, dir, lw, col, alpha]) => {
        const pulse = rr * (1 + v * 0.08);
        const baseA = t * dir * (S.mode === 'think' || S.mode === 'control' ? 1.8 : 0.7);
        ctx.strokeStyle = rgbStr(col, alpha);
        ctx.lineWidth = S.mini ? lw * 0.85 : lw;
        for (let s = 0; s < segs; s += 1) {
          const a0 = baseA + (s / segs) * TAU;
          ctx.beginPath();
          ctx.arc(cx, cy, pulse, a0, a0 + (TAU / segs) * 0.56);
          ctx.stroke();
        }
      });

      // Diagonal HUD bracket ticks
      ctx.strokeStyle = rgbStr(C.hot, 0.45 + v * 0.35);
      ctx.lineWidth = S.mini ? 1.2 : 1.8;
      for (let q = 0; q < 4; q += 1) {
        const a = q * (TAU / 4) + TAU / 8 - t * 0.22;
        const r1 = rad * 1.32, r2 = rad * 1.42;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.stroke();
      }

      // Golden-spiral 3D particle sphere (Roamies Jarvis globe with voice ripple deformation)
      const dots = S.mini ? DOTS_MINI : DOTS_FULL;
      const yaw = S.spin + S.look[0] * 0.45;
      const pitch = -0.38 + S.look[1] * 0.22;
      const cyw = Math.cos(yaw), syw = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const wavy = S.mode === 'talk' || S.mode === 'listen' ? v : 0.14;
      const breath = 1 + 0.018 * Math.sin(t * 1.6);

      for (let i = 0; i < dots.length; i += 1) {
        const p = dots[i];
        const band = Math.sin(p[1] * 7 - t * (S.mode === 'talk' ? 9 : 3)) * 0.5
          + Math.sin(Math.atan2(p[2], p[0]) * 5 + t * 4) * 0.5;
        const r = rad * 0.78 * breath * (1 + wavy * 0.18 * band);
        const x = p[0] * cyw + p[2] * syw;
        let z = -p[0] * syw + p[2] * cyw;
        const y = p[1] * cp - z * sp;
        z = p[1] * sp + z * cp;
        const px = cx + x * r;
        const py = cy + y * r;
        if (z < -0.18) {
          ctx.fillStyle = rgbStr(C.line, 0.24);
          ctx.fillRect(px - 0.7, py - 0.7, 1.4, 1.4);
          continue;
        }
        const lam = clamp(-x * 0.45 - y * 0.6 + z * 0.66, 0, 1);
        const alpha = clamp(0.32 + lam * 0.55 + Math.max(0, band) * wavy * 0.45, 0.2, 1);
        const sz = (S.mini ? 1.5 : 2.1) + lam * (S.mini ? 0.9 : 1.4);
        ctx.fillStyle = z > 0.65 ? rgbStr(C.hot, alpha) : rgbStr(C.glow, alpha);
        ctx.beginPath();
        ctx.arc(px, py, sz * 0.5, 0, TAU);
        ctx.fill();
      }

      // Reactor core heart
      const hr = rad * (0.20 + v * 0.09);
      const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, hr * 2.2);
      coreGrad.addColorStop(0, rgbStr(C.hot, 1));
      coreGrad.addColorStop(0.38, rgbStr(C.glow, 0.9));
      coreGrad.addColorStop(1, rgbStr(C.line, 0));
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, hr * 2.2, 0, TAU);
      ctx.fill();

      // Thinking / screen-control scanner arc
      if (S.mode === 'think' || S.mode === 'control') {
        const sweep = t * 3.4;
        ctx.strokeStyle = rgbStr(S.mode === 'control' ? C.glow : C.hot, 0.95);
        ctx.lineWidth = S.mini ? 2.2 : 3;
        ctx.beginPath();
        ctx.arc(cx, cy, rad * 1.24, sweep - 0.55, sweep);
        ctx.stroke();
      }

      // HUD readout glyph when an act/moment is active (heart, bolt, clock, flame, screen)
      if (S.act && GLYPH[S.act]) {
        const elapsed = (Date.now() - S.actAt) / 1000;
        if (elapsed >= S.actDur) {
          S.act = null;
        } else {
          const rows = GLYPH[S.act];
          const open = smooth(elapsed / 0.22) * (1 - smooth((elapsed - (S.actDur - 0.2)) / 0.2));
          if (open > 0.02) {
            const cell = S.mini ? 1.6 : 2.6;
            const gx = cx + rad * 0.85;
            const gy = cy - rad * 0.72;
            ctx.fillStyle = rgbStr(C.hot, 0.92 * open);
            rows.forEach((row, rIdx) => {
              for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
                if (row[cIdx] === '#') ctx.fillRect(gx + cIdx * cell, gy + rIdx * cell, cell * 0.85, cell * 0.85);
              }
            });
          }
        }
      }

      ctx.globalCompositeOperation = 'source-over';
      S.frames += 1;
    }

    function step() {
      S.raf = 0;
      if (!S.running || S.hidden) return;
      const now = Date.now();
      const dt = clamp((now - S.lastTs) / 1000, 0.005, 0.08);
      S.lastTs = now;
      S.t += dt;
      const spinRate = S.mode === 'think' ? 1.8 : S.mode === 'control' ? 2.2 : S.mode === 'talk' ? 0.9 : 0.35;
      S.spin += spinRate * dt;
      S.voice *= 0.86;
      draw();
      if (!reduced() && win && win.requestAnimationFrame) S.raf = win.requestAnimationFrame(step);
    }

    const onVis = () => {
      S.hidden = !!doc.hidden;
      if (S.hidden && S.raf && win && win.cancelAnimationFrame) { win.cancelAnimationFrame(S.raf); S.raf = 0; }
      else if (!S.hidden && S.running) { S.lastTs = Date.now(); step(); }
    };
    if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', onVis);

    return {
      setMode(m) {
        S.mode = ['idle', 'listen', 'think', 'talk', 'control'].includes(m) ? m : 'idle';
        if (reduced()) draw();
      },
      setBeat(rms) {
        S.voice = Math.max(S.voice, clamp(Number(rms) || 0, 0, 1));
        if (reduced()) draw();
      },
      setAct(icon, dur) {
        if (GLYPH[icon]) { S.act = icon; S.actAt = Date.now(); S.actDur = Number(dur) || 2.4; }
      },
      setTheme(name) {
        S.theme = ARC_THEMES[name] || ARC_THEMES.violet;
        draw();
      },
      start() {
        if (S.running) return;
        S.running = true; S.hidden = !!(doc && doc.hidden); S.lastTs = Date.now();
        draw();
        if (!reduced() && !S.hidden && win && win.requestAnimationFrame) S.raf = win.requestAnimationFrame(step);
      },
      stop() {
        S.running = false;
        if (S.raf && win && win.cancelAnimationFrame) { win.cancelAnimationFrame(S.raf); S.raf = 0; }
      },
      redraw: draw,
      stats: () => ({ frames: S.frames, mode: S.mode, mini: S.mini }),
      canvas: cv,
      destroy() {
        this.stop();
        if (doc && doc.removeEventListener) doc.removeEventListener('visibilitychange', onVis);
        try { host.removeChild(cv); } catch (_) {}
      },
    };
  }

  // ---- Live Animated SVG Charting (line/area & bar gauges inside Core / Companion HUD) ------------------------------
  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderSparkChart(host, opts) {
    opts = opts || {};
    const series = Array.isArray(opts.series) ? opts.series : [];
    const w = opts.width || 340;
    const h = opts.height || 104;
    const padX = 10, padY = 12;
    const innerW = w - padX * 2, innerH = h - padY * 2;
    const defs = [], paths = [], legend = [];

    series.forEach((s, idx) => {
      const vals = (Array.isArray(s.values) && s.values.length ? s.values : [0]).map((v) => Number(v) || 0);
      const min = s.min != null ? s.min : 0;
      const max = s.max != null ? s.max : Math.max(100, ...vals, 1);
      const span = Math.max(1e-6, max - min);
      const color = s.color || ['#e61478', '#9051e1', '#5ee7ff', '#ffb347'][idx % 4];
      const pts = vals.map((v, i) => {
        const x = padX + (vals.length === 1 ? innerW / 2 : (i / (vals.length - 1)) * innerW);
        const y = padY + innerH - clamp((v - min) / span, 0, 1) * innerH;
        return [Number(x.toFixed(1)), Number(y.toFixed(1))];
      });
      const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(' ');
      const areaD = `${lineD} L${pts[pts.length - 1][0]},${padY + innerH} L${pts[0][0]},${padY + innerH} Z`;
      const gid = `jcg_${idx}_${Math.random().toString(36).slice(2, 7)}`;
      defs.push(`<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${esc(color)}" stop-opacity="0.34"/><stop offset="100%" stop-color="${esc(color)}" stop-opacity="0.02"/></linearGradient>`);
      paths.push(`<path d="${areaD}" fill="url(#${gid})"/>`);
      paths.push(`<path class="jarvis-chart-line" d="${lineD}" fill="none" stroke="${esc(color)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
      const last = pts[pts.length - 1];
      paths.push(`<circle cx="${last[0]}" cy="${last[1]}" r="3.4" fill="${esc(color)}" stroke="#090713" stroke-width="1.4"/>`);
      const cur = s.current != null ? s.current : `${Math.round(vals[vals.length - 1])}${s.unit || ''}`;
      legend.push(`<span class="jarvis-chart-pill"><i style="background:${esc(color)}"></i>${esc(s.label || '')} <b>${esc(cur)}</b></span>`);
    });

    const grid = [0.25, 0.5, 0.75].map((f) => {
      const y = (padY + innerH * f).toFixed(1);
      return `<line x1="${padX}" y1="${y}" x2="${w - padX}" y2="${y}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 3"/>`;
    }).join('');

    const html = `
      <div class="jarvis-live-chart">
        ${opts.title ? `<div class="jarvis-chart-head"><span>${esc(opts.title)}</span><div class="jarvis-chart-legend">${legend.join('')}</div></div>` : ''}
        <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(opts.title || 'Live Telemetry Chart')}">
          <defs>${defs.join('')}</defs>
          ${grid}
          ${paths.join('')}
        </svg>
      </div>`;
    if (host && typeof host === 'object' && 'innerHTML' in host) {
      host.innerHTML = html;
      const lines = host.querySelectorAll ? host.querySelectorAll('.jarvis-chart-line') : [];
      lines.forEach((ln) => {
        try {
          const len = ln.getTotalLength ? ln.getTotalLength() : 0;
          if (len > 0 && ln.style) {
            ln.style.strokeDasharray = `${len}`;
            ln.style.strokeDashoffset = `${len}`;
            if (typeof requestAnimationFrame === 'function') {
              requestAnimationFrame(() => {
                ln.style.transition = 'stroke-dashoffset 0.75s cubic-bezier(0.22, 1, 0.36, 1)';
                ln.style.strokeDashoffset = '0';
              });
            }
          }
        } catch (_) {}
      });
    }
    return html;
  }

  function renderBarChart(host, opts) {
    opts = opts || {};
    const items = Array.isArray(opts.items) ? opts.items : [];
    const rows = items.map((it, idx) => {
      const max = Math.max(1e-6, Number(it.max) || 100);
      const val = Number(it.value) || 0;
      const pct = clamp((val / max) * 100, 0, 100);
      const color = it.color || ['#e61478', '#9051e1', '#5ee7ff', '#ffb347'][idx % 4];
      return `
        <div class="jarvis-bar-row">
          <div class="jarvis-bar-meta"><span>${esc(it.label || '')}</span><b>${esc(it.display != null ? it.display : `${Math.round(pct)}%`)}</b></div>
          <div class="jarvis-bar-track"><div class="jarvis-bar-fill" style="width:${pct.toFixed(1)}%;background:${esc(color)}"></div></div>
        </div>`;
    }).join('');
    const html = `
      <div class="jarvis-bar-chart">
        ${opts.title ? `<div class="jarvis-chart-title">${esc(opts.title)}</div>` : ''}
        ${rows}
      </div>`;
    if (host && typeof host === 'object' && 'innerHTML' in host) host.innerHTML = html;
    return html;
  }

  function createStreamSpeaker(engine, cfg) {
    if (engine && typeof engine.speakStream === 'function') return engine.speakStream(cfg);
    return createSpeechEngine({}).speakStream(cfg);
  }

  // ---- AssimilisHands: Screen Vision, Typing & Companion Action Runner (MIT adapted from components/assimilis-desktop/lib/hands.js) ----
  const HANDS_ACTIONS = ['click', 'double_click', 'right_click', 'click_text', 'fill', 'select', 'type', 'key', 'scroll', 'open', 'wait'];
  const HANDS_MAX_STEPS = 12;
  const HANDS_HINT = [
    '<desktop_hint>You are Assimilis on the person\'s computer.',
    'ONLY use <desktop_actions>{"goal":"…","done":false,"risky":false,"steps":[…]}</desktop_actions> to click or fill controls INSIDE the Assimilis UI page itself (using the numbered CONTROLS list below):',
    '{"do":"click","control":N,"why":"…"}, {"do":"fill","control":N,"text":"…"}, {"do":"click_text","text":"exact visible words"}, {"do":"select","control":N,"option":"…"}, {"do":"scroll","dy":-5..5}, {"do":"key","keys":"enter|tab|esc"}, {"do":"wait","ms":500-3000}.',
    'NEVER use <desktop_actions> to open or control external websites (YouTube, Google, GitHub, etc.), web browsers, files, or external Windows apps — <desktop_actions> CANNOT see or interact with external websites.',
    'For ANY external website, browser navigation, clicking videos/links, or PC/file task, ALWAYS use your real terminal/browser tools (scripts/assimilis_pc.py browser open/type/links/click/read/screenshot, browser_exec, computer_use, write_file) so you launch a real visible Chrome window, inspect the loaded page, and act directly on real elements.',
    'When finished with Assimilis UI steps set "done":true with no steps.</desktop_hint>',
  ].join(' ');
  const HANDS_BOTH_NOTE = 'If they only asked a question, answer directly without <desktop_actions>. Use <desktop_actions> ONLY for controls inside the Assimilis UI page; for external websites, browsers, apps, or files, ALWAYS use your real browser/terminal/file tools instead of <desktop_actions>.';
  const HANDS_GUIDE_NOTE = 'GUIDE MODE: the person will do the steps themselves. Give only the NEXT single step with a short "why"; set "done":true when finished.';

  const handsClip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);
  const handsFrac = (v) => { const n = Number(v); return n >= 0 && n <= 1 ? n : null; };

  function cleanStep(s) {
    if (!s || typeof s !== 'object' || !HANDS_ACTIONS.includes(s.do)) return null;
    const why = handsClip(s.why, 80);
    if (s.do === 'click' || s.do === 'double_click' || s.do === 'right_click') {
      const control = Number.isInteger(s.control) && s.control >= 0 && s.control < 400 ? s.control : null;
      if (control != null) return { do: s.do, control, why };
      const x = handsFrac(s.x), y = handsFrac(s.y);
      return x == null || y == null ? null : { do: s.do, x, y, why };
    }
    if (s.do === 'click_text') {
      const text = handsClip(s.text, 80).trim();
      return text ? { do: 'click_text', text, near: handsClip(s.near, 80).trim(), why: why || text } : null;
    }
    if (s.do === 'select') {
      const control = Number.isInteger(s.control) && s.control >= 0 && s.control < 400 ? s.control : null;
      const option = handsClip(s.option, 120).trim();
      return control != null && option ? { do: 'select', control, option, why } : null;
    }
    if (s.do === 'fill') {
      const control = Number.isInteger(s.control) && s.control >= 0 && s.control < 400 ? s.control : null;
      const text = handsClip(s.text, 2000);
      return control != null && text ? { do: 'fill', control, text, why } : null;
    }
    if (s.do === 'type') { const text = handsClip(s.text, 2000); return text ? { do: 'type', text, why } : null; }
    if (s.do === 'key') {
      const keys = String(s.keys || '').toLowerCase().replace(/\s+/g, '');
      return /^((ctrl|alt|shift|cmd|win)\+){0,3}([a-z0-9]|f([1-9]|1[0-2])|enter|tab|esc|escape|space|backspace|delete|up|down|left|right|home|end|pageup|pagedown)$/.test(keys)
        ? { do: 'key', keys, why } : null;
    }
    if (s.do === 'scroll') {
      const dy = Math.max(-10, Math.min(10, Math.round(Number(s.dy) || 0)));
      return dy ? { do: 'scroll', dy, times: s.to_end ? 12 : 1, why } : null;
    }
    if (s.do === 'open') {
      const target = handsClip(s.target, 500).trim();
      if (!target) return null;
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^(https?|mailto):/i.test(target)) return null;
      return { do: 'open', target, why };
    }
    if (s.do === 'wait') return { do: 'wait', ms: Math.max(200, Math.min(5000, Number(s.ms) || 1000)), why };
    return null;
  }

  const HANDS_ALWAYS_ASK = /\b(pay|buy|purchase|order|checkout|subscribe|unsubscribe|delete|remove|erase|format|uninstall|install|transfer|withdraw|sign out|log ?out|confirm)\b/i;
  const HANDS_SOCIAL = /\b(post|publish|send|submit|comment|reply|tweet|share|message)\b/i;
  const HANDS_MONEY = /\b(pay|buy|purchase|order|checkout|subscribe|transfer|withdraw)\b/i;
  function isRisky(step, plan, userText, allowExplicit, fullAuto) {
    const typed = step.do === 'type' || step.do === 'fill';
    const words = [step.why, typed ? '' : step.text, step.target].filter(Boolean).join(' ');
    if (fullAuto) return HANDS_MONEY.test(words) && !HANDS_MONEY.test(String(userText || ''));
    if (HANDS_ALWAYS_ASK.test(words)) return true;
    const asked = !!allowExplicit && HANDS_SOCIAL.test(String(userText || ''));
    if (HANDS_SOCIAL.test(words)) return !asked;
    if (plan && plan.risky) return !asked;
    return false;
  }

  function extractActions(answer) {
    const raw = String(answer || '');
    const m = raw.match(/<desktop_actions>([\s\S]*?)<\/desktop_actions>/i);
    const text = raw.replace(/<desktop_actions>[\s\S]*?<\/desktop_actions>/gi, '').replace(/<desktop_actions>[\s\S]*$/i, '').trim();
    if (!m) {
      const cut = /<desktop_actions>/i.test(raw);
      return { text, goal: '', done: false, risky: false, steps: [], found: cut, broken: cut };
    }
    try {
      const d = JSON.parse(m[1].trim().replace(/^```(?:json)?|```$/g, ''));
      const steps = (Array.isArray(d.steps) ? d.steps : []).map(cleanStep).filter(Boolean).slice(0, HANDS_MAX_STEPS);
      return { text, goal: handsClip(d.goal, 200), done: !!d.done, risky: !!d.risky, steps, found: true };
    } catch (_) {
      return { text, goal: '', done: false, risky: false, steps: [], found: true, broken: true };
    }
  }

  function stripCall(text) {
    return String(text || '').replace(/^\s*((hey|hi|ok|okay|all right|alright|right|so|yo|um|uh)[\s,.!]+)*((jarvis|assimilis|assimilus|assimilate|buddy|computer)[\s,.!:]+)?((all right|alright|ok|okay|so)[\s,.!]+)?/i, '').trim();
  }
  function looksLikeAction(text) {
    const t = stripCall(text);
    return /^\s*(please\s+)?(open|go to|click|type|search|play|pause|scroll|comment|reply|post|send|fill|log ?in|sign in|download|install|close|find|watch|like|subscribe|write|show me where|navigate|press|select|copy|paste|do)\b/i.test(String(t || ''))
      || /\b(on my (screen|computer|pc|laptop)|for me on|in (chrome|brave|edge|firefox|youtube|excel|word|outlook|access))\b/i.test(String(t || ''));
  }
  function wantsScreen(text) {
    const t = stripCall(text);
    return looksLikeAction(t)
      || /\b(this|these|those|that one|here|right here|what'?s on (my|the) screen|see (my|the) screen|on (my|the) screen|this (page|video|site|tab|window|app|file|picture|image|photo|chart|code|email|document))\b/i.test(t)
      || /\b(can|could|would|will) you\b.{0,40}\b(open|set|scale|resize|change|make|play|find|search|click|type|fill|draft|write|reply|comment|turn|put|move|close|go|pick|choose|select|add|remove|rename|save|download|upload|start|stop|mute|unmute|zoom|crop|rotate|book|order|check)\b/i.test(t)
      || /\b(on|in|from) (youtube|spotify|google|chrome|edge|firefox|gmail|outlook|excel|word|powerpoint|photoshop|canva|figma|notion|slack|discord|whatsapp|netflix|amazon)\b/i.test(t)
      || /\b(i want|i need|put on|play me|find me|show me)\b.{0,60}\b(music|song|video|playlist|mix|podcast)\b/i.test(t);
  }
  function agentTask(text) {
    const m = String(text || '').match(/^\s*(?:please\s+)?(?:send|start|launch|get|have)\s+(?:an?\s+|my\s+)?(?:background\s+)?agent\s+(?:to|that|for|and)\s+([\s\S]{3,})$/i);
    return m ? m[1].trim() : '';
  }
  function looksLikeGuide(text) {
    return /^\s*(please\s+)?(show me how|how do i|how can i|how to|teach me|guide me|walk me through|where do i|where is)\b/i.test(String(text || ''));
  }
  function describeStep(step) {
    const where = step.why ? ' (' + step.why + ')' : '';
    switch (step.do) {
      case 'click_text': return 'Click "' + step.text + '"' + (step.near ? ' near "' + step.near + '"' : '');
      case 'select': return 'Choose "' + step.option + '"' + where;
      case 'fill': return 'Fill' + where + ' with "' + step.text.slice(0, 40) + (step.text.length > 40 ? '…' : '') + '"';
      case 'click': return 'Click' + where;
      case 'double_click': return 'Double-click' + where;
      case 'right_click': return 'Right-click' + where;
      case 'type': return 'Type "' + step.text.slice(0, 60) + (step.text.length > 60 ? '…' : '') + '"';
      case 'key': return 'Press ' + step.keys;
      case 'scroll': return 'Scroll ' + (step.dy > 0 ? 'down' : 'up');
      case 'open': return 'Open ' + step.target;
      case 'wait': return 'Wait ' + (step.ms / 1000).toFixed(1) + ' s';
      default: return step.do;
    }
  }
  const HANDS_NEVER_APPS = /^(cmd|powershell|pwsh|windowsterminal|wt|conhost|openconsole|bash|wsl|terminal|iterm2?|warp|alacritty|kitty|regedit|taskmgr|mmc|systemsettings|control|system ?settings|system ?preferences|keychain ?access|1password|bitwarden|lastpass|keepass(xc)?|dashlane|msiexec|installer|setup|script ?editor|activity ?monitor|resmon|perfmon|gpedit|secpol|diskmgmt|services)(\.exe)?$/i;
  function isBlockedApp(name) { return HANDS_NEVER_APPS.test(String(name || '').trim()); }

  function controlsText(ui) {
    if (!ui || !Array.isArray(ui.controls) || !ui.controls.length) return '';
    const lines = ui.controls.slice(0, 160).map((c) => `${c.i}: ${c.type}${c.name ? ' "' + String(c.name).slice(0, 60) + '"' : ''}${c.value ? ' = "' + String(c.value).slice(0, 40) + '"' : ''}`);
    return `CONTROLS in "${String(ui.title || '').slice(0, 80)}" (${ui.app || '?'}):\n` + lines.join('\n');
  }
  function findByText(ui, text, near) {
    if (!ui || !Array.isArray(ui.controls)) return null;
    const want = String(text || '').trim().toLowerCase();
    if (!want) return null;
    const named = ui.controls.filter((c) => c.w > 0 && c.h > 0 && c.name);
    let hits = named.filter((c) => c.name.trim().toLowerCase() === want);
    if (!hits.length) hits = named.filter((c) => c.name.toLowerCase().includes(want));
    if (!hits.length) return null;
    if (near && hits.length > 1) {
      const anchor = named.find((c) => c.name.toLowerCase().includes(String(near).toLowerCase()));
      if (anchor) {
        const ax = anchor.x + anchor.w / 2, ay = anchor.y + anchor.h / 2;
        hits.sort((a, b) => Math.hypot(a.x + a.w / 2 - ax, a.y + a.h / 2 - ay) - Math.hypot(b.x + b.w / 2 - ax, b.y + b.h / 2 - ay));
      }
    }
    return hits[0];
  }
  function controlPoint(ui, index) {
    const c = ui && Array.isArray(ui.controls) ? ui.controls.find((x) => x.i === index) : null;
    if (!c || !(c.w > 0 && c.h > 0)) return null;
    return { x: Math.round(c.x + c.w / 2), y: Math.round(c.y + c.h / 2) };
  }

  // Live Browser Screen Vision & Automation
  let _handsCursorEl = null, _handsCursorHideTimer = 0;
  function ensureHandsCursor() {
    if (typeof document === 'undefined' || !document.body) return null;
    if (_handsCursorEl && _handsCursorEl.isConnected) return _handsCursorEl;
    const el = document.createElement('div');
    el.id = 'awHandsCursor';
    el.className = 'jarvis-hands-cursor';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="jhc-ring"></div><div class="jhc-dot"></div><div class="jhc-label"></div>';
    document.body.appendChild(el);
    _handsCursorEl = el;
    return el;
  }
  function showCursor(x, y, label = '') {
    const el = ensureHandsCursor();
    if (!el) return;
    if (_handsCursorHideTimer) { clearTimeout(_handsCursorHideTimer); _handsCursorHideTimer = 0; }
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    const lbl = el.querySelector('.jhc-label');
    if (lbl) lbl.textContent = label || '';
    el.classList.add('on');
    try {
      const ag = root?.Roamie?.tiles?.find((t) => t.creature?.agent)?.creature?.agent;
      ag?.hand?.at?.(x, y);
    } catch (_) {}
  }
  function hideCursor(delayMs = 1200) {
    if (!_handsCursorEl) return;
    if (_handsCursorHideTimer) clearTimeout(_handsCursorHideTimer);
    _handsCursorHideTimer = setTimeout(() => {
      _handsCursorHideTimer = 0;
      _handsCursorEl?.classList.remove('on', 'pulse');
      try {
        const ag = root?.Roamie?.tiles?.find((t) => t.creature?.agent)?.creature?.agent;
        ag?.hand?.end?.();
      } catch (_) {}
    }, delayMs);
  }
  function pulseCursor() {
    if (!_handsCursorEl) return;
    _handsCursorEl.classList.remove('pulse');
    void _handsCursorEl.offsetWidth;
    _handsCursorEl.classList.add('pulse');
  }
  function scanControls(docRef) {
    const d = docRef || (typeof document !== 'undefined' ? document : null);
    if (!d) return { title: '', app: 'headless', controls: [] };
    const sel = 'button, a[href], input, textarea, select, [role="button"], [tabindex]:not([tabindex="-1"]), [contenteditable="true"], .world-obj, .core-hud-win .core-hud-pill';
    const els = Array.from(d.querySelectorAll(sel));
    const controls = [];
    for (const el of els) {
      if (controls.length >= 160) break;
      if (el.closest('.jarvis-hands-cursor')) continue;
      const r = el.getBoundingClientRect();
      if (!(r.width > 4 && r.height > 4)) continue;
      if (r.right < 0 || r.bottom < 0 || r.left > (d.defaultView?.innerWidth || 2000) || r.top > (d.defaultView?.innerHeight || 2000)) continue;
      const cs = d.defaultView?.getComputedStyle?.(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) continue;
      const tag = (el.tagName || '').toLowerCase();
      const role = el.getAttribute('role') || '';
      const type = tag === 'input' ? `input[${el.type || 'text'}]` : (role || tag);
      const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.dataset?.objName || el.getAttribute('placeholder') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const value = ('value' in el && el.type !== 'password') ? String(el.value || '').slice(0, 60) : (el.isContentEditable ? (el.textContent || '').slice(0, 60) : '');
      controls.push({
        i: controls.length,
        type,
        name,
        value,
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
        el,
      });
    }
    return {
      title: String(d.title || 'Assimilis'),
      app: 'Assimilis Browser UI',
      width: d.defaultView?.innerWidth || 0,
      height: d.defaultView?.innerHeight || 0,
      controls,
    };
  }
  function captureScreenSnapshot(docRef) {
    const ui = scanControls(docRef);
    const d = docRef || (typeof document !== 'undefined' ? document : null);
    let dataUrl = '';
    if (d) {
      try {
        const w = d.defaultView?.innerWidth || 1280, h = d.defaultView?.innerHeight || 800;
        const cv = d.createElement('canvas');
        const scale = Math.min(1, 960 / Math.max(w, 1));
        cv.width = Math.max(1, Math.round(w * scale));
        cv.height = Math.max(1, Math.round(h * scale));
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#06040e';
        ctx.fillRect(0, 0, cv.width, cv.height);
        d.querySelectorAll('canvas').forEach((c) => {
          if (!c.width || !c.height || c.closest('.jarvis-hands-cursor')) return;
          const r = c.getBoundingClientRect();
          if (r.width <= 1 || r.height <= 1) return;
          try { ctx.drawImage(c, r.left * scale, r.top * scale, r.width * scale, r.height * scale); } catch (_) {}
        });
        ctx.strokeStyle = 'rgba(230,20,120,0.45)';
        ctx.lineWidth = 1;
        ctx.font = '10px monospace';
        for (const c of ui.controls.slice(0, 60)) {
          ctx.strokeRect(c.x * scale, c.y * scale, c.w * scale, c.h * scale);
          if (c.name) { ctx.fillStyle = 'rgba(247,243,255,0.75)'; ctx.fillText(`${c.i}:${c.name.slice(0, 18)}`, c.x * scale + 3, c.y * scale + 11); }
        }
        dataUrl = cv.toDataURL('image/png');
      } catch (_) {}
    }
    return { ui, controlsPrompt: controlsText(ui), dataUrl };
  }
  const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
  function setNativeValue(el, val) {
    const proto = el.tagName === 'TEXTAREA' ? root?.HTMLTextAreaElement?.prototype : root?.HTMLInputElement?.prototype;
    const desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && typeof desc.set === 'function') desc.set.call(el, val);
    else el.value = val;
  }
  async function typeInto(el, text, opts = {}) {
    if (!el || typeof document === 'undefined') return false;
    const r = el.getBoundingClientRect();
    showCursor(r.left + Math.min(r.width * 0.5, 42), r.top + r.height / 2, opts.why || 'Typing');
    pulseCursor();
    try { el.focus(); } catch (_) {}
    const delay = clamp(Number(opts.delayMs) || 16, 4, 65);
    const str = String(text ?? '');
    if (opts.replace && 'value' in el) setNativeValue(el, '');
    else if (opts.replace && el.isContentEditable) el.textContent = '';
    const base = ('value' in el ? String(el.value || '') : (el.textContent || ''));
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if ('value' in el) {
        setNativeValue(el, base + str.slice(0, i + 1));
      } else if (el.isContentEditable) {
        el.textContent = base + str.slice(0, i + 1);
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (i % 2 === 0) try { root?.Roamie?.sfx?.play?.('key'); } catch (_) {}
      await waitMs(delay);
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  async function clickEl(el, kind = 'click', why = '') {
    if (!el || typeof document === 'undefined') return false;
    try { el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    showCursor(x, y, why || el.textContent?.trim().slice(0, 24) || 'Click');
    pulseCursor();
    try { root?.Roamie?.sfx?.play?.('pip'); } catch (_) {}
    await waitMs(120);
    const evOpts = { bubbles: true, cancelable: true, clientX: x, clientY: y };
    el.dispatchEvent(new MouseEvent('mousedown', evOpts));
    el.dispatchEvent(new MouseEvent('mouseup', evOpts));
    if (kind === 'double_click') {
      el.click?.();
      el.dispatchEvent(new MouseEvent('dblclick', evOpts));
    } else if (kind === 'right_click') {
      el.dispatchEvent(new MouseEvent('contextmenu', evOpts));
    } else {
      el.click?.();
    }
    return true;
  }
  async function runSteps(steps, opts = {}) {
    const clean = (Array.isArray(steps) ? steps : []).map(cleanStep).filter(Boolean);
    const out = [];
    const ag = root?.Roamie?.tiles?.find((t) => t.creature?.agent)?.creature?.agent;
    try { ag?.hand?.begin?.(); } catch (_) {}
    for (const step of clean) {
      if (isRisky(step, opts.plan, opts.userText, opts.allowExplicit, opts.fullAuto)) {
        const ok = typeof opts.confirmRisky === 'function'
          ? await opts.confirmRisky(step)
          : (typeof root?.confirm === 'function' ? root.confirm(`Allow Assimilis to ${describeStep(step)}?`) : false);
        if (!ok) {
          out.push({ step, ok: false, skipped: 'declined' });
          break;
        }
      }
      opts.onProgress?.(step, describeStep(step));
      const ui = scanControls(opts.doc);
      let handled = false;
      if (step.do === 'click' || step.do === 'double_click' || step.do === 'right_click') {
        const ctrl = step.control != null ? ui.controls[step.control] : null;
        if (ctrl?.el) handled = await clickEl(ctrl.el, step.do, step.why);
        else if (step.x != null && step.y != null && typeof document !== 'undefined') {
          const px = Math.round(step.x * (root.innerWidth || 1280)), py = Math.round(step.y * (root.innerHeight || 800));
          showCursor(px, py, step.why || step.do);
          pulseCursor();
          const target = document.elementFromPoint(px, py);
          if (target) handled = await clickEl(target, step.do, step.why);
        }
      } else if (step.do === 'click_text') {
        const match = findByText(ui, step.text, step.near);
        if (match?.el) handled = await clickEl(match.el, 'click', step.why || step.text);
      } else if (step.do === 'fill') {
        const ctrl = step.control != null ? ui.controls[step.control] : null;
        if (ctrl?.el) handled = await typeInto(ctrl.el, step.text, { replace: true, why: step.why });
      } else if (step.do === 'select') {
        const ctrl = step.control != null ? ui.controls[step.control] : null;
        if (ctrl?.el && ctrl.el.tagName === 'SELECT') {
          const want = step.option.toLowerCase();
          const opt = Array.from(ctrl.el.options || []).find((o) => o.textContent.trim().toLowerCase() === want || o.value.toLowerCase() === want || o.textContent.toLowerCase().includes(want));
          if (opt) {
            ctrl.el.value = opt.value;
            ctrl.el.dispatchEvent(new Event('change', { bubbles: true }));
            handled = true;
          }
        }
      } else if (step.do === 'type') {
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        const target = active && ('value' in active || active.isContentEditable) ? active : ui.controls.find((c) => /^input|textarea/.test(c.type))?.el;
        if (target) handled = await typeInto(target, step.text, { replace: false, why: step.why });
      } else if (step.do === 'key') {
        const active = typeof document !== 'undefined' ? (document.activeElement || document.body) : null;
        if (active) {
          const k = step.keys.split('+').pop();
          const map = { enter: 'Enter', tab: 'Tab', esc: 'Escape', escape: 'Escape', space: ' ', backspace: 'Backspace', delete: 'Delete' };
          const keyName = map[k] || k;
          active.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }));
          active.dispatchEvent(new KeyboardEvent('keyup', { key: keyName, bubbles: true, cancelable: true }));
          if (k === 'enter' && active.form) active.form.requestSubmit?.();
          handled = true;
        }
      } else if (step.do === 'scroll') {
        const delta = step.dy * 140 * (step.times || 1);
        const scroller = opts.scroller || (typeof document !== 'undefined' ? document.querySelector('.core-thread-msgs:hover, .world-obj:hover, main') : null);
        if (scroller) scroller.scrollBy({ top: delta, behavior: 'smooth' });
        else if (typeof root?.scrollBy === 'function') root.scrollBy({ top: delta, behavior: 'smooth' });
        handled = true;
      } else if (step.do === 'open') {
        if (/^https?:/i.test(step.target) && typeof root?.open === 'function') {
          root.open(step.target, '_blank', 'noopener');
          handled = true;
        }
      } else if (step.do === 'wait') {
        await waitMs(step.ms || 600);
        handled = true;
      }
      if (!handled && typeof opts.onExternalHandoff === 'function') {
        handled = await opts.onExternalHandoff(step);
      }
      out.push({ step, ok: handled });
      await waitMs(120);
    }
    hideCursor(1200);
    return out;
  }

  const AssimilisHands = {
    ACTIONS: HANDS_ACTIONS,
    MAX_STEPS: HANDS_MAX_STEPS,
    HINT: HANDS_HINT,
    BOTH_NOTE: HANDS_BOTH_NOTE,
    GUIDE_NOTE: HANDS_GUIDE_NOTE,
    ALWAYS_ASK: HANDS_ALWAYS_ASK,
    SOCIAL: HANDS_SOCIAL,
    cleanStep,
    isRisky,
    extractActions,
    stripCall,
    wantsScreen,
    looksLikeAction,
    agentTask,
    looksLikeGuide,
    describe: describeStep,
    isBlockedApp,
    controlsText,
    findByText,
    controlPoint,
    scanControls,
    captureScreenSnapshot,
    showCursor,
    moveCursor: showCursor,
    hideCursor,
    typeInto,
    clickEl,
    runSteps,
  };

  // ---- High-level helper to draw Roamies ink cards/charts/diagrams cleanly ----
  function normalizeVisualMark(raw, idx, baseId) {
    if (!raw || typeof raw !== 'object') return null;
    const part = String(raw.part || `${baseId}_p${idx + 1}`);
    const k0 = String(raw.kind || raw.type || 'card').toLowerCase().trim();
    const title = String(raw.title || raw.caption || raw.heading || '').trim();
    const toStrList = (arr) => (Array.isArray(arr) ? arr : [])
      .map((x) => (typeof x === 'string' ? x : String(x?.text || x?.label || x?.title || x?.note || '')).trim())
      .filter(Boolean);

    if (/^(diagram|flowchart|process|steps|flow|pipeline)$/.test(k0)) {
      let nodes = Array.isArray(raw.nodes) ? raw.nodes.map((n, i) => (typeof n === 'string'
        ? { id: `n${i + 1}`, text: n, shape: i === 0 ? 'round' : 'box' }
        : { id: String(n.id || `n${i + 1}`), text: String(n.text || n.label || n.title || `Step ${i + 1}`), shape: n.shape || (i === 0 ? 'round' : 'box'), tone: n.tone })) : [];
      if (!nodes.length) {
        const stepStrings = toStrList(raw.steps || raw.items);
        nodes = stepStrings.slice(0, 6).map((s, i) => ({
          id: `n${i + 1}`,
          text: s.slice(0, 34),
          shape: i === 0 || i === stepStrings.length - 1 ? 'round' : 'box',
          tone: i === stepStrings.length - 1 ? 'accent' : undefined,
        }));
      }
      if (!nodes.length) return null;
      let links = Array.isArray(raw.links) ? raw.links.filter((l) => l && l.from && l.to) : [];
      if (!links.length && nodes.length > 1) {
        links = [];
        for (let i = 0; i < nodes.length - 1; i += 1) {
          links.push({ from: nodes[i].id, to: nodes[i + 1].id, flow: true });
        }
      }
      return { ...raw, kind: 'flow', part, title: title || 'Process Flow', dir: raw.dir === 'right' ? 'right' : 'down', nodes, links };
    }

    if (/^(chart|bar|bars|metrics|pie)$/.test(k0)) {
      const src = Array.isArray(raw.bars) ? raw.bars : (Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.data) ? raw.data : []));
      const bars = src.map((b, i) => {
        if (typeof b === 'number') return { label: `Item ${i + 1}`, value: b };
        if (typeof b === 'string') {
          const m = /^([^:]+)[:\s]+(-?\d+(?:\.\d+)?)/.exec(b);
          return m ? { label: m[1].trim(), value: Number(m[2]) } : null;
        }
        const val = Number(b?.value ?? b?.val ?? b?.y ?? 0);
        return { label: String(b?.label || b?.name || b?.title || `Item ${i + 1}`).slice(0, 22), value: Number.isFinite(val) ? val : 0, tone: b?.tone };
      }).filter(Boolean);
      if (!bars.length) return null;
      return { ...raw, kind: 'bars', part, title: title || 'Metrics', unit: String(raw.unit || ''), bars };
    }

    if (/^(plot|line|curve|graph)$/.test(k0)) {
      let plots = Array.isArray(raw.plots) ? raw.plots : [];
      if (!plots.length && Array.isArray(raw.points)) {
        plots = [{ points: raw.points, tone: raw.tone || 'accent', label: title || 'f(x)' }];
      }
      if (!plots.length) return null;
      return { ...raw, kind: 'graph', part, title: title || 'Graph', plots };
    }

    if (/^(formula|equation|math)$/.test(k0)) {
      let steps = Array.isArray(raw.steps) ? raw.steps.map((s) => (typeof s === 'string' ? { tex: s, note: '' } : { tex: String(s?.tex || s?.expr || s?.formula || ''), note: String(s?.note || s?.label || '') })).filter((s) => s.tex) : [];
      if (!steps.length) {
        const expr = String(raw.tex || raw.expr || raw.formula || raw.text || '').trim();
        if (expr) steps = [{ tex: expr, note: String(raw.note || '') }];
        else {
          steps = toStrList(raw.items).map((s) => ({ tex: s, note: '' }));
        }
      }
      if (!steps.length) return null;
      return { ...raw, kind: 'math', part, title: title || 'Formula', steps };
    }

    if (/^(matrix|comparison|table)$/.test(k0)) {
      const columns = toStrList(raw.columns || raw.headers);
      const rows = Array.isArray(raw.rows) ? raw.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : [String(r ?? '')])) : [];
      if (!columns.length && !rows.length) return null;
      return { ...raw, kind: 'table', part, title: title || 'Comparison', columns: columns.length ? columns : ['Item', 'Detail'], rows };
    }

    if (/^(timeline|history|chronology)$/.test(k0)) {
      let events = Array.isArray(raw.events) ? raw.events.map((e) => ({ when: String(e?.when || e?.date || e?.time || ''), text: String(e?.text || e?.label || e?.title || '') })).filter((e) => e.when || e.text) : [];
      if (!events.length) {
        events = toStrList(raw.items || raw.steps).map((s, i) => {
          const m = /^([^:—–-]{2,20})\s*[:—–-]\s*(.+)$/.exec(s);
          return m ? { when: m[1].trim(), text: m[2].trim() } : { when: `Stage ${i + 1}`, text: s };
        });
      }
      if (!events.length) return null;
      return { ...raw, kind: 'timeline', part, title: title || 'Timeline', events };
    }

    if (/^(list|checklist|bullets)$/.test(k0)) {
      const items = toStrList(raw.items || raw.steps || (raw.text ? String(raw.text).split('\n') : []));
      if (!items.length) return null;
      return { ...raw, kind: 'list', part, title: title || 'Key Points', items, tone: raw.tone || 'accent' };
    }

    if (/^(3d|object3d|model)$/.test(k0) && Array.isArray(raw.parts) && raw.parts.length) {
      return { ...raw, kind: 'model', part, title: title || '3D Model' };
    }

    if (k0 === 'note' || k0 === 'callout') {
      const txt = String(raw.text || raw.note || title || '').trim();
      if (!txt) return null;
      return { ...raw, kind: 'note', part, text: txt, tone: raw.tone || 'accent' };
    }

    if (k0 === 'text' || k0 === 'clip') {
      const txt = String(raw.text || raw.note || '').trim();
      if (!txt) return null;
      return { ...raw, kind: 'clip', part, title: title || 'Excerpt', text: txt };
    }

    if ((k0 === 'map' || k0 === 'quiz' || k0 === 'molecule' || k0 === 'geometry')) {
      return { ...raw, kind: k0, part };
    }

    const items = toStrList(raw.items || raw.steps);
    const text = String(raw.text || raw.note || raw.summary || '').trim();
    const heading = String(raw.heading || raw.subtitle || '').trim();
    if (!title && !heading && !text && !items.length) return null;
    return {
      ...raw,
      kind: 'card',
      part,
      title: title || 'Visual Summary',
      heading: heading || title || 'Overview',
      text,
      items,
      tone: raw.tone || 'accent',
    };
  }

  function buildAutoVisualFromReply(rawMd, userPrompt) {
    const rawStr = String(rawMd || '');
    const clean = rawStr
      .replace(/<think>[\s\S]*?(<\/think>|$)/gi, '')
      .replace(/<(?:canvas_mutate|CANVAS_MUTATE)>[\s\S]*?(<\/(?:canvas_mutate|CANVAS_MUTATE)>|$)/g, '')
      .replace(/<desktop_actions>[\s\S]*?(<\/desktop_actions>|$)/gi, '')
      .replace(/```[\s\S]*?(?:```|$)/g, '')
      .replace(/~~~[\s\S]*?(?:~~~|$)/g, '')
      .trim();
    if (!clean || clean.length < 110) return null;
    if (/^\s*TASK\s*:/im.test(rawStr) || (/```/.test(rawStr) && clean.length < rawStr.length * 0.45)) return null;

    const stripInlineMd = (s) => String(s || '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~#]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const headingMatch = clean.match(/^#{1,4}\s+(.+)$/m);
    const boldLeadMatch = clean.match(/\*\*([^*]{4,52})\*\*/);
    const promptTitle = stripInlineMd(userPrompt || '').replace(/^(how|what|why|explain|tell me|show me|describe|can you)\s+(does|do|is|are|can|to|about)?\s*/i, '').replace(/[?.!]+$/, '').trim();
    const rawTitle = (headingMatch && stripInlineMd(headingMatch[1]))
      || (promptTitle && promptTitle.length >= 4 ? promptTitle[0].toUpperCase() + promptTitle.slice(1, 44) : '')
      || (boldLeadMatch && stripInlineMd(boldLeadMatch[1]))
      || 'Live Briefing';
    const title = rawTitle.slice(0, 44);
    const id = `auto_${Date.now().toString(36)}`;

    // 1. Markdown Table -> table mark
    const tableIdx = lines.findIndex((l, i) => l.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+/.test(lines[i + 1] || ''));
    if (tableIdx >= 0) {
      const splitRow = (r) => r.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => stripInlineMd(c));
      const columns = splitRow(lines[tableIdx]).slice(0, 5);
      const rows = [];
      for (let i = tableIdx + 2; i < lines.length && rows.length < 6; i += 1) {
        if (!lines[i].includes('|')) break;
        rows.push(splitRow(lines[i]).slice(0, columns.length));
      }
      if (columns.length >= 2 && rows.length >= 1) {
        return { id, title, marks: [{ kind: 'table', part: `${id}_tbl`, title, columns, rows }] };
      }
    }

    // 2. Numbered or bold-headed stages / process steps -> single flow mark
    const stepItems = [];
    for (const line of lines) {
      const mNum = /^(?:###?\s*)?(\d+)[.)]\s+(.+)$/.exec(line);
      const mBulBold = /^[-*•]\s+\*\*([^*]{3,48})\*\*\s*[:—–-]?\s*(.*)$/.exec(line);
      if (mNum) {
        const body = mNum[2];
        const bMatch = /^\*\*([^*]{3,46})\*\*\s*[:—–-]?\s*(.*)$/.exec(body);
        const label = stripInlineMd(bMatch ? bMatch[1] : body).slice(0, 32);
        const detail = stripInlineMd(bMatch ? (bMatch[1] + (bMatch[2] ? ': ' + bMatch[2] : '')) : body).slice(0, 88);
        if (label) stepItems.push({ label, detail });
      } else if (mBulBold) {
        const label = stripInlineMd(mBulBold[1]).slice(0, 32);
        const detail = stripInlineMd(mBulBold[1] + (mBulBold[2] ? ': ' + mBulBold[2] : '')).slice(0, 88);
        if (label) stepItems.push({ label, detail });
      }
    }

    const firstPara = stripInlineMd(lines.find((l) => !/^([#>*•-]|\d+[.)]|\|)/.test(l) && l.length > 35) || lines[0] || '');
    const leadSentence = (firstPara.split(/(?<=[.!?])\s+/)[0] || firstPara).slice(0, 130);

    if (stepItems.length >= 2) {
      const nodes = stepItems.slice(0, 5).map((s, i, arr) => ({
        id: `s${i + 1}`,
        text: s.label,
        shape: i === 0 || i === arr.length - 1 ? 'round' : 'box',
        tone: i === arr.length - 1 ? 'accent' : undefined,
      }));
      const links = [];
      for (let i = 0; i < nodes.length - 1; i += 1) {
        links.push({ from: nodes[i].id, to: nodes[i + 1].id, flow: true });
      }
      const marks = [
        {
          kind: 'flow',
          part: `${id}_flow`,
          title,
          dir: nodes.length <= 3 ? 'right' : 'down',
          nodes,
          links,
        },
      ];
      return { id, title, marks };
    }

    // 3. Quantitative metrics -> bars mark
    const metricRx = /(?:^|\n)\s*(?:[-*•]|\d+[.)])?\s*\*?\*?([A-Za-z][A-Za-z0-9 /_-]{2,22})\*?\*?\s*[:—–]\s*(\d+(?:\.\d+)?)\s*(%|GB|MB|TB|ms|s|x|km|M☉)?\b/g;
    const bars = [];
    let unit = '';
    let mm;
    while ((mm = metricRx.exec(clean)) && bars.length < 5) {
      const val = Number(mm[2]);
      if (Number.isFinite(val)) {
        if (!unit && mm[3]) unit = mm[3];
        bars.push({ label: stripInlineMd(mm[1]).slice(0, 18), value: val, tone: bars.length === 0 ? 'accent' : undefined });
      }
    }
    if (bars.length >= 2) {
      return { id, title, marks: [{ kind: 'bars', part: `${id}_bars`, title, unit, bars }] };
    }

    // 4. Math / LaTeX equations -> math mark
    const mathMatches = [...clean.matchAll(/\$\$([^$]+)\$\$|\\\[([\s\S]+?)\\\]/g)];
    if (mathMatches.length >= 1) {
      const steps = mathMatches.slice(0, 4).map((m, i) => ({
        tex: String(m[1] || m[2] || '').trim().slice(0, 80),
        note: `Step ${i + 1}`,
      })).filter((s) => s.tex);
      if (steps.length) {
        return { id, title, marks: [{ kind: 'math', part: `${id}_math`, title, steps }] };
      }
    }

    // 5. Bullet points or multi-paragraph summary -> card mark
    const bullets = lines
      .filter((l) => /^([-*•]|\d+[.)])\s+/.test(l))
      .map((l) => stripInlineMd(l.replace(/^([-*•]|\d+[.)])\s+/, '')).slice(0, 88))
      .filter(Boolean);
    const sentences = stripInlineMd(clean).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 24);
    const items = (bullets.length ? bullets : sentences.slice(1)).slice(0, 4);
    if (!leadSentence && !items.length) return null;

    return {
      id,
      title,
      marks: [{
        kind: 'card',
        part: `${id}_card`,
        title: 'Visual Briefing',
        heading: title,
        text: leadSentence,
        items,
        tone: 'accent',
      }],
    };
  }

  function drawVisualSpec(spec) {
    const ink = root?.Roamie?.ink;
    if (!ink || typeof ink.play !== 'function' || !spec) return false;
    const id = String(spec.id || `draw_${Date.now().toString(36)}`);
    if (Array.isArray(spec.beats)) {
      const beats = spec.beats.map((b, bi) => ({
        ...b,
        n: b.n ?? bi,
        marks: (Array.isArray(b.marks) ? b.marks : []).map((m, mi) => normalizeVisualMark(m, mi, `${id}_b${bi}`)).filter(Boolean),
      })).filter((b) => b.marks.length > 0);
      if (!beats.length) return false;
      ink.play({ id, seg: spec.seg ?? 0, win: spec.win, busy: spec.busy, beats, last: spec.last !== false });
      return true;
    }
    const rawMarks = Array.isArray(spec.marks) ? spec.marks : [spec];
    const marks = rawMarks.map((m, idx) => normalizeVisualMark(m, idx, id)).filter(Boolean);
    if (!marks.length) return false;
    ink.play({
      id,
      seg: 0,
      last: true,
      win: spec.win,
      beats: [{
        n: 0,
        caption: spec.caption || spec.title || marks[0].title || '',
        voiced: !!spec.voiced,
        marks,
      }],
    });
    return true;
  }

  const AssimilisJarvis = {
    JARVIS_DEFAULTS,
    ULTRON_DEFAULTS,
    ROAMIE_DEFAULTS,
    PERSONAS,
    BEATS,
    VOICE_CUES,
    EchoFilter,
    ReplyStream,
    CueFilter,
    ControlTagFilter,
    SpeechText,
    cleanDisplayText,
    stripCues,
    speakable,
    createTypewriter,
    createSpeechEngine,
    createStreamSpeaker,
    mountArcReactor,
    renderSparkChart,
    renderBarChart,
    AssimilisHands,
    normalizeVisualMark,
    buildAutoVisualFromReply,
    drawVisualSpec,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = AssimilisJarvis;
  if (root) {
    root.AssimilisJarvis = AssimilisJarvis;
    root.AssimilisHands = AssimilisHands;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
