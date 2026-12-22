'use strict';
const { test } = require('node:test');
const assert   = require('node:assert');
const fs       = require('node:fs');
const path     = require('node:path');
const F        = require('../public/scripts/fractal.js');

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const fixture = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'fractal-v1.json'), 'utf8'));

// ── The shared fixture: the numbers the Kotlin side must also reproduce ─────

test('the fixture holds the recipes the contract names', () => {
  const fx = fixture();
  assert.deepEqual(fx.size, [64, 36]);
  assert.deepEqual(fx.pixels, [[0, 0], [32, 18], [63, 35]]);
  assert.deepEqual(fx.cases.slice(0, 4).map(c => c.name), ['mandelbrot-default', 'julia', 'burning-ship', 'mandelbrot-power-3']);
  assert.deepEqual(fx.cases.slice(0, 4).map(c => c.recipe.kind), ['mandelbrot', 'julia', 'burningship', 'mandelbrot']);
  assert.equal(fx.cases[1].recipe.c[0], -0.8);
  assert.equal(fx.cases[3].recipe.power, 3);
});

test('rendering each fixture recipe at 64x36 reproduces the recorded pixels', () => {
  const fx = fixture();
  for (const c of fx.cases) {
    const v = F.validateRecipe(c.recipe);
    assert.ok(v.ok, `${c.name}: ${v.error}`);
    assert.deepEqual(v.clamped, [], `${c.name} has numbers outside the clamps`);
    const d = F.render(v.recipe, ...fx.size);
    fx.pixels.forEach(([x, y], i) => {
      const o = (y * fx.size[0] + x) * 4;
      for (let k = 0; k < 3; k++)
        assert.ok(Math.abs(d[o + k] - c.rgb[i][k]) <= 2, `${c.name} pixel (${x},${y}) channel ${k}: ${d[o + k]} vs ${c.rgb[i][k]}`);
      assert.equal(d[o + 3], 255);
    });
  }
});

// ── Pixel mapping ───────────────────────────────────────────────────────────

test('pixel mapping: the middle of the image is the centre, and the width follows the aspect', () => {
  const r = { center: [-0.5, 0.25], scale: 2, rotate: 0 };
  const a = F.pixelToComplex(r, 4, 2, 1, 0), b = F.pixelToComplex(r, 4, 2, 2, 1);
  near(a[0], -0.5 + (1.5 - 2) / 2 * 2); near(a[1], 0.25 + (1 - 0.5) / 2 * 2);
  near(b[0], -0.5 + (2.5 - 2) / 2 * 2); near(b[1], 0.25 + (1 - 1.5) / 2 * 2);
  const top = F.pixelToComplex(r, 400, 100, 200, 0), bot = F.pixelToComplex(r, 400, 100, 200, 99);
  near(top[1] - bot[1], 2 * 99 / 100);                 // scale is the HEIGHT
  assert.ok(top[1] > bot[1]);                          // y runs up
});

test('pixel mapping: rotate turns the view counter-clockwise about the centre', () => {
  const r = { center: [1, 1], scale: 2, rotate: 90 };
  const p = F.pixelToComplex(r, 100, 100, 99, 49.5);   // x = 0.99, y = 0 before rotating
  near(p[0], 1, 1e-12); near(p[1], 1.99, 1e-12);
});

test('pan follows the finger and zoomAt keeps the point under the pointer fixed', () => {
  const r = Object.assign(F.defaultRecipe(), { rotate: 30 });
  const W = 300, H = 200;
  const before = F.pixelToComplex(r, W, H, 100, 80);
  const moved = F.pan(r, W, H, 40, -25);
  const after = F.pixelToComplex(moved, W, H, 140, 55);
  near(after[0], before[0], 1e-12); near(after[1], before[1], 1e-12);
  const z = F.zoomAt(r, W, H, 210, 33, 0.25);
  near(z.scale, r.scale * 0.25);
  const p0 = F.pixelToComplex(r, W, H, 210, 33), p1 = F.pixelToComplex(z, W, H, 210, 33);
  near(p0[0], p1[0], 1e-12); near(p0[1], p1[1], 1e-12);
  assert.equal(F.zoomAt(r, W, H, 0, 0, 1e-30).scale, F.CLAMPS.scale[0]);
});

