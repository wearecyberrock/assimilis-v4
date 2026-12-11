// Real-browser check of the Core's voice. Usage: node tests/browser_core_voice.cjs <base-url>  (tests/core_server.py running).
// Checks the pills, that Persona and Loop survive a reload, and that an answer is spoken while it streams (real Edge audio).
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:8793';
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1500, height: 900 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const spoken = []; p.on('response', async (r) => {
    if (!r.url().endsWith('/api/world/voice') || r.request().method() !== 'POST') return;
    const body = JSON.parse(r.request().postData() || '{}');
    if (body.op && body.op !== 'speak') return;
    let d = {}; try { d = await r.json(); } catch (_) { /* not json */ }
    spoken.push({ text: body.text, status: r.status(), engine: d.engine, voice: d.voice, bytes: (d.audio_b64 || '').length });
  });
  if (process.env.DEBUG) p.on('request', (r) => { if (r.url().includes('/api/')) console.log('req', r.url().replace(/^.*\/api/, '/api'), (r.postData() || '').slice(0, 80)); });
  const bad = []; const expect = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad.push(what); };
  await p.goto(base + '/'); await p.waitForTimeout(2500);
  for (const id of ['awCoreVoiceBtn', 'awCorePersonaBtn', 'awCoreTalkBtn', 'awCoreLoopBtn']) expect(await p.locator('#' + id).isVisible(), id + ' visible');
  expect((await p.textContent('#awCorePersonaBtn')).includes('JARVIS'), 'persona starts as JARVIS');
  await p.click('#awCorePersonaBtn'); await p.waitForTimeout(300);
  expect((await p.textContent('#awCorePersonaBtn')).includes('Ultron'), 'persona switches to Ultron');
  await p.evaluate(() => localStorage.setItem('assimilis-handsfree', 'on'));
  await p.reload(); await p.waitForTimeout(2500);
  expect((await p.textContent('#awCorePersonaBtn')).includes('Ultron'), 'persona kept after reload');
  expect((await p.textContent('#awCoreLoopBtn')).includes('On'), 'Loop kept after reload');
  await p.evaluate(() => AssimilisCoreVoice.toggleLoop(false));
  spoken.length = 0;
  await p.evaluate(() => { window.__played = 0; window.__spoke = 0; setInterval(() => {
    const e = AssimilisCoreVoice.state.engine; if (e && e.playing()) window.__played += 1;
    if (document.querySelector('#awCoreStage') && AssimilisCoreVoice.state.view && e && e.playing()) window.__spoke = 1; }, 100); });
  await p.fill('#coreInput', 'Status report'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => !AssimilisCoreComms.state.busy, null, { timeout: 30000 });
  await p.waitForTimeout(6000);
  const played = await p.evaluate(() => window.__played);
  expect(played >= 5, 'the browser played the audio (~' + (played / 10).toFixed(1) + ' s)');
  expect(await p.evaluate(() => !AssimilisCoreVoice.state.engine.playing()), 'speech finished');
  const said = spoken.map((s) => s.text).join(' ');
  console.log('     spoken:', JSON.stringify(spoken.map((s) => [s.text, s.status, s.engine, s.voice, s.bytes])));
  expect(spoken.length >= 2, 'answer spoken sentence by sentence (' + spoken.length + ' requests)');
  expect(/Good evening/.test(said) && /systems are online/i.test(said), 'both sentences spoken');
  expect(spoken.every((s) => s.status === 200 && s.bytes > 1000 && s.voice === 'en-US-ChristopherNeural'), 'real audio in the Ultron voice');
  expect((await p.textContent('#awCoreMsgs')).includes('All systems are online'), 'answer shown in Comms');
  await p.click('#awCoreVoiceBtn'); await p.waitForTimeout(200);
  expect((await p.textContent('#awCoreVoiceBtn')).includes('Off'), 'Voice turns off');
  spoken.length = 0;
  await p.fill('#coreInput', 'Again'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => !AssimilisCoreComms.state.busy, null, { timeout: 30000 }); await p.waitForTimeout(1500);
  expect(spoken.length === 0, 'nothing spoken with Voice off');
  await p.screenshot({ path: process.env.SHOT || '/tmp/core-voice.png' });
  expect(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close(); process.exit(bad.length ? 1 : 0);
})();
