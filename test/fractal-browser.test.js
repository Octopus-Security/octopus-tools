'use strict';
/**
 * fractal-browser.test.js — the fractal page in a real browser: change every control and check
 * that nothing errors (page or worker) and the picture changes. Skipped when Playwright and
 * Chromium are not available (set OCTOPUS_LENDER=<a node_modules holding playwright>, and
 * PLAYWRIGHT_CHROMIUM_PATH if the browser is not in Playwright's own cache).
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const lender = () => {
  for (const c of [process.env.OCTOPUS_LENDER, path.join(root, '..', 'octopus-shopper', 'node_modules'), path.join(root, '..', 'octopus-auto', 'node_modules')].filter(Boolean))
    if (fs.existsSync(path.join(c, 'playwright', 'package.json'))) return c;
  return null;
};
const PW = lender();
const launchOpts = process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {};
const probe = PW && spawnSync(process.execPath, ['-e',
  `require(${JSON.stringify(path.join(PW, 'playwright'))}).chromium.launch(${JSON.stringify(launchOpts)}).then(b=>b.close()).then(()=>process.exit(0),()=>process.exit(1))`]);
const skip = !(PW && probe && probe.status === 0) && 'Playwright + Chromium are not available (set OCTOPUS_LENDER)';

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
function serve() {
  const pub = path.join(root, 'public');
  const srv = http.createServer((req, res) => {
    const p = path.normalize(path.join(pub, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!p.startsWith(pub) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
    res.end(fs.readFileSync(p));
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv)));
}

for (const [name, vp] of [['phone 412x915', { width: 412, height: 915 }], ['desktop 1280x800', { width: 1280, height: 800 }]]) {
  test(`fractal page in Chromium (${name}): every control draws, nothing errors`, { skip, timeout: 240000 }, async () => {
    const srv = await serve();
    const { chromium } = require(path.join(PW, 'playwright'));
    const browser = await chromium.launch(launchOpts);
    try {
      const page = await browser.newPage({ viewport: vp });
      const errors = [];
      page.on('pageerror', e => errors.push('page: ' + e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
      await page.addInitScript(() => {
        const W = window.Worker;
        window.Worker = function (u) { const w = new W(u); w.addEventListener('error', e => console.error('worker error: ' + e.message)); w.addEventListener('messageerror', () => console.error('worker messageerror')); return w; };
      });
      await page.goto(`http://127.0.0.1:${srv.address().port}/fractal.html`);
      await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
      const settled = () => page.waitForFunction(() => !/%/.test(document.getElementById('fxStatus').textContent) && !document.getElementById('fxStatus').textContent.startsWith('Rend'), null, { timeout: 20000 });
      const sig = () => page.evaluate(() => {
        const c = document.getElementById('fxCanvas'), d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
        let h = 0; const colours = new Set();
        for (let i = 0; i < d.length; i += 28) { h = (h * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) | 0; colours.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); }
        return { h, n: colours.size };
      });
      const act = async (what, fn, mustChange = true) => {
        await settled();
        const before = await sig();
        await fn();
        await page.waitForTimeout(600); await settled();
        const after = await sig();
        assert.deepEqual(errors.splice(0), [], what + ' raised errors');
        if (mustChange) assert.notEqual(after.h, before.h, what + ' did not change the picture');
        return after;
      };
      await settled();
      assert.ok((await sig()).n > 50, 'the first picture is blank');

      const sliders = await page.$$eval('#fxControls input[type=range][data-key]', els => els.map(e => ({ id: e.id, key: e.dataset.key })));
      // options that only show for another kind, colour mode or the light switch cannot change the first picture
      const quiet = new Set(['wf', 'cre', 'cim', 'ph', 'trx', 'try', 'trr', 'la', 'lh', 'ls', 'aos', 'aco', 'azs', 'bail']);
      for (const s of sliders) {
        await page.click('#fxReset'); await page.waitForTimeout(400); await settled();   // each slider from the same starting picture
        await act('slider ' + s.key, () => page.evaluate(id => {
          const e = document.getElementById(id), f = (+e.value - e.min) / (e.max - e.min);
          e.value = +e.min + (e.max - e.min) * (f > 0.5 ? 0.25 : 0.7); e.dispatchEvent(new Event('input', { bubbles: true }));
        }, s.id), !quiet.has(s.key));
      }
      await act('reset', () => page.click('#fxReset'), false);
      for (const k of ['julia', 'burningship', 'tricorn', 'phoenix', 'newton', 'mandelbrot']) await act('kind ' + k, () => page.click(`[data-kind=${k}]`));
      for (const m of ['bands', 'distance', 'trap', 'smooth']) await act('mode ' + m, () => page.selectOption('#fxMode', m));
      await act('light', () => page.check('#fxLightOn'));
      await act('invert', () => page.check('#fxInvert'));
      await act('preset', () => page.click('[data-preset="3"]'));
      await act('add colour', () => page.click('#fxAddStop'), false);
      await act('random', () => page.click('#fxRandom'));
      await act('typed number', async () => { await page.fill('#fxn-fold', '7'); });
      await act('empty number (nothing should happen, nothing should break)', async () => { await page.fill('#fxn-iter', ''); }, false);
      await act('paste recipe', async () => {
        await page.fill('#fxText', JSON.stringify({ v: 1, kind: 'julia', center: [0, 0], scale: 3, c: [-0.8, 0.156], iter: 300, palette: { stops: [[0, '#000000'], [0.5, '#ff0000'], [1, '#ffffff']], cycles: 2, offset: 0 }, inside: '#000000' }));
        await page.click('#fxImport');
      });
      assert.ok((await sig()).n > 50, 'the final picture is blank');
    } finally {
      await browser.close(); srv.close();
    }
  });
}
