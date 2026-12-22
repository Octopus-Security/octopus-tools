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

  const KINDS = ['mandelbrot', 'julia', 'burningship', 'tricorn', 'phoenix', 'newton'];
  const COLOR_MODES = ['smooth', 'bands', 'distance', 'trap'];
  const TRAP_SHAPES = ['point', 'cross', 'circle'];

  /** [min, max] for each number a recipe carries. */
  const CLAMPS = {
    scale: [1e-13, 64], center: [-100, 100], rotate: [-360, 360], iter: [10, 5000],
    power: [1.5, 8], newtonPower: [3, 8], c: [-10, 10], cycles: [0.1, 100], offset: [-10, 10], stops: [2, 32],
    bailout: [2, 1e6], p: [-1, 1], trapAt: [-100, 100], trapR: [0.001, 100],
    fold: [0, 12], swirl: [-10, 10], stretch: [0.25, 4], warpAmount: [-1, 1], warpFreq: [0.5, 20],
    lightAngle: [-360, 360], lightHeight: [1, 10], lightStrength: [0, 1],
    gamma: [0.2, 5], brightness: [-1, 1], contrast: [0, 3], saturation: [0, 3],
    offsetSpeed: [-1, 1], cOrbit: [0, 1], zoomSpeed: [-1, 1],
  };

  /** What an omitted option means. These reproduce plain v1 exactly. */
  const OPTION_DEFAULTS = {
    bailout: 256, p: -0.5, color: 'smooth', trap: { shape: 'point', at: [0, 0], r: 0.5 },
    fold: 0, swirl: 0, stretch: [1, 1], warp: { amount: 0, freq: 3 },
    light: { on: false, angle: 45, height: 1.5, strength: 0.6 },
    adjust: { gamma: 1, brightness: 0, contrast: 1, saturation: 1, invert: false },
    anim: { offsetSpeed: 0, cOrbit: 0, zoomSpeed: 0 },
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

  const TAU = Math.PI * 2;
  const frac = x => x - Math.floor(x);
  const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);

  // Scratch for the complex helpers, so the hot loop allocates nothing.
  let QR = 0, QI = 0;

  /** (ar + i ai)^p into QR, QI. Integer p by repeated multiplication, otherwise polar. */
  function cpow(ar, ai, p) {
    if (p === 2) { QR = ar * ar - ai * ai; QI = 2 * ar * ai; return; }
    if (Number.isInteger(p)) {
      let pr = ar, pi = ai;
      for (let k = 1; k < p; k++) { const t = pr * ar - pi * ai; pi = pr * ai + pi * ar; pr = t; }
      QR = pr; QI = pi; return;
    }
    const r = Math.hypot(ar, ai);
    if (r === 0) { QR = 0; QI = 0; return; }
    const rp = Math.pow(r, p), th = Math.atan2(ai, ar) * p;
    QR = rp * Math.cos(th); QI = rp * Math.sin(th);
  }

  /**
   * Everything a render needs, worked out once: recipe -> plan. Options a recipe leaves out
   * take OPTION_DEFAULTS, which is why old recipes render exactly as before.
   */
  function prepare(recipe) {
    const D = OPTION_DEFAULTS, R = recipe;
    const P = {
      kind: R.kind, power: R.power, iter: R.iter, scale: R.scale, center: R.center,
      cr: R.c[0], ci: R.c[1], rotate: R.rotate || 0,
      bailout: R.bailout === undefined ? D.bailout : R.bailout,
      p: R.p === undefined ? D.p : R.p,
      color: R.color || D.color,
      trap: Object.assign({}, D.trap, R.trap),
      fold: R.fold || 0, swirl: R.swirl || 0,
      stretch: R.stretch || D.stretch,
      warp: Object.assign({}, D.warp, R.warp),
      light: Object.assign({}, D.light, R.light),
      adjust: Object.assign({}, D.adjust, R.adjust),
    };
    P.bail2 = P.bailout * P.bailout;
    P.stops = compilePalette(R.palette);
    P.cycles = R.palette.cycles; P.offset = R.palette.offset;
    P.inside = parseColor(R.inside) || [0, 0, 0];
    P.rc = Math.cos(P.rotate * Math.PI / 180); P.rs = Math.sin(P.rotate * Math.PI / 180);
    P.light.on = !!P.light.on && P.kind !== 'newton';
    P.needDz = P.color === 'distance' || P.light.on;
    P.la = P.light.angle * Math.PI / 180;
    const a = P.adjust;
    P.adjustOn = a.invert || a.gamma !== 1 || a.brightness !== 0 || a.contrast !== 1 || a.saturation !== 1;
    return P;
  }

  /**
   * Run one point. Fills `st`: escaped, n, mu, zr, zi, dzr, dzi, trap (smallest trap distance).
   * For newton: escaped = converged, n, root.
   */
  function iterate(P, px, py, st) {
    const kind = P.kind, iter = P.iter, power = P.power, bail2 = P.bail2;
    st.escaped = false; st.n = 0; st.mu = 0; st.trap = Infinity; st.dzr = 0; st.dzi = 0; st.root = 0;
    if (kind === 'newton') {
      const pw = power;
      let zr = px, zi = py;
      for (let n = 1; n <= iter; n++) {
        cpow(zr, zi, pw - 1);                                    // z^(p-1)
        const q1r = QR, q1i = QI;
        const pr = q1r * zr - q1i * zi - 1, pi = q1r * zi + q1i * zr;   // z^p - 1
        const dr = pw * q1r, di = pw * q1i;                       // p z^(p-1)
        const den = dr * dr + di * di;
        if (den === 0) break;
        const sr = (pr * dr + pi * di) / den, si = (pi * dr - pr * di) / den;
        zr -= sr; zi -= si;
        if (sr * sr + si * si < 1e-12) {                          // |delta z| < 1e-6
          st.escaped = true; st.n = n;
          let k = Math.round(Math.atan2(zi, zr) / (TAU / pw)) % pw;
          if (k < 0) k += pw;
          st.root = k; return;
        }
      }
      return;
    }
    let zr, zi, cr = P.cr, ci = P.ci;
    if (kind === 'julia' || kind === 'phoenix') { zr = px; zi = py; } else { zr = 0; zi = 0; cr = px; ci = py; }
    const ship = kind === 'burningship', tri = kind === 'tricorn', ph = kind === 'phoenix';
    const needDz = P.needDz, trapOn = P.color === 'trap', tp = P.trap;
    const tshape = trapOn ? TRAP_SHAPES.indexOf(tp.shape) : 0;
    let dzr = 0, dzi = 0, pzr = 0, pzi = 0, trap = Infinity;
    for (let n = 1; n <= iter; n++) {
      let ar = zr, ai = zi;
      if (ship) { ar = Math.abs(ar); ai = Math.abs(ai); } else if (tri) ai = -ai;
      if (needDz) {                                              // dz = p z^(p-1) dz + 1
        const pw = ph ? 2 : power;
        cpow(ar, ai, pw - 1);
        const tr = pw * (QR * dzr - QI * dzi) + 1, ti = pw * (QR * dzi + QI * dzr);
        dzr = tr; dzi = ti;
      }
      let nr, ni;
      if (ph) { nr = ar * ar - ai * ai + cr + P.p * pzr; ni = 2 * ar * ai + P.p * pzi; pzr = zr; pzi = zi; }
      else { cpow(ar, ai, power); nr = QR + cr; ni = QI + ci; }
      zr = nr; zi = ni;
      if (trapOn) {
        let d;
        if (tshape === 0) d = Math.hypot(zr - tp.at[0], zi - tp.at[1]);
        else if (tshape === 1) d = Math.min(Math.abs(zr - tp.at[0]), Math.abs(zi - tp.at[1]));
        else d = Math.abs(Math.hypot(zr - tp.at[0], zi - tp.at[1]) - tp.r);
        if (d < trap) trap = d;
      }
      const m = zr * zr + zi * zi;
      if (m > bail2) {
        st.escaped = true; st.n = n; st.zr = zr; st.zi = zi; st.dzr = dzr; st.dzi = dzi; st.trap = trap;
        st.mu = n + 1 - Math.log2(Math.log(Math.sqrt(m)));
        return;
      }
    }
    st.trap = trap; st.zr = zr; st.zi = zi;
  }

  /**
   * Smooth escape value mu for one point, or Infinity when the point stays inside (mu itself
   * can be negative). The v1 entry point; (cr, ci) only matters for julia.
   */
  function escape(kind, power, iter, px, py, cr, ci) {
    const P = prepare({ kind, power, iter, scale: 1, center: [0, 0], c: [cr || 0, ci || 0],
      palette: DEFAULT_PALETTE, inside: '#000000' });
    const st = {};
    iterate(P, px, py, st);
    return st.escaped ? st.mu : Infinity;
  }

  /** Where pixel (px, py) lands on the plane, through every shape step. Result in PX, PY. */
  let PX = 0, PY = 0;
  function shapePoint(P, W, H, px, py) {
    let x = (px + 0.5 - W / 2) / H * P.scale;
    let y = (H / 2 - py - 0.5) / H * P.scale;
    x *= P.stretch[0]; y *= P.stretch[1];
    let t = x * P.rc - y * P.rs; y = x * P.rs + y * P.rc; x = t;
    if (P.fold > 0) {
      const slice = TAU / P.fold, r = Math.hypot(x, y);
      let a = Math.atan2(y, x) % slice;
      if (a < 0) a += slice;
      if (a > slice / 2) a = slice - a;
      x = r * Math.cos(a); y = r * Math.sin(a);
    }
    if (P.swirl !== 0) {
      const a = P.swirl * Math.hypot(x, y) / P.scale, cs = Math.cos(a), sn = Math.sin(a);
      t = x * cs - y * sn; y = x * sn + y * cs; x = t;
    }
    if (P.warp.amount !== 0) {
      x += P.warp.amount * P.scale * Math.sin(P.warp.freq * y / P.scale);
      y += P.warp.amount * P.scale * Math.sin(P.warp.freq * x / P.scale);
    }
    PX = x + P.center[0]; PY = y + P.center[1];
  }

  /** invert, contrast, brightness, saturation, gamma; rgb in 0..255 in and out. */
  function adjustRgb(a, c) {
    let r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    if (a.invert) { r = 1 - r; g = 1 - g; b = 1 - b; }
    r = clamp01((r - 0.5) * a.contrast + 0.5); g = clamp01((g - 0.5) * a.contrast + 0.5); b = clamp01((b - 0.5) * a.contrast + 0.5);
    r = clamp01(r + a.brightness); g = clamp01(g + a.brightness); b = clamp01(b + a.brightness);
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = clamp01(y + (r - y) * a.saturation); g = clamp01(y + (g - y) * a.saturation); b = clamp01(y + (b - y) * a.saturation);
    const ig = 1 / a.gamma;
    c[0] = Math.round(Math.pow(r, ig) * 255); c[1] = Math.round(Math.pow(g, ig) * 255); c[2] = Math.round(Math.pow(b, ig) * 255);
    return c;
  }

  /** Render rows [y0, y1) of the W x H image into `out` (RGBA, length W*(y1-y0)*4). */
  function renderRows(recipe, W, H, y0, y1, out) {
    const P = prepare(recipe);
    const st = {}, rgb = [0, 0, 0], mode = P.color;
    let o = 0;
    for (let py = y0; py < y1; py++) {
      for (let px = 0; px < W; px++) {
        shapePoint(P, W, H, px, py);
        iterate(P, PX, PY, st);
        let c = rgb;
        if (P.kind === 'newton') {
          if (!st.escaped) { c = P.inside; }
          else {
            paletteAt(P.stops, frac(st.root / P.power), rgb);
            const br = 1 - st.n / P.iter;
            rgb[0] = Math.round(rgb[0] * br); rgb[1] = Math.round(rgb[1] * br); rgb[2] = Math.round(rgb[2] * br);
          }
        } else {
          let t = null;
          if (!st.escaped && mode !== 'trap') c = P.inside;
          else if (!st.escaped) t = frac(st.trap / P.trap.r * P.cycles + P.offset);
          else if (mode === 'smooth') t = frac(st.mu / P.iter * P.cycles * 10 + P.offset);
          else if (mode === 'bands') t = frac(st.n / P.iter * P.cycles * 10 + P.offset);
          else if (mode === 'trap') t = frac(st.trap / P.trap.r * P.cycles + P.offset);
          else {                                                  // distance
            const az = Math.hypot(st.zr, st.zi), adz = Math.hypot(st.dzr, st.dzi);
            const d = az * Math.log(az) / adz;
            let g = -Math.log10(d / P.scale) / 4;
            g = g >= 0 ? (g > 1 ? 1 : g) : 0;                    // also catches NaN
            t = frac(g * P.cycles + P.offset);
          }
          if (t !== null) {
            paletteAt(P.stops, t, rgb);
            if (P.light.on && st.escaped) {
              const dd = st.dzr * st.dzr + st.dzi * st.dzi;
              let ur = (st.zr * st.dzr + st.zi * st.dzi) / dd, ui = (st.zi * st.dzr - st.zr * st.dzi) / dd;
              const ul = Math.hypot(ur, ui);
              let shade = 0;
              if (ul > 0 && dd > 0) { ur /= ul; ui /= ul; shade = (ur * Math.cos(P.la) + ui * Math.sin(P.la) + P.light.height) / (1 + P.light.height); }
              else shade = 1;
              const k = 1 - P.light.strength + P.light.strength * shade;
              rgb[0] = Math.round(rgb[0] * k); rgb[1] = Math.round(rgb[1] * k); rgb[2] = Math.round(rgb[2] * k);
            }
          }
        }
        if (P.adjustOn) { if (c === P.inside) { c = rgb; c[0] = P.inside[0]; c[1] = P.inside[1]; c[2] = P.inside[2]; } adjustRgb(P.adjust, c); }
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

  // ── Progressive rendering (shared by the worker and the no-worker fallback) ─

  /**
   * Run a render job in steps so nothing blocks for long.
   *   job: { id, recipe, W, H, coarse (default true), quick (coarse only), div (coarse divisor, default 8) }
   * post(message, transferList): { id, stage: 'coarse', W, H, data } then { stage: 'band', y0, rows, W, H, data }
   * pieces, then { stage: 'done' }. isCurrent(id) says whether the job is still wanted; later(fn)
   * schedules the next step (setTimeout in a worker, so a newer message can arrive in between).
   */
  function runJob(job, post, isCurrent, later) {
    const { id, recipe, W, H } = job;
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (job.coarse !== false) {
      const div = job.div || 8, cw = Math.max(1, Math.ceil(W / div)), ch = Math.max(1, Math.ceil(H / div));
      const data = render(recipe, cw, ch);
      post({ id, stage: 'coarse', W: cw, H: ch, data }, [data.buffer]);
      if (job.quick) { post({ id, stage: 'done' }); return; }
    }
    let y = 0, rows = Math.max(1, Math.floor(30000 / W));
    function step() {
      if (!isCurrent(id)) return;
      const t0 = now(), r = Math.min(rows, H - y), buf = new Uint8ClampedArray(W * r * 4);
      renderRows(recipe, W, H, y, y + r, buf);
      post({ id, stage: 'band', y0: y, rows: r, W, H, data: buf }, [buf.buffer]);
      y += r;
      if (y >= H) { post({ id, stage: 'done' }); return; }
      rows = Math.min(H, Math.max(1, Math.round(rows * 40 / Math.max(now() - t0, 1))));   // aim for ~40 ms a band
      later(step);
    }
    step();
  }

  // ── Validation ────────────────────────────────────────────────────────────

  const fail = error => ({ ok: false, error });
  const clampTo = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

  /**
   * Check and clean an untrusted recipe object. Returns { ok: true, recipe } with every
   * number clamped (and `clamped` naming what was moved), or { ok: false, error }.
   * An option the input leaves out stays out of the result (its default applies).
   */
  function validateRecipe(input) {
    if (!isObj(input)) return fail('A recipe is a JSON object.');
    if (input.v !== 1) return fail(`Unsupported recipe version ${JSON.stringify(input.v)}; this reads version 1.`);
    if (!KINDS.includes(input.kind)) return fail(`Unknown kind ${JSON.stringify(input.kind)}; use one of ${KINDS.join(', ')}.`);
    const d = defaultRecipe();
    const clamped = [];
    const num = (name, v, range, step) => {
      if (step) v = Math.round(v / step) * step, v = Math.round(v * 1e6) / 1e6;
      const c = clampTo(v, range);
      if (c !== v) clamped.push(name);
      return c;
    };
    const pair = (name, v, range) => {
      if (!Array.isArray(v) || v.length !== 2 || !v.every(isNum)) return null;
      return v.map((x, i) => num(`${name}[${i}]`, x, range));
    };
    const opt = (name, v, def, range, step) => {
      if (v === undefined) return def;
      if (!isNum(v)) return null;
      return num(name, v, range, step);
    };

    const center = input.center === undefined ? null : pair('center', input.center, CLAMPS.center);
    if (!center) return fail('"center" must be two numbers, [re, im].');
    if (!isNum(input.scale)) return fail('"scale" must be a number.');
    const c = input.c === undefined ? d.c.slice() : pair('c', input.c, CLAMPS.c);
    if (!c) return fail('"c" must be two numbers, [re, im].');

    const rotate = opt('rotate', input.rotate, 0, CLAMPS.rotate);
    const iter = opt('iter', input.iter, d.iter, CLAMPS.iter, 1);
    let power = opt('power', input.power, 2, input.kind === 'newton' ? CLAMPS.newtonPower : CLAMPS.power, input.kind === 'newton' ? 1 : 0.1);
    if (input.kind === 'newton' && input.power === undefined) power = 3;
    if (rotate === null || iter === null || power === null) return fail('"rotate", "iter" and "power" must be numbers.');

    const p = input.palette === undefined ? clone(DEFAULT_PALETTE) : input.palette;
    if (!isObj(p) || !Array.isArray(p.stops)) return fail('"palette.stops" must be a list of [position, "#rrggbb"].');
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
    const recipe = {
      v: 1, kind: input.kind, center, scale: num('scale', input.scale, CLAMPS.scale), rotate, iter, c, power,
      palette: { stops, cycles, offset }, inside,
    };

    // ── options (each optional) ──
    const D = OPTION_DEFAULTS;
    const numbers = [['bailout', 'bailout'], ['p', 'p'], ['fold', 'fold', 1], ['swirl', 'swirl']];
    for (const [key, cl, step] of numbers) {
      if (input[key] === undefined) continue;
      const v = opt(key, input[key], D[key], CLAMPS[cl], step);
      if (v === null) return fail(`"${key}" must be a number.`);
      recipe[key] = v;
    }
    if (input.color !== undefined) {
      if (!COLOR_MODES.includes(input.color)) return fail(`Unknown colour mode ${JSON.stringify(input.color)}; use one of ${COLOR_MODES.join(', ')}.`);
      recipe.color = input.color;
    }
    if (input.stretch !== undefined) {
      const s = pair('stretch', input.stretch, CLAMPS.stretch);
      if (!s) return fail('"stretch" must be two numbers.');
      recipe.stretch = s;
    }
    // A group: every field optional, the whole thing an object.
    const group = (key, fields) => {
      if (input[key] === undefined) return null;
      if (!isObj(input[key])) return fail(`"${key}" must be an object.`);
      const out = {};
      for (const [f, kind, range, step] of fields) {
        const raw = input[key][f];
        if (kind === 'bool') { out[f] = raw === undefined ? D[key][f] : !!raw; continue; }
        if (kind === 'enum') {
          if (raw !== undefined && !range.includes(raw)) return fail(`"${key}.${f}" must be one of ${range.join(', ')}.`);
          out[f] = raw === undefined ? D[key][f] : raw; continue;
        }
        if (kind === 'pair') {
          if (raw === undefined) { out[f] = D[key][f].slice(); continue; }
          const pr = pair(`${key}.${f}`, raw, range);
          if (!pr) return fail(`"${key}.${f}" must be two numbers.`);
          out[f] = pr; continue;
        }
        const v = opt(`${key}.${f}`, raw, D[key][f], range, step);
        if (v === null) return fail(`"${key}.${f}" must be a number.`);
        out[f] = v;
      }
      recipe[key] = out; return null;
    };
    const groups = [
      ['trap', [['shape', 'enum', TRAP_SHAPES], ['at', 'pair', CLAMPS.trapAt], ['r', 'num', CLAMPS.trapR]]],
      ['warp', [['amount', 'num', CLAMPS.warpAmount], ['freq', 'num', CLAMPS.warpFreq]]],
      ['light', [['on', 'bool'], ['angle', 'num', CLAMPS.lightAngle], ['height', 'num', CLAMPS.lightHeight], ['strength', 'num', CLAMPS.lightStrength]]],
      ['adjust', [['gamma', 'num', CLAMPS.gamma], ['brightness', 'num', CLAMPS.brightness], ['contrast', 'num', CLAMPS.contrast],
                  ['saturation', 'num', CLAMPS.saturation], ['invert', 'bool']]],
      ['anim', [['offsetSpeed', 'num', CLAMPS.offsetSpeed], ['cOrbit', 'num', CLAMPS.cOrbit], ['zoomSpeed', 'num', CLAMPS.zoomSpeed]]],
    ];
    for (const [key, fields] of groups) { const e = group(key, fields); if (e) return e; }
    return { ok: true, clamped, recipe };
  }

  /** Text (pasted JSON) -> validateRecipe's answer. */
  function parseRecipe(text) {
    let obj;
    try { obj = JSON.parse(String(text)); } catch (e) { return fail('That is not valid JSON.'); }
    return validateRecipe(obj);
  }

  const OPTION_ORDER = ['bailout', 'p', 'color', 'trap', 'fold', 'swirl', 'stretch', 'warp', 'light', 'adjust', 'anim'];

  /** Canonical JSON: fixed key order, so the same recipe always gives the same text. */
  function stringify(recipe, pretty) {
    const r = recipe;
    const o = {
      v: 1, kind: r.kind, center: r.center, scale: r.scale, rotate: r.rotate, iter: r.iter,
      c: r.c, power: r.power, palette: { stops: r.palette.stops, cycles: r.palette.cycles, offset: r.palette.offset },
      inside: r.inside,
    };
    for (const k of OPTION_ORDER) if (r[k] !== undefined) o[k] = r[k];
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

  /**
   * What a number field's text means, for the page's controls. A field that is empty or only
   * partly typed ("", "-", ".", "1e", "-.") is NOT a number yet: this returns null so the page
   * leaves the picture alone, never NaN. A real number is moved into [min, max].
   */
  function readNumber(text, min, max) {
    const t = String(text === undefined || text === null ? '' : text).trim();
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
    const v = Number(t);
    if (!Number.isFinite(v)) return null;
    return Math.min(max, Math.max(min, v));
  }

  const API = {
    readNumber, KINDS, COLOR_MODES, TRAP_SHAPES, CLAMPS, OPTION_DEFAULTS, DEFAULT_PALETTE, PALETTES, SPOTS,
    defaultRecipe, randomRecipe, parseColor, toHex, compilePalette, paletteAt, paletteColor,
    pixelToComplex, pan, zoomAt, prepare, iterate, escape, adjustRgb, renderRows, render, runJob,
    validateRecipe, parseRecipe, stringify, encodeHash, decodeHash,
  };
  if (typeof module === 'object' && module.exports) module.exports = API;
  global.Fractal = API;

})(typeof globalThis !== 'undefined' ? globalThis : this);