// ── The maths ───────────────────────────────────────────────────────────────

test('escape: points known to be in or out of the set', () => {
  assert.equal(F.escape('mandelbrot', 2, 200, 0, 0), Infinity);
  assert.equal(F.escape('mandelbrot', 2, 200, -1, 0), Infinity);
  assert.ok(Number.isFinite(F.escape('mandelbrot', 2, 200, 1, 1)));
  // c = 1: z goes 1, 2, 5, 26, 677: the fifth step passes 256, so n = 5
  near(F.escape('mandelbrot', 2, 200, 1, 0), 5 + 1 - Math.log2(Math.log(677)), 1e-9);
});

test('escape: mu can be negative (a point that leaves on the first step)', () => {
  const mu = F.escape('mandelbrot', 2, 50, 300, 0);
  assert.ok(Number.isFinite(mu) && mu < 1);
});

test('escape: julia starts at the pixel and uses the recipe c', () => {
  near(F.escape('julia', 2, 50, 2, 0, 0, 0), 4 + 1 - Math.log2(Math.log(65536)), 1e-12);   // 4, 16, 256, 65536
  assert.equal(F.escape('julia', 2, 50, 0.5, 0, 0, 0), Infinity);
});

test('escape: burning ship takes absolute values, tricorn conjugates', () => {
  assert.equal(F.escape('burningship', 2, 100, -1.5, 0), F.escape('mandelbrot', 2, 100, -1.5, 0));
  assert.notEqual(F.escape('burningship', 2, 100, -1.8, -0.1), F.escape('mandelbrot', 2, 100, -1.8, -0.1));
  assert.notEqual(F.escape('burningship', 2, 100, -1.8, 0.1), F.escape('burningship', 2, 100, -1.8, -0.1));
  assert.notEqual(F.escape('tricorn', 2, 100, 0.4, 0.5), F.escape('mandelbrot', 2, 100, 0.4, 0.5));
  // hand-run tricorn, c = (0, 1): (0,1) -> (-1,1) -> (0,3) -> (-9,1) -> (80,19) -> (80,-19)^2 + c, escapes at step 6
  const zr = 80 * 80 - 19 * 19, zi = -2 * 80 * 19 + 1;
  near(F.escape('tricorn', 2, 100, 0, 1), 6 + 1 - Math.log2(Math.log(Math.hypot(zr, zi))), 1e-9);
});

test('power 3 follows the multiplication', () => {
  assert.equal(F.escape('mandelbrot', 3, 100, 0, 0), Infinity);
  near(F.escape('mandelbrot', 3, 100, 2, 0), 3 + 1 - Math.log2(Math.log(1002)), 1e-9);   // 2, 10, 1002
});

// ── Palette ─────────────────────────────────────────────────────────────────

test('palette: exact stops, midpoints, and the order of stops does not matter', () => {
  const pal = { stops: [[0, '#000000'], [0.5, '#ffffff']], cycles: 1, offset: 0 };
  assert.deepEqual(F.paletteColor(pal, 0), [0, 0, 0]);
  assert.deepEqual(F.paletteColor(pal, 0.25), [128, 128, 128]);
  assert.deepEqual(F.paletteColor(pal, 0.5), [255, 255, 255]);
  const swapped = { stops: [[0.5, '#ffffff'], [0, '#000000']], cycles: 1, offset: 0 };
  assert.deepEqual(F.paletteColor(swapped, 0.1), F.paletteColor(pal, 0.1));
});

