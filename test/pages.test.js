'use strict';
/**
 * pages.test.js — do the pages actually run?
 *
 * Two sibling apps were both green — 22 and 102 tests — while
 * neither container could start, because every test imported the pieces and
 * none imported the entrypoint. One misplaced line threw at module load and the
 * suites had nothing to say about it.
 *
 * The same hole exists here in a different shape. bases.js and ipv4.js have 54
 * tests between them and none of that says whether baseconv.html RUNS: a typo in
 * the page's own script throws on load, renders nothing, and looks exactly like
 * a blank page — with no error anywhere a test can see.
 *
 * So this evaluates each page's inline script against a DOM small enough to live
 * in one file — the entrypoint under test, not the pieces. It is not a browser
 * and does not pretend to be. It checks that the script loads, wires itself up,
 * and puts a real answer on the page.
 */
const { test } = require('node:test');
const assert   = require('node:assert');
const fs       = require('node:fs');
const path     = require('node:path');
const vm       = require('node:vm');

const pub = path.join(__dirname, '..', 'public');

// ── A DOM, in about sixty lines ──────────────────────────────────────────────

const VOID = new Set(['input', 'br', 'meta', 'link', 'img', 'hr', 'source']);

function parse(html) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  let node = root, i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) node.children.push({ text: html.slice(i, lt), parent: node });
    if (html.startsWith('<!--', lt)) { i = html.indexOf('-->', lt) + 3; continue; }
    if (html.startsWith('<!', lt))   { i = html.indexOf('>', lt) + 1; continue; }
    const gt = html.indexOf('>', lt);
    if (gt < 0) break;
    const raw = html.slice(lt + 1, gt);
    if (raw[0] === '/') { if (node.parent) node = node.parent; i = gt + 1; continue; }
    const tag = /^[\w-]+/.exec(raw)[0].toLowerCase();
    const attrs = {};
    for (const m of raw.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      if (m[1] === tag && m.index === 0) continue;
      attrs[m[1]] = m[2] === undefined ? '' : m[2];
    }
    const el = { tag, attrs, children: [], parent: node };
    node.children.push(el);
    i = gt + 1;
    if (raw.endsWith('/') || VOID.has(tag)) continue;
    if (tag === 'script' || tag === 'style') {           // raw text, not markup
      const close = html.indexOf(`</${tag}>`, i);
      el.children.push({ text: html.slice(i, close < 0 ? html.length : close), parent: el });
      i = close < 0 ? html.length : close + tag.length + 3;
      continue;
    }
    node = el;
  }
  return root;
}

const descendants = el => (el.children || []).flatMap(c => (c.tag ? [c, ...descendants(c)] : []));
const text        = el => (el.children || []).map(c => (c.tag ? text(c) : c.text)).join('');
const classesOf   = el => (el.attrs && el.attrs.class ? el.attrs.class.split(/\s+/).filter(Boolean) : []);

function matches(el, selector) {
  // Only what the pages use: ".a", ".a.b", and ".a .b" (descendant).
  const parts = selector.trim().split(/\s+/);
  const last  = parts[parts.length - 1];
  if (!last.startsWith('.')) { if (el.tag !== last.split('.')[0]) return false; }   // a leading tag name: "script", "link"
  const own   = (last.startsWith('.') ? last : last.slice(last.indexOf('.') < 0 ? last.length : last.indexOf('.'))).split('.').filter(Boolean);
  if (!own.every(c => classesOf(el).includes(c))) return false;
  let node = el.parent;
  for (let i = parts.length - 2; i >= 0; i--) {
    const want = parts[i].split('.').filter(Boolean);
    while (node && !want.every(c => classesOf(node).includes(c))) node = node.parent;
    if (!node) return false;
    node = node.parent;
  }
  return true;
}

function defaultValue(el) {
  if (el.tag === 'textarea') return text(el);
  if (el.tag === 'select') {
    const opts = descendants(el).filter(d => d.tag === 'option');
    const sel  = opts.find(o => 'selected' in o.attrs) || opts[0];
    return sel ? (sel.attrs.value !== undefined ? sel.attrs.value : text(sel)) : '';
  }
  return el.attrs.value !== undefined ? el.attrs.value : '';
}

