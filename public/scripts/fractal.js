'use strict';
/**
 * fractal.js — the fractal recipe format (v1) and its renderer.
 *
 * Pure: no DOM, no I/O. A classic script (global `Fractal` plus module.exports) for
 * the reason at the top of bases.js. The web worker loads this same file with
 * importScripts, so the page and the worker can never disagree about the maths.
 *
 * THE CONTRACT. The recipe format is shared with the Octopus keyboard (Kotlin), and
 * this file must give the same pixels as it, to within +-2 per channel. The contract
 * is octopus-vault/FRACTALS.md; test/fractal.test.js checks the numbers recorded in
 * fixtures/fractal-v1.json. Read this header before changing anything below, and
 * change the contract (and bump `v`) first.
 *
 * Where the written spec leaves a choice, this is what was chosen (the Kotlin side
 * must do the same):
 *  - z starts at 0 and the pixel is c, except Julia: z starts at the pixel and c is
 *    the recipe's `c`. Burning ship and tricorn start at z = 0 like Mandelbrot.
 *  - One step is: (burning ship) re = |re|, im = |im|; (tricorn) im = -im; then
 *    z = z^power + c, with z^power by repeated complex multiplication.
 *  - `n` is the number of steps done when |z|^2 first exceeds 65536 (so n >= 1).
 *    A pixel that has not escaped after `iter` steps is inside. (Escaping exactly on
 *    step `iter` still counts as escaped.)
 *  - mu = n + 1 - log2(log(|z|)), with |z| the modulus (not squared), natural log.
 *  - t = frac(mu / iter * cycles * 10 + offset), where frac(x) = x - floor(x), so a
 *    negative value wraps up into 0..1.
 *  - Palette colours are rounded to the nearest integer per channel (Math.round).
 *  - Rotation: (x, y) -> (x cos a - y sin a, x sin a + y cos a), a = rotate in
 *    degrees, counter-clockwise. Then the centre is added.
 *  - Out-of-range numbers in an imported recipe are clamped, see CLAMPS. A missing
 *    optional field takes its default; a missing or non-numeric centre or scale, an
 *    unknown kind, a wrong `v` or a bad colour is refused.
 */