test('palette: the gap after the last stop wraps around to the first', () => {
  const pal = { stops: [[0.2, '#ff0000'], [0.6, '#0000ff']], cycles: 1, offset: 0 };
  assert.deepEqual(F.paletteColor(pal, 0.9), [128, 0, 128]);                  // 0.6 -> 1.2, half way
  assert.deepEqual(F.paletteColor(pal, 0), [Math.round(255 * 2 / 3), 0, Math.round(255 / 3)]);
  const a = F.paletteColor(pal, 0.9999), b = F.paletteColor(pal, 0);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= 2, 'seam'));
  assert.deepEqual(F.paletteColor({ stops: [[0.3, '#102030']], cycles: 1, offset: 0 }, 0.8), [16, 32, 48]);
});

test('colours: 3 and 6 digit hex parse, anything else is null', () => {
  assert.deepEqual(F.parseColor('#abc'), [170, 187, 204]);
  assert.deepEqual(F.parseColor('#0A0b0C'), [10, 11, 12]);
  for (const bad of ['abc', '#abcd', '#12345g', 12, null, 'red']) assert.equal(F.parseColor(bad), null);
  assert.equal(F.toHex([1, 255, 16]), '#01ff10');
});

test('the inside colour, cycles and offset', () => {
  const r = F.defaultRecipe(); r.inside = '#123456';
  const d = F.render(r, 64, 36), o = (18 * 64 + 32) * 4;
  assert.deepEqual([d[o], d[o + 1], d[o + 2]], [0x12, 0x34, 0x56]);
  const base = F.render(F.defaultRecipe(), 64, 36);
  const r2 = F.defaultRecipe(); r2.palette.offset = 0.5;
  assert.notDeepEqual(F.render(r2, 64, 36), base);
  const r3 = F.defaultRecipe(); r3.palette.offset = 1;
  assert.deepEqual(F.render(r3, 64, 36), base);
});

test('rows can be drawn in bands and match the whole image', () => {
  const r = F.randomRecipe(() => 0.3);
  const W = 40, H = 30, whole = F.render(r, W, H), band = new Uint8ClampedArray(W * 10 * 4);
  F.renderRows(r, W, H, 10, 20, band);
  assert.deepEqual(Array.from(band), Array.from(whole.subarray(10 * W * 4, 20 * W * 4)));
});

// ── Validation ──────────────────────────────────────────────────────────────

test('validate: the spec example is accepted unchanged', () => {
  const spec = { v: 1, kind: 'mandelbrot', center: [-0.743643887, 0.131825904], scale: 0.0035, rotate: 0, iter: 400,
    c: [-0.8, 0.156], power: 2, palette: { stops: [[0, '#000764'], [0.16, '#206bcb'], [0.42, '#edffff'], [0.64, '#ffaa00'], [0.86, '#000200']], cycles: 1, offset: 0 }, inside: '#000000' };
  const v = F.validateRecipe(spec);
  assert.ok(v.ok); assert.deepEqual(v.recipe, spec); assert.deepEqual(v.clamped, []);
});

test('validate: unknown kind, wrong version and bad colours are refused, not guessed', () => {
  const ok = F.defaultRecipe();
  assert.match(F.validateRecipe({ ...ok, kind: 'lyapunov' }).error, /Unknown kind/);
  assert.match(F.validateRecipe({ ...ok, kind: undefined }).error, /Unknown kind/);
  assert.match(F.validateRecipe({ ...ok, v: 2 }).error, /version/);
  assert.match(F.validateRecipe({ ...ok, inside: 'black' }).error, /inside/);
  assert.match(F.validateRecipe({ ...ok, scale: 'big' }).error, /scale/);
  assert.match(F.validateRecipe({ ...ok, center: [1] }).error, /center/);
  assert.match(F.validateRecipe({ ...ok, center: undefined }).error, /center/);
  assert.match(F.validateRecipe({ ...ok, iter: NaN }).error, /numbers/);
  assert.match(F.validateRecipe({ ...ok, palette: { stops: [[0, '#000000']], cycles: 1, offset: 0 } }).error, /stops/);
  assert.match(F.validateRecipe({ ...ok, palette: { stops: [[0, '#000000'], [1, 'nope']] } }).error, /stop 2/);
  assert.match(F.validateRecipe(null).error, /object/);
  assert.match(F.validateRecipe([]).error, /object/);
  assert.match(F.parseRecipe('{oops').error, /JSON/);
});

