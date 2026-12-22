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
  F.paletteColor(pal, 0.9).forEach((v, i) => near(v, [128, 0, 128][i], 1));   // 0.6 -> 1.2, half way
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

// ── Options (FRACTALS.md "Options") ─────────────────────────────────────────

const withOpts = o => F.validateRecipe({ ...F.defaultRecipe(), ...o }).recipe;
const px = (d, W, x, y) => Array.from(d.subarray((y * W + x) * 4, (y * W + x) * 4 + 3));

test('options: every default reproduces plain v1 exactly', () => {
  const plain = F.defaultRecipe();
  const explicit = withOpts({ bailout: 256, p: -0.5, color: 'smooth', fold: 0, swirl: 0, stretch: [1, 1],
    warp: { amount: 0, freq: 3 }, light: { on: false }, adjust: { gamma: 1, brightness: 0, contrast: 1, saturation: 1, invert: false },
    anim: {}, trap: {} });
  assert.deepEqual(F.render(explicit, 48, 30), F.render(plain, 48, 30));
});

test('options: the fixture has the four option recipes and they render as recorded', () => {
  const fx = fixture();
  assert.deepEqual(fx.cases.slice(4).map(c => c.name), ['bands-fold-6', 'distance-light', 'trap-cross', 'newton-3']);
  assert.equal(fx.cases[4].recipe.fold, 6); assert.equal(fx.cases[4].recipe.color, 'bands');
  assert.equal(fx.cases[5].recipe.light.on, true); assert.equal(fx.cases[6].recipe.trap.shape, 'cross');
  assert.equal(fx.cases[7].recipe.kind, 'newton');
});

test('options: bailout changes where a point leaves, and mu still uses log|z|', () => {
  const P = F.prepare({ ...F.defaultRecipe(), bailout: 2 });
  const st = {}; F.iterate(P, 1, 0, st);          // c = 1: 1, 2, 5: first |z| > 2 is the third step (z = 5)
  assert.equal(st.n, 3);
  near(st.mu, 3 + 1 - Math.log2(Math.log(5)), 1e-12);
});

test('options: a non-integer power uses polar form and agrees with the integers it sits between', () => {
  const P = F.prepare({ ...F.defaultRecipe(), power: 2.5 });
  const st = {}; F.iterate(P, 0.3, 0.2, st);
  assert.ok(st.escaped === true || st.escaped === false);
  // polar form at an integer power equals multiplication: check z^3 via the generic path
  const a = F.escape('mandelbrot', 3, 80, 0.8, 0.7), b = F.escape('mandelbrot', 3.0000001, 80, 0.8, 0.7);
  assert.ok(Number.isFinite(a)); near(a, b, 1e-3);
  assert.equal(withOpts({ power: 2.54 }).power, 2.5);
  assert.equal(withOpts({ power: 1 }).power, 1.5);
});

test('options: phoenix follows z^2 + c.re + p * z(n-1), starting at the pixel', () => {
  // z0 = 0.5, prev = 0, c.re = 0.2, p = -0.5, c.im ignored:
  // z1 = 0.25 + 0.2 = 0.45 ; z2 = 0.2025 + 0.2 - 0.5*0.5 = 0.1525
  const P = F.prepare({ ...F.defaultRecipe(), kind: 'phoenix', c: [0.2, 9], p: -0.5, iter: 2 });
  const st = {}; F.iterate(P, 0.5, 0, st);
  near(st.zr, 0.1525, 1e-12); near(st.zi, 0, 1e-12);
  assert.equal(st.escaped, false);
});

test('options: newton finds the root of z^3 - 1 a pixel starts near, and the root index picks the hue', () => {
  const P = F.prepare({ ...F.defaultRecipe(), kind: 'newton', power: 3, iter: 40 });
  const st = {};
  F.iterate(P, 1.2, 0.1, st); assert.equal(st.escaped, true); assert.equal(st.root, 0);
  F.iterate(P, -0.6, 0.9, st); assert.equal(st.root, 1);              // near e^(2 pi i / 3)
  F.iterate(P, -0.6, -0.9, st); assert.equal(st.root, 2);
  // brightness is 1 - n/iter, so a quick convergence is bright
  const d = F.render(withOpts({ kind: 'newton', power: 3, iter: 40, scale: 3, center: [0, 0] }), 30, 20);
  assert.ok(d.some(v => v > 100));
  assert.equal(withOpts({ kind: 'newton', power: 12 }).power, 8);
  assert.equal(withOpts({ kind: 'newton' }).power, 3);
});