function wrap(el) {
  if (el.el) return el.el;
  const api = {
    _node: el,
    tagName: (el.tag || '').toUpperCase(),
    style: {},
    dataset: Object.fromEntries(Object.entries(el.attrs || {})
      .filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5), v])),
    disabled: 'disabled' in (el.attrs || {}),
    checked:  'checked'  in (el.attrs || {}),
    onclick: null,
    classList: {
      add:    (...c) => { const s = new Set(classesOf(el)); c.forEach(x => s.add(x));    el.attrs.class = [...s].join(' '); },
      remove: (...c) => { const s = new Set(classesOf(el)); c.forEach(x => s.delete(x)); el.attrs.class = [...s].join(' '); },
      toggle: (c, on) => { on ? api.classList.add(c) : api.classList.remove(c); },
      contains: c => classesOf(el).includes(c)
    },
    handlers: {},
    addEventListener(type, fn) { (api.handlers[type] = api.handlers[type] || []).push(fn); },
    fire(type, ev) { (api.handlers[type] || []).forEach(fn => fn(ev)); },
    // Enough of an element for the canvas-and-controls pages; none of it draws anything. Any other 2D method is a no-op.
    getContext: () => new Proxy({ putImageData() {}, drawImage() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) },
      { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? () => ({ addColorStop() {}, width: 0 }) : undefined), set: (t, k, v) => { t[k] = v; return true; } }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    setAttribute(k, v) { el.attrs[k] = String(v); }, getAttribute: k => (k in el.attrs ? el.attrs[k] : null),
    closest: () => api, focus() {}, select() {}, click() {}, remove() {}, setPointerCapture() {},
    appendChild(child) { el.children.push(child._node); child._node.parent = el; return child; },
    append(...kids) { kids.forEach(k => api.appendChild(k)); },
    querySelectorAll(sel) { return descendants(el).filter(d => matches(d, sel)).map(wrap); },
    querySelector(sel) { return api.querySelectorAll(sel)[0] || null; },
    get children() { return el.children.filter(c => c.tag).map(wrap); },
    get value() { return el._value !== undefined ? el._value : defaultValue(el); },
    set value(v) { el._value = String(v); },
    get textContent() { return text(el); },
    set textContent(v) { el.children = [{ text: String(v), parent: el }]; },
    get innerHTML() { return el._html || ''; },
    set innerHTML(v) { el._html = String(v); el.children = parse(String(v)).children.map(c => (c.parent = el, c)); }
  };
  el.el = api;
  return api;
}

function makeDocument(html) {
  const root = parse(html);
  const all  = descendants(root);
  return {
    getElementById: id  => { const n = descendants(root).find(e => e.attrs && e.attrs.id === id); return n ? wrap(n) : null; },
    createElement:  tag => wrap({ tag, attrs: {}, children: [], parent: null }),
    querySelector:  sel => { const n = all.find(e => matches(e, sel)); return n ? wrap(n) : null; },
    querySelectorAll: sel => all.filter(e => matches(e, sel)).map(wrap),
    addEventListener() {},
    body: { appendChild() {} },
    activeElement: null
  };
}

// ── Boot each page the way a browser would ───────────────────────────────────

