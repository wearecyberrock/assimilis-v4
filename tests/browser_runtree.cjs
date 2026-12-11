/* Run tree in a real browser: start tests/runtree_server.py, then: node tests/browser_runtree.cjs [shot.png] */
const BASE = process.env.BASE || 'http://127.0.0.1:8792';
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/canvas.html'); await p.waitForTimeout(800);
  const o = await p.evaluate(() => fetch('/api/world/canvas/objects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'runtree', title: 'Run tree', x: 80, y: 60 }) }).then((r) => r.json()));
  await p.reload(); await p.waitForTimeout(800);
  const card = p.locator(`.wo[data-id="${o.id}"]`);
  await card.locator('.rt-new').click();
  await card.locator('.rt-goal').fill('write a haiku about leaves');
  await card.locator('.rt-form button').click();
  await p.waitForSelector(`.wo[data-id="${o.id}"] .k-worker`, { timeout: 15000 });
  const live = await card.locator('.rt-status').textContent();
  console.log('live status:', live);
  await p.waitForFunction((id) => /done|blocked/.test(document.querySelector(`.wo[data-id="${id}"] .rt-status`)?.textContent || ''), o.id, { timeout: 60000 });
  console.log('final:', await card.locator('.rt-sum').textContent());
  await card.locator('.k-worker > .rt-row').first().click();
  await card.locator('.k-reviewer > .rt-row').first().click();
  console.log('rows:', await card.locator('.rt-row').allTextContents());
  await card.screenshot({ path: process.argv[2] || "/tmp/runtree.png" });
  const rows = await card.locator('.rt-row').allTextContents();
  const ok = /^done/i.test(await card.locator('.rt-status').textContent()) && rows.some((r) => /review.*pass/i.test(r)) && !errs.length;
  console.log('errors:', errs.length ? errs : 'none', ok ? 'OK' : 'FAIL');
  await b.close();
  if (!ok) process.exit(1);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
