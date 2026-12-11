// Real-browser check of the hands-free Loop: a stand-in speech recogniser "hears" two questions in turn. Expect: question 1
// sent, its answer spoken aloud, the mic re-opens by itself, question 2 sent and spoken, and barge-in stops speech.
// Usage: node tests/browser_core_loop.cjs <base-url>  (tests/core_server.py running).
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:8793';
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1400, height: 860 } });
  await p.addInitScript(() => {
    window.__heard = ['What is the status', 'And the brain pool'];
    window.__starts = 0;
    class FakeRec {
      start() {
        window.__starts += 1;
        const said = window.__heard.shift();
        setTimeout(() => {
          if (said) this.onresult && this.onresult({ results: [Object.assign([{ transcript: said }], { isFinal: true })] });
          setTimeout(() => this.onend && this.onend(), 50);
        }, 400);
      }
      stop() {} abort() {}
    }
    window.webkitSpeechRecognition = FakeRec; window.SpeechRecognition = FakeRec;
  });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const bad = []; const expect = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad.push(what); };
  await p.goto(base + '/'); await p.waitForTimeout(2000);
  await p.evaluate(() => localStorage.setItem('assimilis-jarvis-voice', 'on'));
  await p.click('#awCoreLoopBtn');
  await p.waitForFunction(() => document.querySelectorAll('#awCoreMsgs .core-msg.me').length >= 2 && !AssimilisCoreComms.state.busy, null, { timeout: 60000 });
  await p.waitForFunction(() => !AssimilisCoreVoice.state.engine.busy(), null, { timeout: 30000 });
  const asked = await p.$$eval('#awCoreMsgs .core-msg.me', (els) => els.map((e) => e.textContent.trim()));
  expect(asked[0] === 'What is the status' && asked[1] === 'And the brain pool', 'two spoken questions sent in turn ' + JSON.stringify(asked));
  expect(await p.evaluate(() => window.__starts) >= 2, 'the mic re-opened by itself after the first answer');
  expect(await p.locator('#awCoreMsgs .core-msg.it').count() >= 2, 'both answered');
  expect((await p.textContent('#awCoreLoopBtn')).includes('On'), 'Loop still on');
  // barge-in: start speaking while Assimilis talks
  await p.evaluate(() => { AssimilisCoreVoice.toggleLoop(false); AssimilisCoreVoice.state.engine.speak('This is a long sentence that keeps going for a while so we can interrupt it.', AssimilisCoreVoice.cfg()); });
  await p.waitForFunction(() => AssimilisCoreVoice.state.engine.playing(), null, { timeout: 20000 });
  await p.evaluate(() => { window.__heard = ['Stop']; AssimilisCoreVoice.talk(true); });
  await p.waitForTimeout(300);
  expect(await p.evaluate(() => !AssimilisCoreVoice.state.engine.playing()), 'talking over Assimilis stops its voice');
  await p.waitForTimeout(2500);
  expect(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close(); process.exit(bad.length ? 1 : 0);
})();