test('options: bands has no smoothing, so nearby pixels share a colour', () => {
  const r = withOpts({ color: 'bands', iter: 60 });
  const d = F.render(r, 80, 50);
  const colours = new Set(); for (let i = 0; i < d.length; i += 4) colours.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]);
  const smooth = new Set(), s = F.render(F.defaultRecipe(), 80, 50); for (let i = 0; i < s.length; i += 4) smooth.add(s[i] + ',' + s[i + 1] + ',' + s[i + 2]);
  assert.ok(colours.size < smooth.size / 2, `${colours.size} vs ${smooth.size}`);
});

test('options: distance estimate matches the formula on a hand-run point', () => {
  // c = 1: z = 1, 2, 5, 26, 677; dz = 1, 5, 21, 261+..., follow dz = 2 z dz + 1 from dz0 = 0
  let z = 0, dz = 0;
  for (let n = 1; n <= 5; n++) { dz = 2 * z * dz + 1; z = z * z + 1; }
  const P = F.prepare({ ...F.defaultRecipe(), color: 'distance' });
  const st = {}; F.iterate(P, 1, 0, st);
  near(st.zr, z, 1e-9); near(st.dzr, dz, 1e-9);
});

test('options: trap measures the closest approach to the shape, and the inside is trap-coloured', () => {
  const P = F.prepare(withOpts({ color: 'trap', trap: { shape: 'point', at: [0, 0], r: 0.5 }, iter: 5 }));
  const st = {}; F.iterate(P, 0, 0, st);                              // c = 0: z stays 0, distance 0
  assert.equal(st.trap, 0);
  const r = withOpts({ color: 'trap', trap: { shape: 'cross', at: [0, 0], r: 0.5 }, iter: 50 });
  const d = F.render(r, 64, 36), o = (18 * 64 + 32) * 4;
  assert.notDeepEqual([d[o], d[o + 1], d[o + 2]], [0, 0, 0]);        // not the black inside colour
  const c = F.prepare(withOpts({ color: 'trap', trap: { shape: 'circle', at: [0, 0], r: 1 }, iter: 5 }));
  F.iterate(c, 0.5, 0, st); assert.ok(st.trap < 1 && st.trap >= 0);
});

test('options: fold mirrors the view into spokes, swirl and warp and stretch move things', () => {
  const W = 60, H = 60;
  const folded = F.render(withOpts({ fold: 4, iter: 60, center: [0, 0], scale: 3 }), W, H);
  for (const [x, y] of [[10, 20], [25, 7], [41, 33]]) {
    // 4-fold with mirror: reflecting across the x axis (y -> H-1-y) and the y axis gives the same colour
    assert.deepEqual(px(folded, W, x, y), px(folded, W, x, H - 1 - y));
    assert.deepEqual(px(folded, W, x, y), px(folded, W, W - 1 - x, y));
  }
  const base = F.render(withOpts({ iter: 60 }), W, H);
  for (const o of [{ swirl: 2 }, { warp: { amount: 0.1, freq: 4 } }, { stretch: [2, 1] }]) assert.notDeepEqual(F.render(withOpts({ iter: 60, ...o }), W, H), base, JSON.stringify(o));
  // the centre pixel of a swirl does not move (the twist is zero at the middle)
  near(F.pixelToComplex(F.defaultRecipe(), 3, 3, 1, 1)[0], -0.5, 1e-12);
});

test('options: light shades the escaped pixels and leaves the inside alone', () => {
  const r0 = withOpts({ color: 'distance', iter: 100 }), r1 = withOpts({ color: 'distance', iter: 100, light: { on: true, strength: 1 } });
  const a = F.render(r0, 50, 30), b = F.render(r1, 50, 30);
  assert.notDeepEqual(a, b);
  assert.deepEqual(px(a, 50, 25, 15), px(b, 50, 25, 15));              // the middle is inside the set
  assert.deepEqual(F.render(withOpts({ kind: 'newton', iter: 30, scale: 3, center: [0, 0] }), 20, 12),
    F.render(withOpts({ kind: 'newton', iter: 30, scale: 3, center: [0, 0], light: { on: true } }), 20, 12));   // newton ignores light
});

