// Real-browser check of the World canvas. Usage: node tests/browser_canvas.cjs <base-url>   (server must be running, canvas seeded:
// a 100-item grid, a hologram, a role and a browser object). Exits 1 on any failed expectation.
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:8780';
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1500, height: 900 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  let polls = 0; p.on('request', (r) => { if (r.url().includes('/api/pc/browser/shot')) polls++; });
  const bad = []; const expect = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad.push(what); };
  await p.goto(base + '/canvas.html'); await p.waitForTimeout(4000);
  const cells = await p.locator('.vg-cell').count();
  expect(cells > 0 && cells < 60, `grid is virtualised (${cells} of 100 cells in the DOM)`);
  expect(await p.locator('.wo-teach:visible').count() === 0, 'teach bars hidden until asked');
  await p.locator('.wo-t').first().click();
  expect(await p.locator('.wo-teach:visible').count() === 1, 'Teach toggle opens one bar');
  await p.locator('.wo-t').first().click();
  await p.click('#tidyBtn'); await p.waitForTimeout(1200);
  const boxes = await p.$$eval('.wo', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
  let overlap = 0; for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const a = boxes[i], c = boxes[j]; if (a[0] < c[2] - 1 && c[0] < a[2] - 1 && a[1] < c[3] - 1 && c[1] < a[3] - 1) overlap++; }
  expect(overlap === 0, 'Tidy leaves no overlapping objects');
  await p.mouse.move(700, 450); for (let i = 0; i < 8; i++) await p.mouse.wheel(0, 300); await p.waitForTimeout(400);
  expect(await p.$eval('#world', (e) => e.classList.contains('lod')), 'zoomed far out: titles only');
  await p.click('#resetBtn'); await p.waitForTimeout(300);
  await p.mouse.move(700, 450); await p.mouse.down(); await p.mouse.move(-3000, -3000, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(500);
  const mid = polls; await p.waitForTimeout(4000);
  expect(polls === mid, 'an off-screen browser card makes no requests');
  expect(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close(); process.exit(bad.length ? 1 : 0);
})();