test('validate: numbers are clamped and the clamping is reported', () => {
  const v = F.validateRecipe({ v: 1, kind: 'julia', center: [500, -500], scale: 1e-30, iter: 99999.6, power: 12.4, rotate: 720,
    c: [30, -30], palette: { stops: [[-1, '#fff'], [2, '#000']], cycles: 0, offset: 99 } });
  assert.ok(v.ok);
  const r = v.recipe;
  assert.deepEqual(r.center, [100, -100]); assert.equal(r.scale, 1e-13); assert.equal(r.iter, 5000);
  assert.equal(r.power, 8); assert.equal(r.rotate, 360); assert.deepEqual(r.c, [10, -10]);
  assert.deepEqual(r.palette.stops, [[0, '#ffffff'], [1, '#000000']]);
  assert.equal(r.palette.cycles, 0.1); assert.equal(r.palette.offset, 10);
  for (const k of ['center[0]', 'scale', 'iter', 'power', 'rotate', 'c[1]', 'cycles', 'offset', 'stops[0]']) assert.ok(v.clamped.includes(k), k);
  assert.equal(F.validateRecipe({ ...F.defaultRecipe(), iter: 1 }).recipe.iter, 10);
});

test('validate: missing optional fields take their defaults', () => {
  const v = F.validateRecipe({ v: 1, kind: 'tricorn', center: [0, 0], scale: 3 });
  assert.ok(v.ok);
  assert.equal(v.recipe.iter, 200); assert.equal(v.recipe.power, 2); assert.equal(v.recipe.inside, '#000000');
  assert.equal(v.recipe.palette.stops.length, 5); assert.deepEqual(v.recipe.c, [-0.8, 0.156]);
});

test('validate: extra keys are dropped', () => {
  const v = F.validateRecipe({ ...F.defaultRecipe(), evil: 'x' });
  assert.ok(v.ok); assert.deepEqual(Object.keys(v.recipe), ['v', 'kind', 'center', 'scale', 'rotate', 'iter', 'c', 'power', 'palette', 'inside']);
});

// ── Sharing ─────────────────────────────────────────────────────────────────

test('the URL hash round-trips random recipes', () => {
  for (let i = 0; i < 40; i++) {
    const r = F.randomRecipe(() => ((i * 0.6180339887) % 1));
    const h = F.encodeHash(r);
    assert.match(h, /^#r=[A-Za-z0-9_-]+$/);
    const back = F.decodeHash(h);
    assert.ok(back.ok, back.error);
    assert.deepEqual(back.recipe, r);
  }
  assert.ok(F.decodeHash('r=' + F.encodeHash(F.defaultRecipe()).slice(3)).ok);
});

test('the URL hash refuses junk without throwing', () => {
  for (const bad of ['', '#', '#r=', '#r=!!!', '#x=abc', '#r=e30', null, undefined]) assert.equal(F.decodeHash(bad).ok, false, String(bad));
});

test('stringify is canonical and parseRecipe reads it back', () => {
  const r = F.randomRecipe(() => 0.7);
  const text = F.stringify(r, true);
  assert.deepEqual(F.parseRecipe(text).recipe, r);
  assert.equal(F.stringify(r), F.stringify(F.parseRecipe(text).recipe));
});

test('there are presets, places and a random pick is always valid', () => {
  assert.ok(F.PALETTES.length >= 6);
  for (const p of F.PALETTES) assert.ok(F.validateRecipe({ ...F.defaultRecipe(), palette: p.palette }).ok, p.name);
  for (const s of F.SPOTS) assert.ok(F.validateRecipe({ ...F.defaultRecipe(), ...s }).ok, JSON.stringify(s));
  for (let i = 0; i < 50; i++) assert.ok(F.validateRecipe(F.randomRecipe()).ok);
});