test('options: adjust applies invert, contrast, brightness, saturation and gamma in that order', () => {
  const I = { gamma: 1, brightness: 0, contrast: 1, saturation: 1, invert: false };
  assert.deepEqual(F.adjustRgb({ ...I, invert: true }, [255, 0, 51]), [0, 255, 204]);
  assert.deepEqual(F.adjustRgb({ ...I, saturation: 0 }, [255, 0, 0]), [54, 54, 54]);              // Rec. 709 luma of red
  assert.deepEqual(F.adjustRgb({ ...I, brightness: 0.2 }, [0, 51, 255]), [51, 102, 255]);
  assert.deepEqual(F.adjustRgb({ ...I, contrast: 2 }, [128, 128, 128]), [129, 129, 129]);
  assert.deepEqual(F.adjustRgb({ ...I, contrast: 0 }, [10, 200, 90]), [128, 128, 128]);
  near(F.adjustRgb({ ...I, gamma: 2 }, [64, 64, 64])[0], Math.round(Math.sqrt(64 / 255) * 255), 1);
  // order: invert before brightness: white inverted is black, + 0.5 = 128 (not clamped white then inverted)
  near(F.adjustRgb({ ...I, invert: true, brightness: 0.5 }, [255, 255, 255])[0], 128, 1);
  // the inside colour is adjusted too
  const r = withOpts({ adjust: { invert: true } }), d = F.render(r, 64, 36), o = (18 * 64 + 32) * 4;
  assert.deepEqual([d[o], d[o + 1], d[o + 2]], [255, 255, 255]);
});

test('options: every new field is validated and clamped', () => {
  const v = F.validateRecipe({ ...F.defaultRecipe(), bailout: 1e9, p: 5, fold: 99.4, swirl: -50, stretch: [0.01, 99],
    color: 'trap', trap: { shape: 'circle', at: [1000, 0], r: 0 }, warp: { amount: 5, freq: 100 },
    light: { on: 1, angle: 1000, height: 0, strength: 3 }, adjust: { gamma: 0, brightness: 9, contrast: 99, saturation: -1, invert: 1 },
    anim: { offsetSpeed: 9, cOrbit: 9, zoomSpeed: -9 } });
  assert.ok(v.ok, v.error);
  const r = v.recipe;
  assert.equal(r.bailout, 1e6); assert.equal(r.p, 1); assert.equal(r.fold, 12); assert.equal(r.swirl, -10);
  assert.deepEqual(r.stretch, [0.25, 4]); assert.equal(r.trap.r, 0.001); assert.deepEqual(r.trap.at, [100, 0]);
  assert.deepEqual(r.warp, { amount: 1, freq: 20 });
  assert.deepEqual(r.light, { on: true, angle: 360, height: 1, strength: 1 });
  assert.deepEqual(r.adjust, { gamma: 0.2, brightness: 1, contrast: 3, saturation: 0, invert: true });
  assert.deepEqual(r.anim, { offsetSpeed: 1, cOrbit: 1, zoomSpeed: -1 });
  for (const k of ['bailout', 'p', 'fold', 'swirl', 'stretch[0]', 'trap.r', 'warp.amount', 'light.height', 'adjust.gamma', 'anim.cOrbit']) assert.ok(v.clamped.includes(k), k);
});

test('options: bad option values are refused, missing ones stay out', () => {
  const ok = F.defaultRecipe();
  assert.match(F.validateRecipe({ ...ok, color: 'rainbow' }).error, /colour mode/);
  assert.match(F.validateRecipe({ ...ok, trap: { shape: 'star' } }).error, /trap\.shape/);
  assert.match(F.validateRecipe({ ...ok, fold: 'six' }).error, /fold/);
  assert.match(F.validateRecipe({ ...ok, stretch: [1] }).error, /stretch/);
  assert.match(F.validateRecipe({ ...ok, warp: 3 }).error, /warp/);
  assert.match(F.validateRecipe({ ...ok, light: { angle: 'x' } }).error, /light\.angle/);
  assert.equal(F.validateRecipe(ok).recipe.fold, undefined);
  assert.deepEqual(F.validateRecipe({ ...ok, warp: { amount: 0.3 } }).recipe.warp, { amount: 0.3, freq: 3 });
});