(function (global) {

  const KINDS = ['mandelbrot', 'julia', 'burningship', 'tricorn'];
  const BAILOUT2 = 65536;                       // |z| > 256

  /** [min, max] for each number a recipe carries. */
  const CLAMPS = {
    scale: [1e-13, 64], center: [-100, 100], rotate: [-360, 360], iter: [10, 5000],
    power: [2, 8], c: [-10, 10], cycles: [0.1, 100], offset: [-10, 10], stops: [2, 32],
  };

  const DEFAULT_PALETTE = {
    stops: [[0, '#000764'], [0.16, '#206bcb'], [0.42, '#edffff'], [0.64, '#ffaa00'], [0.86, '#000200']],
    cycles: 1, offset: 0,
  };

  const clone = o => JSON.parse(JSON.stringify(o));

  function defaultRecipe() {
    return {
      v: 1, kind: 'mandelbrot', center: [-0.5, 0], scale: 2.6, rotate: 0, iter: 200,
      c: [-0.8, 0.156], power: 2, palette: clone(DEFAULT_PALETTE), inside: '#000000',
    };
  }

  // ── Colours ───────────────────────────────────────────────────────────────

  /** "#rrggbb" or "#rgb" -> [r, g, b], or null. */
  function parseColor(s) {
    if (typeof s !== 'string') return null;
    let m = /^#([0-9a-f]{6})$/i.exec(s.trim());
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    m = /^#([0-9a-f]{3})$/i.exec(s.trim());
    if (m) return [0, 1, 2].map(i => parseInt(m[1][i] + m[1][i], 16));
    return null;
  }
  const hex2 = n => (n < 16 ? '0' : '') + n.toString(16);
  const toHex = rgb => '#' + rgb.map(hex2).join('');

  // ── Palette ───────────────────────────────────────────────────────────────

  /** Sorted by position (stable), ready for paletteAt: [{p, rgb}]. */
  function compilePalette(palette) {
    return palette.stops
      .map(([p, color], i) => ({ p, rgb: parseColor(color), i }))
      .sort((a, b) => a.p - b.p || a.i - b.i);
  }

  /**
   * Colour at t (0..1) of a compiled palette. Linear in sRGB between neighbouring
   * stops; the gap after the last stop wraps around to the first.
   */
  function paletteAt(stops, t, out) {
    const n = stops.length;
    out = out || [0, 0, 0];
    if (n === 1) { out[0] = stops[0].rgb[0]; out[1] = stops[0].rgb[1]; out[2] = stops[0].rgb[2]; return out; }
    let a, b, pa, pb;
    if (t >= stops[n - 1].p) {                       // last stop -> first stop, wrapping
      a = stops[n - 1]; b = stops[0]; pa = a.p; pb = b.p + 1;
    } else if (t < stops[0].p) {                     // before the first: same wrap gap, t + 1
      a = stops[n - 1]; b = stops[0]; pa = a.p; pb = b.p + 1; t += 1;
    } else {
      let k = 0;
      while (k < n - 2 && t >= stops[k + 1].p) k++;
      a = stops[k]; b = stops[k + 1]; pa = a.p; pb = b.p;
    }
    const span = pb - pa;
    const f = span > 0 ? (t - pa) / span : 0;
    for (let i = 0; i < 3; i++) out[i] = Math.round(a.rgb[i] + (b.rgb[i] - a.rgb[i]) * f);
    return out;
  }

  /** Convenience for one-off use (the editor's strip, tests): t -> [r, g, b]. */
  function paletteColor(palette, t) { return paletteAt(compilePalette(palette), t); }

  // ── View geometry ─────────────────────────────────────────────────────────

  function rot(recipe) {
    const a = (recipe.rotate || 0) * Math.PI / 180;
    return [Math.cos(a), Math.sin(a)];
  }

  /** Pixel (px, py) in a W x H image -> the complex point [re, im] it shows. */
  function pixelToComplex(recipe, W, H, px, py) {
    const x = (px + 0.5 - W / 2) / H * recipe.scale;
    const y = (H / 2 - py - 0.5) / H * recipe.scale;
    const [cs, sn] = rot(recipe);
    return [recipe.center[0] + x * cs - y * sn, recipe.center[1] + x * sn + y * cs];
  }

  /** Move the view so the picture follows a drag of (dx, dy) pixels. Returns a new recipe. */
  function pan(recipe, W, H, dx, dy) {
    const x = -dx / H * recipe.scale, y = dy / H * recipe.scale;
    const [cs, sn] = rot(recipe);
    const r = clone(recipe);
    r.center = [recipe.center[0] + x * cs - y * sn, recipe.center[1] + x * sn + y * cs];
    return r;
  }

  /** Scale by `factor` (<1 zooms in) keeping the point under pixel (px, py) fixed. */
  function zoomAt(recipe, W, H, px, py, factor) {
    const scale = Math.min(CLAMPS.scale[1], Math.max(CLAMPS.scale[0], recipe.scale * factor));
    const p = pixelToComplex(recipe, W, H, px, py);
    const x = (px + 0.5 - W / 2) / H * scale, y = (H / 2 - py - 0.5) / H * scale;
    const [cs, sn] = rot(recipe);
    const r = clone(recipe);
    r.scale = scale;
    r.center = [p[0] - (x * cs - y * sn), p[1] - (x * sn + y * cs)];
    return r;
  }

  // ── The iteration ─────────────────────────────────────────────────────────

  /**
   * Smooth escape value mu for one point, or Infinity when the point stays inside (mu itself can be negative).
   * kind is one of KINDS; (px, py) is the complex point; (cr, ci) only matters for julia.
   */
  function escape(kind, power, iter, px, py, cr, ci) {
    let zr, zi;
    if (kind === 'julia') { zr = px; zi = py; } else { zr = 0; zi = 0; cr = px; ci = py; }
    const ship = kind === 'burningship', tri = kind === 'tricorn';
    for (let n = 1; n <= iter; n++) {
      let ar = zr, ai = zi;
      if (ship) { ar = Math.abs(ar); ai = Math.abs(ai); } else if (tri) ai = -ai;
      let pr, pi;
      if (power === 2) { pr = ar * ar - ai * ai; pi = 2 * ar * ai; }
      else {
        pr = ar; pi = ai;
        for (let k = 1; k < power; k++) { const t = pr * ar - pi * ai; pi = pr * ai + pi * ar; pr = t; }
      }
      zr = pr + cr; zi = pi + ci;
      const m = zr * zr + zi * zi;
      if (m > BAILOUT2) return n + 1 - Math.log2(Math.log(Math.sqrt(m)));
    }
    return Infinity;
  }

  const frac = x => x - Math.floor(x);

  /**
   * Render rows [y0, y1) of the W x H image into `out` (RGBA, length W*(y1-y0)*4).
   * Rows are independent, so a worker can draw any band in any order.
   */
  function renderRows(recipe, W, H, y0, y1, out) {
    const stops = compilePalette(recipe.palette);
    const inside = parseColor(recipe.inside) || [0, 0, 0];
    const { kind, power, iter } = recipe;
    const k = recipe.palette.cycles * 10 / iter, off = recipe.palette.offset;
    const [cs, sn] = rot(recipe);
    const [cx, cy] = recipe.center, [jr, ji] = recipe.c;
    const rgb = [0, 0, 0];
    let o = 0;
    for (let py = y0; py < y1; py++) {
      const y = (H / 2 - py - 0.5) / H * recipe.scale;
      for (let px = 0; px < W; px++) {
        const x = (px + 0.5 - W / 2) / H * recipe.scale;
        const mu = escape(kind, power, iter, cx + x * cs - y * sn, cy + x * sn + y * cs, jr, ji);
        let c;
        if (mu === Infinity) c = inside;
        else c = paletteAt(stops, frac(mu * k + off), rgb);
        out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
        o += 4;
      }
    }
    return out;
  }

  /** The whole image: a Uint8ClampedArray of W*H*4 RGBA bytes. */
  function render(recipe, W, H) {
    return renderRows(recipe, W, H, 0, H, new Uint8ClampedArray(W * H * 4));
  }

  // ── Validation ────────────────────────────────────────────────────────────

  const fail = error => ({ ok: false, error });
  const clampTo = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
  const isNum = v => typeof v === 'number' && Number.isFinite(v);

  /**
   * Check and clean an untrusted recipe object. Returns { ok: true, recipe } with every
   * number clamped (and `clamped` naming what was moved), or { ok: false, error }.
   */
  function validateRecipe(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('A recipe is a JSON object.');
    if (input.v !== 1) return fail(`Unsupported recipe version ${JSON.stringify(input.v)}; this reads version 1.`);
    if (!KINDS.includes(input.kind)) return fail(`Unknown kind ${JSON.stringify(input.kind)}; use one of ${KINDS.join(', ')}.`);
    const d = defaultRecipe();
    const clamped = [];
    const num = (name, v, range, int) => {
      if (int) v = Math.round(v);
      const c = clampTo(v, range);
      if (c !== v) clamped.push(name);
      return c;
    };
    const pair = (name, v, range, def) => {
      if (v === undefined) return def.slice();
      if (!Array.isArray(v) || v.length !== 2 || !v.every(isNum)) return null;
      return v.map((x, i) => num(`${name}[${i}]`, x, range));
    };

    const center = input.center === undefined ? null : pair('center', input.center, CLAMPS.center, null);
    if (!center) return fail('"center" must be two numbers, [re, im].');
    if (!isNum(input.scale)) return fail('"scale" must be a number.');
    const c = pair('c', input.c, CLAMPS.c, d.c);
    if (!c) return fail('"c" must be two numbers, [re, im].');

    const opt = (name, v, def, range, int) => {
      if (v === undefined) return def;
      if (!isNum(v)) return null;
      return num(name, v, range, int);
    };
    const rotate = opt('rotate', input.rotate, 0, CLAMPS.rotate);
    const iter = opt('iter', input.iter, d.iter, CLAMPS.iter, true);
    const power = opt('power', input.power, 2, CLAMPS.power, true);
    if (rotate === null || iter === null || power === null) return fail('"rotate", "iter" and "power" must be numbers.');

    const p = input.palette === undefined ? clone(DEFAULT_PALETTE) : input.palette;
    if (!p || typeof p !== 'object' || !Array.isArray(p.stops)) return fail('"palette.stops" must be a list of [position, "#rrggbb"].');
    if (p.stops.length < CLAMPS.stops[0] || p.stops.length > CLAMPS.stops[1])
      return fail(`A palette needs ${CLAMPS.stops[0]} to ${CLAMPS.stops[1]} stops, not ${p.stops.length}.`);
    const stops = [];
    for (let i = 0; i < p.stops.length; i++) {
      const s = p.stops[i];
      const rgb = Array.isArray(s) && s.length === 2 && isNum(s[0]) ? parseColor(s[1]) : null;
      if (!rgb) return fail(`Palette stop ${i + 1} must be [position, "#rrggbb"].`);
      stops.push([num(`stops[${i}]`, s[0], [0, 1]), toHex(rgb)]);
    }
    const cycles = opt('cycles', p.cycles, 1, CLAMPS.cycles);
    const offset = opt('offset', p.offset, 0, CLAMPS.offset);
    if (cycles === null || offset === null) return fail('"palette.cycles" and "palette.offset" must be numbers.');

    let inside = '#000000';
    if (input.inside !== undefined) {
      const rgb = parseColor(input.inside);
      if (!rgb) return fail('"inside" must be a colour like "#000000".');
      inside = toHex(rgb);
    }
    const scale = num('scale', input.scale, CLAMPS.scale);
    return {
      ok: true, clamped,
      recipe: { v: 1, kind: input.kind, center, scale, rotate, iter, c, power, palette: { stops, cycles, offset }, inside },
    };
  }

  /** Text (pasted JSON) -> validateRecipe's answer. */
  function parseRecipe(text) {
    let obj;
    try { obj = JSON.parse(String(text)); } catch (e) { return fail('That is not valid JSON.'); }
    return validateRecipe(obj);
  }

  /** Canonical JSON: fixed key order, so the same recipe always gives the same text. */
  function stringify(recipe, pretty) {
    const r = recipe;
    const o = {
      v: 1, kind: r.kind, center: r.center, scale: r.scale, rotate: r.rotate, iter: r.iter,
      c: r.c, power: r.power, palette: { stops: r.palette.stops, cycles: r.palette.cycles, offset: r.palette.offset },
      inside: r.inside,
    };
    return pretty ? JSON.stringify(o, null, 2) : JSON.stringify(o);
  }

  // ── URL hash: #r=<base64url of the recipe JSON> ───────────────────────────

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function b64urlEncode(str) {                      // the JSON is ASCII (numbers, hex colours)
    let out = '';
    for (let i = 0; i < str.length; i += 3) {
      const a = str.charCodeAt(i), b = str.charCodeAt(i + 1), c = str.charCodeAt(i + 2);
      const n = (a << 16) | ((b || 0) << 8) | (c || 0);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
      if (i + 1 < str.length) out += B64[(n >> 6) & 63];
      if (i + 2 < str.length) out += B64[n & 63];
    }
    return out;
  }
  function b64urlDecode(s) {
    let bits = 0, acc = 0, out = '';
    for (const ch of s) {
      const v = B64.indexOf(ch);
      if (v < 0) throw new Error('bad base64');
      acc = (acc << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((acc >> bits) & 255); }
    }
    return out;
  }

  function encodeHash(recipe) { return '#r=' + b64urlEncode(stringify(recipe)); }

  /** "#r=…" (or "r=…") -> validateRecipe's answer. */
  function decodeHash(hash) {
    const m = /^#?r=([A-Za-z0-9_-]+)$/.exec(String(hash || ''));
    if (!m) return fail('No recipe in the link.');
    let text;
    try { text = b64urlDecode(m[1]); } catch (e) { return fail('The link is damaged.'); }
    return parseRecipe(text);
  }

  // ── Presets and known-interesting places ──────────────────────────────────

  const PALETTES = [
    { name: 'Classic', palette: clone(DEFAULT_PALETTE) },
    { name: 'Fire', palette: { stops: [[0, '#000000'], [0.25, '#7a0c00'], [0.5, '#ff4a00'], [0.75, '#ffc800'], [1, '#fffbe0']], cycles: 1, offset: 0 } },
    { name: 'Ice', palette: { stops: [[0, '#02061a'], [0.3, '#0b4f9c'], [0.6, '#7fd6ff'], [0.85, '#ffffff']], cycles: 1, offset: 0 } },
    { name: 'Neon', palette: { stops: [[0, '#12002b'], [0.25, '#ff00c8'], [0.5, '#00f0ff'], [0.75, '#7bff00'], [0.9, '#ffe600']], cycles: 2, offset: 0 } },
    { name: 'Sunset', palette: { stops: [[0, '#1b0b3a'], [0.3, '#8a1f79'], [0.55, '#ff5e5b'], [0.8, '#ffb347'], [1, '#ffe9a8']], cycles: 1, offset: 0 } },
    { name: 'Forest', palette: { stops: [[0, '#02150a'], [0.35, '#0b6b3a'], [0.65, '#9bd34a'], [0.9, '#f4f1c2']], cycles: 1, offset: 0 } },
    { name: 'Rainbow', palette: { stops: [[0, '#ff0000'], [0.17, '#ffaa00'], [0.33, '#ffff00'], [0.5, '#00dd44'], [0.67, '#00aaff'], [0.83, '#6a00ff']], cycles: 1, offset: 0 } },
    { name: 'Mono', palette: { stops: [[0, '#000000'], [0.5, '#ffffff']], cycles: 2, offset: 0 } },
    { name: 'Candy', palette: { stops: [[0, '#ffd1e8'], [0.33, '#b28dff'], [0.66, '#5ce1e6'], [0.9, '#fff3b0']], cycles: 1, offset: 0 } },
  ];

  /** Places worth looking at, for the Random button. */
  const SPOTS = [
    { kind: 'mandelbrot', center: [-0.743643887, 0.131825904], scale: 0.0035, iter: 400 },
    { kind: 'mandelbrot', center: [-0.7453, 0.1127], scale: 0.0065, iter: 500 },
    { kind: 'mandelbrot', center: [-1.7685, -0.0013], scale: 0.01, iter: 400 },
    { kind: 'mandelbrot', center: [0.2549, 0.0005], scale: 0.01, iter: 400 },
    { kind: 'mandelbrot', center: [-0.16, 1.0405], scale: 0.03, iter: 400 },
    { kind: 'mandelbrot', center: [-0.5, 0], scale: 2.6, iter: 250 },
    { kind: 'julia', center: [0, 0], scale: 3, iter: 300, c: [-0.8, 0.156] },
    { kind: 'julia', center: [0, 0], scale: 3, iter: 300, c: [0.285, 0.01] },
    { kind: 'julia', center: [0, 0], scale: 3, iter: 300, c: [-0.70176, -0.3842] },
    { kind: 'julia', center: [0, 0], scale: 3, iter: 300, c: [-0.4, 0.6] },
    { kind: 'julia', center: [0, 0], scale: 3, iter: 300, c: [0.355, 0.355] },
    { kind: 'burningship', center: [-1.7443, -0.0173], scale: 0.06, iter: 300 },
    { kind: 'burningship', center: [-0.5, -0.5], scale: 3.4, iter: 200 },
    { kind: 'tricorn', center: [-0.3, 0], scale: 3.2, iter: 200 },
    { kind: 'tricorn', center: [-1.0, 0], scale: 0.6, iter: 300 },
  ];

  /** A random known place with a random preset palette (and a random cycle and tilt). */
  function randomRecipe(rnd) {
    rnd = rnd || Math.random;
    const spot = SPOTS[Math.floor(rnd() * SPOTS.length)];
    const pal = PALETTES[Math.floor(rnd() * PALETTES.length)];
    const r = defaultRecipe();
    Object.assign(r, clone(spot));
    if (!spot.c) r.c = defaultRecipe().c;
    r.palette = clone(pal.palette);
    r.palette.cycles = [1, 1, 2, 3][Math.floor(rnd() * 4)];
    r.palette.offset = Math.round(rnd() * 100) / 100;
    r.rotate = rnd() < 0.5 ? 0 : Math.round(rnd() * 360 - 180);
    return validateRecipe(r).recipe;
  }

  const API = {
    KINDS, CLAMPS, BAILOUT2, DEFAULT_PALETTE, PALETTES, SPOTS,
    defaultRecipe, randomRecipe, parseColor, toHex, compilePalette, paletteAt, paletteColor,
    pixelToComplex, pan, zoomAt, escape, renderRows, render,
    validateRecipe, parseRecipe, stringify, encodeHash, decodeHash,
  };
  if (typeof module === 'object' && module.exports) module.exports = API;
  global.Fractal = API;

})(typeof globalThis !== 'undefined' ? globalThis : this);