function boot(page, extra = {}) {
  const html = fs.readFileSync(path.join(pub, page), 'utf8');
  const sandbox = {
    document: makeDocument(html),
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    setTimeout: () => 0, clearTimeout: () => {},
    console, Math, JSON, Array, Object, String, Number, BigInt, RegExp, Error, Promise, Set, Uint32Array, crypto: globalThis.crypto, ...extra
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  // The <script src> tags first, in order, exactly as the browser would.
  for (const m of html.matchAll(/<script src="\/((?:scripts|vendor\/astronomy-engine)\/[\w.-]+\.js)(?:\?[^"]*)?"><\/script>/g))
    vm.runInContext(fs.readFileSync(path.join(pub, m[1]), 'utf8'), sandbox, { filename: m[1] });

  // Then the page's own script — the thing under test.
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(inline.length, `${page} has no inline script to run`);
  for (const src of inline) vm.runInContext(src, sandbox, { filename: page });
  return sandbox;
}

test('baseconv.html loads its module, runs, and shows an answer', () => {
  const s = boot('baseconv.html');
  assert.ok(s.Bases, 'bases.js did not attach to the page');
  const d = s.document;
  // The page ships showing 192 in decimal converted to binary, so a page that
  // ran has already done it. A page that threw still has the placeholder.
  assert.equal(d.getElementById('answerValue').textContent, '1100 0000');
  assert.equal(d.getElementById('errorMsg').textContent, '');
  assert.match(d.getElementById('answerSub').textContent, /decimal 192/);
  assert.ok(d.getElementById('steps').children.length, 'no working was rendered');
  const cells = d.getElementById('grid').querySelectorAll('.cell-value');
  assert.equal(cells.length, 4, 'the four usual bases were not rendered');
  assert.equal(cells[3].textContent, 'C0');
  assert.match(d.getElementById('powTable').innerHTML, /2\^10/);
});

test('subnet.html loads its module, runs, and shows the block', () => {
  const s = boot('subnet.html');
  assert.ok(s.IPv4, 'ipv4.js did not attach to the page');
  const d = s.document;
  assert.equal(d.getElementById('errorMsg').textContent, '');
  assert.equal(d.getElementById('prefixBadge').textContent, '/26');
  const facts = d.getElementById('facts').innerHTML;
  assert.match(facts, /192\.168\.1\.128\/26/, 'the network address is not on the page');
  assert.match(facts, /192\.168\.1\.191/, 'the broadcast address is not on the page');
  assert.ok(d.getElementById('steps').children.length >= 4, 'the working was not rendered');
  assert.match(d.getElementById('cutTable').innerHTML, /192\.168\.1\.160\/28/,
    'the subdivision table did not render');
  assert.match(d.getElementById('maskTable').innerHTML, /255\.255\.255\.192/);
  assert.match(d.getElementById('hostsResult').textContent, /\/23/);
});

test('netcalc.html runs and shows an answer in every panel', () => {
  const s = boot('netcalc.html');
  assert.ok(s.IPv4 && s.IPv6, 'a module did not attach to the page');
  const d = s.document;
  for (const id of ['splitError', 'vlsmError', 'sumError', 'v6Error', 'p6Error'])
    assert.equal(d.getElementById(id).textContent, '', `${id} shows an error on a page that ships with valid defaults`);
  assert.match(d.getElementById('splitTable').innerHTML, /10\.0\.32\.0\/19/);
  assert.match(d.getElementById('vlsmTable').innerHTML, /192\.168\.10\.128\/26/);
  assert.match(d.getElementById('sumFacts').innerHTML, /192\.168\.0\.0\/22/);
  assert.match(d.getElementById('v6Facts').innerHTML, /2001:db8::1:0:0:1/);
  assert.match(d.getElementById('p6Facts').innerHTML, /65,536/);
});

test('techcalc.html runs and shows an answer in every panel', () => {
  const s = boot('techcalc.html');
  assert.ok(s.TechCalc, 'techcalc.js did not attach to the page');
  const d = s.document;
  for (const id of ['bwError', 'dsError', 'tsError', 'dtError', 'cmError'])
    assert.equal(d.getElementById(id).textContent, '', `${id} shows an error on a page that ships with valid defaults`);
  assert.match(d.getElementById('bwWork').textContent, /0000 0110/);               // 0xB6 AND 0x0F
  assert.match(d.getElementById('dsFacts').innerHTML, /Transfer time/);
  assert.match(d.getElementById('tsFacts').innerHTML, /2026-11-08 14:30:00 EST/);
  assert.match(d.getElementById('dtFacts').innerHTML, /1794166200/);
  assert.match(d.getElementById('cmFacts').innerHTML, /rwxr-xr-x/);
  assert.equal(d.getElementById('cmCommand').textContent, 'chmod 755 file');
});

test('typing.html runs, prepares a test, and survives having no localStorage', () => {
  const s = boot('typing.html');           // the sandbox has no localStorage at all
  assert.ok(s.Typing, 'typing.js did not attach to the page');
  const d = s.document;
  assert.equal(d.getElementById('runTitle').textContent, '30 second test');
  assert.ok(d.getElementById('typeBox').children.length >= 100, 'no text was laid out to type');
  assert.equal(d.getElementById('hudTime').textContent, '30');
  assert.ok(d.getElementById('lessonList').innerHTML.includes('Home row'), 'the lessons were not listed');
  assert.match(d.getElementById('bestTable').innerHTML, /No results yet/);
});

test('password-generator.html draws words from the EFF list and reports its real entropy', () => {
  const s = boot('password-generator.html');
  const run = src => vm.runInContext(src, s);
  assert.ok(s.EffWords, 'eff-wordlist.js did not attach to the page');
  assert.match(s.document.getElementById('entropyLabel').textContent, /^\d+ bits$/);

  const known = new Set(s.EffWords.WORDS);
  for (let i = 0; i < 200; i++)
    for (const w of run("genPassphrase(6, ' ', false, false)").split(' ')) assert.ok(known.has(w), w);

  const bits = run("entropyBits('x', 'passphrase', { words: 5 })");
  assert.ok(Math.abs(bits - 5 * 5 * Math.log2(6)) < 1e-9, `5 words reported as ${bits} bits`);   // 7776 = 6^5
  const withNumber = run("entropyBits('x', 'passphrase', { words: 5, addNumber: true })");
  assert.ok(Math.abs(withNumber - bits - Math.log2(100)) < 1e-9);
});

test('password-generator.html picks with crypto.getRandomValues and without modulo bias', () => {
  // 2^32 is not a multiple of 7776, so a plain remainder would favour the first
  // words. Every draw past the last whole multiple has to be thrown away.
  const limit = 2 ** 32 - (2 ** 32 % 7776);
  assert.ok(limit < 2 ** 32 && limit % 7776 === 0);
  let queue = null, calls = 0;
  const s = boot('password-generator.html', { crypto: {
    getRandomValues(buf) { calls++; buf[0] = queue && queue.length ? queue.shift() : 0; return buf; } },
    Math: new Proxy(Math, { get: (m, k) => { assert.notEqual(k, 'random', 'Math.random was used'); return m[k]; } }) });
  const draw = (...q) => { queue = q; calls = 0; return vm.runInContext('pick(WORDS)', s); };
  const W = s.EffWords.WORDS;
  assert.equal(draw(0), W[0]);
  assert.equal(draw(7775), W[7775]);
  assert.equal(draw(7776), W[0]);
  assert.equal(draw(limit - 1), W[7775]);
  assert.equal(calls, 1);
  assert.equal(draw(limit, 2 ** 32 - 1, 42), W[42], 'a biased draw was kept');
  assert.equal(calls, 3);
});

test('fractal.html loads its module, builds its controls and draws', () => {
  const timers = [];
  class ImageData { constructor(data, w, h) { this.data = data; this.width = w; this.height = h; } }
  const s = boot('fractal.html', {
    ImageData, performance: { now: () => 0 }, requestAnimationFrame: fn => (timers.push(fn), 1),
    setTimeout: fn => (timers.push(fn), timers.length), clearTimeout: () => {},
    matchMedia: () => ({ matches: false }), location: { hash: '', href: 'https://x.test/fractal.html' },
    history: { replaceState() {} }, ResizeObserver: undefined, addEventListener() {},
  });
  const flush = () => timers.splice(0).forEach(fn => fn(0));
  assert.ok(s.Fractal, 'fractal.js did not attach to the page');
  const d = s.document, text = id => d.getElementById(id).innerHTML;
  assert.match(d.getElementById('fxStatus').textContent, /^(\d+%)?$/, 'the first draw should be under way, with no error');

  // The controls the owner asked for, under their plain names
  for (const name of ['Size', 'Spokes', 'Bulbs', 'Twist', 'Swirl', 'Stretch X', 'Ripple', 'Detail'])
    assert.ok(text('fxShape').includes('>' + name + '<'), `no ${name} control`);
  for (const name of ['Gamma', 'Brightness', 'Contrast', 'Saturation']) assert.ok(text('fxAdjust').includes('>' + name + '<'), name);
  assert.ok(text('fxAnim').includes('Zoom speed'));
  assert.equal((text('fxKinds').match(/data-kind=/g) || []).length, 6);
  assert.ok((text('fxPresets').match(/data-preset=/g) || []).length >= 6, 'fewer than six preset palettes');
  assert.equal((text('fxStops').match(/data-remove=/g) || []).length, 5);
  assert.match(text('fxMode'), /Glow/);
  assert.equal(JSON.parse(d.getElementById('fxText').value).kind, 'mandelbrot');
  assert.ok(/<label for="fxs-size">/.test(text('fxShape')));
  const html = fs.readFileSync(path.join(pub, 'fractal.html'), 'utf8');
  assert.ok((html.match(/touch-action/g) || []).length === 2, 'touch-action should be set on the two canvases only');
  assert.doesNotMatch(html, /<table/);

  // A slider drives the recipe
  d.getElementById('fxControls').fire('input', { target: { dataset: { key: 'fold' }, value: '6' } });
  flush();
  assert.equal(JSON.parse(d.getElementById('fxText').value).fold, 6);
  d.getElementById('fxControls').fire('input', { target: { dataset: { key: 'ag' }, value: '1.6' } });
  d.getElementById('fxControls').fire('click', { target: { dataset: { kind: 'newton' }, closest() { return this; } } });
  flush();
  const r = JSON.parse(d.getElementById('fxText').value);
  assert.equal(r.kind, 'newton'); assert.equal(r.adjust.gamma, 1.6); assert.equal(r.power, 3);

  // Import refuses what the spec refuses and says why, and takes what is valid
  d.getElementById('fxText').value = JSON.stringify({ ...r, kind: 'lyapunov' });
  d.getElementById('fxImport').fire('click', {});
  assert.match(d.getElementById('fxStatus').textContent, /Unknown kind/);
  d.getElementById('fxText').value = JSON.stringify({ ...r, kind: 'julia', iter: 99999 });
  d.getElementById('fxImport').fire('click', {});
  assert.match(d.getElementById('fxStatus').textContent, /Moved into range: iter/);
  flush();
  assert.equal(JSON.parse(d.getElementById('fxText').value).iter, 5000);

  d.getElementById('fxRandom').fire('click', {}); flush();
  d.getElementById('fxReset').fire('click', {}); flush();
  assert.equal(JSON.parse(d.getElementById('fxText').value).kind, 'mandelbrot');
  const sizes = text('fxSize');
  for (const want of ['1080×720', '1080×2400', '3840×2160', 'Custom']) assert.ok(sizes.includes(want), want);
});

test('sky.html loads astronomy-engine and its data, draws, and describes what is tapped', () => {
  const timers = [], frames = [];
  const s = boot('sky.html', {
    performance: { now: () => 0 }, requestAnimationFrame: fn => (frames.push(fn), 1),
    setTimeout: fn => (timers.push(fn), timers.length), clearTimeout: () => {},
    matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {},
    devicePixelRatio: 2, Intl, Date, Float64Array,
  });
  const flush = () => frames.splice(0).forEach(fn => fn(0));
  assert.ok(s.Astro && s.Astronomy && s.SkyData, 'a script did not attach to the page');
  const d = s.document, text = id => d.getElementById(id).innerHTML;
  flush();
  assert.match(d.getElementById('skStatus').textContent, /\d{1,2}:\d{2}.*40\.71, -74\.01.*all sky/, 'the status line is not showing time, place and view');
  assert.equal((text('skUp').match(/data-body=/g) || []).length, 9, 'the Sun, Moon and seven planets should be listed');
  assert.ok(s.SkyData.constellations.length >= 80 && s.SkyData.stars.length >= 500);

  // choose the Moon from the list: a card with its phase and its times
  d.getElementById('skUp').fire('click', { target: { dataset: { body: 'Moon' }, closest() { return this; } } });
  flush();
  assert.equal(d.getElementById('skInfoTitle').textContent, 'Moon');
  for (const word of ['Magnitude', 'Position', 'Phase', 'Rises', 'Highest', 'Sets', 'Next full Moon']) assert.ok(text('skInfoFacts').includes(word), word);

  // the time slider moves the clock by the stated amount
  const before = d.getElementById('skStatus').textContent;
  d.getElementById('skOffset').value = '720';
  d.getElementById('skOffset').fire('input', {}); flush();
  assert.notEqual(d.getElementById('skStatus').textContent, before);
  assert.match(d.getElementById('skOffsetLabel').textContent, /Move 12 h/);

  // a latitude out of range is refused in words, and a good one is taken
  d.getElementById('skLat').value = '123'; d.getElementById('skLat').fire('change', {});
  assert.match(d.getElementById('skPlaceNote').textContent, /-90 to 90/);
  d.getElementById('skLat').value = '-33.87'; d.getElementById('skLon').value = '151.21'; d.getElementById('skLon').fire('change', {}); flush();
  assert.match(d.getElementById('skStatus').textContent, /-33\.87, 151\.21/);

  // look mode, red mode and a drag and a tap do not throw
  d.getElementById('skMode').fire('click', {}); flush();
  assert.match(d.getElementById('skStatus').textContent, /looking/);
  d.getElementById('skRed').checked = true; d.getElementById('skRed').fire('change', {}); flush();
  const cv = d.getElementById('skCanvas');
  cv.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
  cv.fire('pointermove', { pointerId: 1, clientX: 140, clientY: 120 });
  cv.fire('pointerup', { pointerId: 1, clientX: 140, clientY: 120, type: 'pointerup' });
  cv.fire('pointerdown', { pointerId: 2, clientX: 300, clientY: 200 });
  cv.fire('pointerup', { pointerId: 2, clientX: 300, clientY: 200, type: 'pointerup' });
  cv.fire('wheel', { deltaY: -100 }); flush();

  const html = fs.readFileSync(path.join(pub, 'sky.html'), 'utf8');
  assert.equal((html.match(/touch-action/g) || []).length, 1, 'touch-action should be set on the canvas only');
  assert.doesNotMatch(html, /<table/);
  assert.match(html, /requestPermission/, 'the iOS-style motion permission is not asked for');
  assert.match(html, /<label for="skLat">/);
});

function bootFractal(extra) {
  const timers = [];
  class ImageData { constructor(data, w, h) { this.data = data; this.width = w; this.height = h; } }
  const s = boot('fractal.html', Object.assign({
    URL, ImageData, performance: { now: () => 0 }, requestAnimationFrame: fn => (timers.push(fn), 1),
    setTimeout: (fn, ms) => (timers.push(Object.assign(() => fn(), { ms })), timers.length), clearTimeout: () => {},
    matchMedia: () => ({ matches: false }), location: { hash: '', href: 'https://x.test/fractal.html' },
    history: { replaceState() {} }, ResizeObserver: undefined, addEventListener() {},
  }, extra));
  // flush(true) runs only the 300 ms hash/text timer and drops the drawing timers (a loop over
  // hundreds of edits would otherwise render hundreds of full pictures)
  return { s, flush: only => timers.splice(0).filter(fn => !only || fn.ms === 300).forEach(fn => fn(0)) };
}

test('fractal.html: every option, at its edges and half typed, leaves a valid recipe and a picture', () => {
  const { s, flush } = bootFractal();
  const d = s.document, ctl = d.getElementById('fxControls');
  const keys = [];
  for (const host of ['fxShape', 'fxJulia', 'fxColour', 'fxLight', 'fxAdjust', 'fxAnim'])
    for (const m of d.getElementById(host).innerHTML.matchAll(/id="fxs-([a-z]+)" data-key/g)) keys.push(m[1]);
  assert.ok(keys.length >= 25, 'found only ' + keys.length + ' sliders');
  const status = () => d.getElementById('fxStatus').textContent;
  const read = () => JSON.parse(d.getElementById('fxText').value);
  for (const kind of ['mandelbrot', 'julia', 'phoenix', 'newton']) {
    ctl.fire('click', { target: { dataset: { kind }, closest() { return this; } } }); flush(true);
    for (const key of keys) {
      for (const value of ['0', '1', '-1', '5', '99999', '-99999', '0.5', '', '-', '.', '1e', 'abc']) {
        const before = read();
        ctl.fire('input', { target: { dataset: { key }, value } }); flush(true);
        assert.doesNotMatch(status(), /must be|Unknown|Unsupported|needs/, `${kind} ${key}=${JSON.stringify(value)}: ${status()}`);
        const after = read();
        assert.equal(after.kind, kind);
        if (value === '' || value === '-' || value === '.' || value === '1e' || value === 'abc')
          assert.deepEqual(after, before, `${kind} ${key}=${JSON.stringify(value)} changed the recipe while only half typed`);
        // the recipe the page now holds must itself be accepted by the validator unchanged
        const v = s.Fractal.validateRecipe(after);
        assert.ok(v.ok && v.clamped.length === 0, `${kind} ${key}=${value}: ${v.error || 'out of range: ' + v.clamped}`);
      }
    }
  }
});

test('fractal.html: the worker is started with the stamps of the files this page links', () => {
  const urls = [];
  class Worker { constructor(u) { urls.push(u); this.posted = []; Worker.all.push(this); } postMessage(m) { this.posted.push(m); } terminate() {} }
  Worker.all = [];
  const { s } = bootFractal({ Worker });
  const html = fs.readFileSync(path.join(pub, 'fractal.html'), 'utf8');
  const stamp = f => new RegExp('/scripts/' + f.replace('.', '\\.') + '\\?v=([0-9a-f]+)').exec(html)[1];
  const u = new URL(urls[0], 'https://x.test');
  assert.equal(u.pathname, '/scripts/fractal-worker.js');
  assert.equal(u.searchParams.get('v'), stamp('fractal-worker.js'));
  assert.equal(u.searchParams.get('m'), stamp('fractal.js'), 'the worker would import a different fractal.js from the page');
  assert.ok(Worker.all[0].posted.length >= 1, 'the first draw was not sent to the worker');
  // the recipe in the job is plain data (structured-clone safe)
  assert.doesNotThrow(() => JSON.stringify(Worker.all[0].posted[0]));
  assert.ok(s.Fractal);
});

test('fractal.html: a worker that fails hands its job back to the page, which still draws', () => {
  class Worker { constructor() { Worker.all.push(this); } postMessage() {} terminate() {} }
  Worker.all = [];
  const { s, flush } = bootFractal({ Worker });
  const d = s.document;
  Worker.all[0].onerror({});                 // the worker died holding the first draw
  flush();
  assert.match(d.getElementById('fxStatus').textContent, /^(\d+%)?$/);
  d.getElementById('fxControls').fire('input', { target: { dataset: { key: 'fold' }, value: '4' } }); flush();
  assert.equal(JSON.parse(d.getElementById('fxText').value).fold, 4);
});

test('each page loads the script it uses, and uses the script it loads', () => {
  // A page that reaches for Bases without loading bases.js is a blank page in a
  // browser and a passing test everywhere else.
  for (const page of ['baseconv.html', 'subnet.html', 'netcalc.html', 'techcalc.html', 'typing.html', 'password-generator.html', 'fractal.html', 'sky.html']) {
    const html   = fs.readFileSync(path.join(pub, page), 'utf8');
    const loaded = [...html.matchAll(/<script src="\/scripts\/([\w.-]+)\.js/g)].map(m => m[1]);
    const body   = html.replace(/<script src[^>]*><\/script>/g, '');
    for (const [file, name] of Object.entries({ bases: 'Bases', ipv4: 'IPv4', ipv6: 'IPv6', techcalc: 'TechCalc', typing: 'Typing', 'eff-wordlist': 'EffWords', fractal: 'Fractal', astro: 'Astro' })) {
      const used = new RegExp(`\\b${name}\\.`).test(body);
      assert.equal(used, loaded.includes(file),
        `${page}: ${name} is ${used ? 'used' : 'unused'} but ${file}.js is ${loaded.includes(file) ? '' : 'not '}loaded`);
    }
  }
});