test('options: they survive the URL hash and the canonical text', () => {
  for (const c of fixture().cases) {
    const r = F.validateRecipe(c.recipe).recipe;
    assert.deepEqual(F.decodeHash(F.encodeHash(r)).recipe, r, c.name);
    assert.deepEqual(F.parseRecipe(F.stringify(r, true)).recipe, r, c.name);
  }
});

// ── Progressive rendering and the worker ────────────────────────────────────

test('runJob: a coarse picture first, then bands that tile the full image and match render()', () => {
  const r = F.randomRecipe(() => 0.4), W = 50, H = 37, msgs = [], queue = [];
  F.runJob({ id: 7, recipe: r, W, H }, m => msgs.push(m), id => id === 7, fn => queue.push(fn));
  while (queue.length) queue.shift()();
  assert.equal(msgs[0].stage, 'coarse'); assert.equal(msgs[0].W, 7); assert.equal(msgs[0].H, 5);
  assert.equal(msgs[msgs.length - 1].stage, 'done');
  const whole = F.render(r, W, H), got = new Uint8ClampedArray(W * H * 4);
  let rows = 0;
  for (const m of msgs.filter(m => m.stage === 'band')) { got.set(m.data, m.y0 * W * 4); rows += m.rows; }
  assert.equal(rows, H);
  assert.deepEqual(Array.from(got), Array.from(whole));
});

test('runJob: quick stops after the coarse pass, coarse:false skips it, and a newer job cancels', () => {
  const r = F.defaultRecipe(), a = [], b = [], c = [], q = [];
  F.runJob({ id: 1, recipe: r, W: 40, H: 30, quick: true, div: 4 }, m => a.push(m.stage), () => true, fn => q.push(fn));
  assert.deepEqual(a, ['coarse', 'done']);
  F.runJob({ id: 2, recipe: r, W: 40, H: 30, coarse: false }, m => b.push(m.stage), () => true, fn => q.push(fn));
  while (q.length) q.shift()();
  assert.ok(!b.includes('coarse') && b.includes('band'));
  let current = 3;
  F.runJob({ id: 3, recipe: { ...r, iter: 5000 }, W: 400, H: 300 }, m => c.push(m.stage), id => id === current, fn => q.push(fn));
  current = 4;                                          // a newer job arrives before the next step
  while (q.length) q.shift()();
  assert.ok(!c.includes('done'));
});

test('the worker script loads fractal.js by a stamped address and renders on request', () => {
  const vm = require('node:vm');
  const posted = [], later = [], loaded = [];
  const self = {
    location: { search: '?v=aaaa1111&m=bbbb2222' },
    importScripts: u => { loaded.push(u); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'fractal.js'), 'utf8'), ctx); },
    postMessage: (m) => posted.push(m), setTimeout: fn => later.push(fn),
  };
  const ctx = vm.createContext({ self, Uint8ClampedArray, Math, JSON, Number, Object, Array });
  ctx.globalThis = ctx; ctx.global = ctx;
  self.Fractal = undefined;
  // fractal.js assigns its global on globalThis, which is the context here; the worker reads self.Fractal
  Object.defineProperty(self, 'Fractal', { get: () => ctx.Fractal });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'fractal-worker.js'), 'utf8'), ctx);
  assert.deepEqual(loaded, ['/scripts/fractal.js?v=bbbb2222']);
  self.onmessage({ data: { id: 1, recipe: F.defaultRecipe(), W: 32, H: 20 } });
  assert.equal(posted[0].stage, 'coarse');
  while (later.length) later.shift()();
  assert.equal(posted[posted.length - 1].stage, 'done');
});

// ── Options: every control, as the page builds the recipe from it ───────────

const vm = require('node:vm');
const sliders = () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'fractal.html'), 'utf8');
  const body = /const SLIDERS = \[([\s\S]*?)\n    \];/.exec(html)[1];
  const grp = (r, k) => Object.assign({}, F.OPTION_DEFAULTS[k], r[k]);
  const setGrp = (r, k, f, v) => { r[k] = grp(r, k); r[k][f] = v; };
  return vm.runInNewContext('[' + body + ']', { grp, setGrp, log2s: Math.log2, isJ: r => r.kind === 'julia' || r.kind === 'phoenix', Math });
};
const distinct = d => { const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return s.size; };
const runAll = (recipe, W, H) => {
  const parts = [];
  F.runJob({ id: 1, recipe, W, H }, (m) => parts.push(m), () => true, fn => fn());
  assert.equal(parts[parts.length - 1].stage, 'done');
  const out = new Uint8ClampedArray(W * H * 4);
  for (const m of parts) if (m.stage === 'band') out.set(m.data, m.y0 * W * 4);
  return out;
};

test('readNumber: half-typed text is not a number, real numbers are moved into range', () => {
  for (const t of ['', ' ', '-', '+', '.', '-.', '1e', '1e-', 'abc', '1,5', '--1', null, undefined]) assert.equal(F.readNumber(t, -5, 5), null, JSON.stringify(t));
  assert.equal(F.readNumber('2.5', 0, 5), 2.5);
  assert.equal(F.readNumber('-3', -5, 5), -3);
  assert.equal(F.readNumber('99', 0, 5), 5);
  assert.equal(F.readNumber('-99', 0, 5), 0);
  assert.equal(F.readNumber('.5', 0, 5), 0.5);
  assert.equal(F.readNumber('1e2', 0, 500), 100);
  assert.equal(F.readNumber('5.', 0, 9), 5);
});

test('every slider, at its edges, on every kind: valid, rendered, not blank, no NaN', () => {
  const S = sliders();
  assert.ok(S.length >= 25);
  const combos = [];
  for (const kind of F.KINDS) { for (const mode of F.COLOR_MODES) combos.push([kind, mode, false]); combos.push([kind, 'smooth', true]); }
  for (const [kind, mode, light] of combos) for (const row of S) {
    const [group, key, , min, max, , nmin, nmax, get, set] = row;
    for (const v of [min, max, nmin, nmax, (min + max) / 2]) {
      const r = F.defaultRecipe(); r.kind = kind; r.color = mode;
      if (kind === 'newton') r.power = 3;
      if (kind === 'phoenix') r.p = -0.5;
      if (light) r.light = Object.assign({}, F.OPTION_DEFAULTS.light, { on: true });
      set(r, v);
      const ok = F.validateRecipe(r);
      const what = `${kind}/${mode}/light=${light} ${key}=${v}`;
      assert.ok(ok.ok, what + ': ' + ok.error);
      assert.ok(Number.isFinite(get(ok.recipe)), what + ': the control would show NaN');
      const px = runAll(ok.recipe, 16, 10);
      assert.equal(px.length, 16 * 10 * 4);
      // zoomed far in (size) a view can be one flat colour, and brightness -1 or contrast 0 is black on purpose, and a number typed past the slider (c = 10) sends every point away at once
      if (key !== 'size' && group !== 'adjust' && v >= min && v <= max) assert.ok(distinct(px) >= 2, what + ': blank picture');
    }
  }
});

test('a recipe built the way the page builds it, option after option, stays valid and drawable', () => {
  const S = sliders(), byKey = Object.fromEntries(S.map(s => [s[1], s]));
  let r = F.defaultRecipe();
  for (const row of S) {
    const [, key, , min, max, , nmin, nmax, , set] = row;
    for (const raw of [String(min), String(max), '', '-', String((min + max) / 2)]) {
      const v = F.readNumber(raw, nmin, nmax);
      if (v === null) continue;
      const next = JSON.parse(JSON.stringify(r)); byKey[key][9](next, v);
      const ok = F.validateRecipe(next);
      assert.ok(ok.ok, key + ' ' + raw + ': ' + ok.error);
      r = ok.recipe;
    }
    assert.ok(distinct(runAll(r, 20, 12)) >= 1);
  }
  // all of it survives the text form the page puts in the URL and the box
  const back = F.parseRecipe(F.stringify(r));
  assert.ok(back.ok && back.clamped.length === 0, back.error);
  assert.deepEqual(F.decodeHash(F.encodeHash(r)).recipe, r);
});
