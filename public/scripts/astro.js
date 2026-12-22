'use strict';
/**
 * astro.js — the sky maths the star map and the other space tools share.
 *
 * Pure: no DOM, no I/O. A classic script (see bases.js for why): it assigns the global `Astro` and also
 * `module.exports`, and wraps astronomy-engine (Don Cross, MIT), which the page loads first from
 * /vendor/astronomy-engine/. Under Node the tests let this file require it.
 *
 * Conventions, all of them stated because the star map is wrong in the confident direction if one slips:
 *  - Angles in the public API are DEGREES, right ascension in degrees (0..360), not hours.
 *  - Azimuth is measured from NORTH, through EAST: N 0, E 90, S 180, W 270. Altitude is above the true
 *    horizon, with NO refraction, unless a function says otherwise.
 *  - Longitude is positive EAST. Dates are JavaScript Date objects (UTC inside).
 *  - Star positions in the catalogue are J2000; they are precessed to the date (true equator and equinox,
 *    the same frame as sidereal time) before they are turned into altitude and azimuth. Proper motion,
 *    nutation of the star's own parallax and refraction are not modelled for stars: well under a
 *    thousandth of the width of a phone screen.
 *  - Rise and set use the engine's standard rule: the upper limb for the Sun and Moon, refraction included
 *    (an altitude of about -0.83 degrees for the Sun); stars and planets use -0.5667 degrees.
 */
(function (global) {

  const AE = (typeof Astronomy !== 'undefined') ? Astronomy
    : (typeof require === 'function' ? require('../vendor/astronomy-engine/astronomy.browser.min.js') : null);
  if (!AE) throw new Error('astro.js needs astronomy-engine loaded first');

  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const norm360 = x => ((x % 360) + 360) % 360;
  const BODIES = ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  const asDate = d => (d instanceof Date ? d : new Date(d));
  const observer = o => new AE.Observer(o.lat, o.lon, o.height || 0);

  /** Local apparent sidereal time in degrees (0..360) at a longitude (degrees east). */
  function lst(date, lonDeg) { return norm360(AE.SiderealTime(asDate(date)) * 15 + lonDeg); }

  /**
   * Equatorial (of date) to horizontal. ra, dec, lat in degrees, lstDeg local sidereal time in degrees.
   * Returns { alt, az } in degrees, az from north through east.
   */
  function equToHor(ra, dec, lat, lstDeg) {
    const H = (lstDeg - ra) * D2R, d = dec * D2R, p = lat * D2R;
    const sinAlt = Math.sin(d) * Math.sin(p) + Math.cos(d) * Math.cos(p) * Math.cos(H);
    const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
    const az = Math.atan2(-Math.cos(d) * Math.sin(H), Math.sin(d) * Math.cos(p) - Math.cos(d) * Math.sin(p) * Math.cos(H));
    return { alt: alt * R2D, az: norm360(az * R2D) };
  }

  /** The inverse of equToHor: { ra, dec } in degrees (of date) from alt, az, lat and local sidereal time. */
  function horToEqu(alt, az, lat, lstDeg) {
    const a = alt * D2R, A = az * D2R, p = lat * D2R;
    const sinDec = Math.sin(a) * Math.sin(p) + Math.cos(a) * Math.cos(p) * Math.cos(A);
    const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
    const H = Math.atan2(-Math.cos(a) * Math.sin(A), Math.sin(a) * Math.cos(p) - Math.cos(a) * Math.sin(p) * Math.cos(A));
    return { ra: norm360(lstDeg - H * R2D), dec: dec * R2D };
  }

  /**
   * 3x3 rotation, J2000 equator to the true equator of the date, flat and row-major, so that
   * v' = M v. (The engine stores its matrices transposed relative to this; RotateVector agrees with it.)
   */
  function precession(date) {
    const m = AE.Rotation_EQJ_EQD(new AE.AstroTime(asDate(date))).rot;
    return [m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]];
  }

  /**
   * Many stars at once. `stars` rows are [raDeg, decDeg, ...] (J2000). Returns { alt, az } as Float64Arrays,
   * degrees, azimuth from north through east. Plain maths per star; the engine is called once for the date.
   */
  function project(stars, date, loc) {
    const t = asDate(date), n = stars.length, alt = new Float64Array(n), az = new Float64Array(n);
    const M = precession(t), L = lst(t, loc.lon) * D2R, p = loc.lat * D2R;
    const sp = Math.sin(p), cp = Math.cos(p), sL = Math.sin(L), cL = Math.cos(L);
    for (let i = 0; i < n; i++) {
      const a = stars[i][0] * D2R, d = stars[i][1] * D2R, cd = Math.cos(d);
      const x = cd * Math.cos(a), y = cd * Math.sin(a), z = Math.sin(d);
      const X = M[0] * x + M[1] * y + M[2] * z, Y = M[3] * x + M[4] * y + M[5] * z, Z = M[6] * x + M[7] * y + M[8] * z;
      // hour angle H = L - ra': cos H = (X cL + Y sL)/c, sin H = (X sL - Y cL)/c  with c = cos dec'
      const cH = X * cL + Y * sL, sH = X * sL - Y * cL;
      const sinAlt = Z * sp + cH * cp;
      alt[i] = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * R2D;
      az[i] = norm360(Math.atan2(-sH, Z * cp - cH * sp) * R2D);
    }
    return { alt, az };
  }

  /** J2000 RA/Dec (degrees) to { ra, dec } of the date, one point. */
  function precess(ra, dec, date) {
    const M = precession(date), a = ra * D2R, d = dec * D2R, cd = Math.cos(d);
    const x = cd * Math.cos(a), y = cd * Math.sin(a), z = Math.sin(d);
    const X = M[0] * x + M[1] * y + M[2] * z, Y = M[3] * x + M[4] * y + M[5] * z, Z = M[6] * x + M[7] * y + M[8] * z;
    return { ra: norm360(Math.atan2(Y, X) * R2D), dec: Math.asin(Math.max(-1, Math.min(1, Z))) * R2D };
  }

  /** One Sun, Moon or planet: of-date RA/Dec, altitude/azimuth (no refraction), distance, magnitude. */
  function body(name, date, loc) {
    const t = asDate(date), ob = observer(loc), b = AE.Body[name];
    if (!b) throw new Error('Unknown body ' + name);
    const eq = AE.Equator(b, t, ob, true, true);
    const hz = equToHor(eq.ra * 15, eq.dec, loc.lat, lst(t, loc.lon));
    const out = { name, ra: eq.ra * 15, dec: eq.dec, alt: hz.alt, az: hz.az, distAu: eq.dist };
    const ill = AE.Illumination(b, t);
    out.mag = ill.mag; out.fraction = ill.phase_fraction; out.phaseAngle = ill.phase_angle;
    return out;
  }

  /** Every body above, in one call. */
  function bodies(date, loc) { return BODIES.map(n => body(n, date, loc)); }

  // Rise, then the transit after it, then the set after that: one coherent sequence, so a Moon that rose
  // yesterday afternoon is not shown with a set from before its rise. With no rise in the window (a body that
  // stays up, or never comes up) the transit and set are searched from the start instead.
  function sequence(b, ob, t) {
    const r = AE.SearchRiseSet(b, ob, +1, t, 1);
    const from = r ? r.date : t;
    const s = AE.SearchRiseSet(b, ob, -1, from, 1), h = AE.SearchHourAngle(b, ob, 0, from, +1);
    return { rise: r ? r.date : null, transit: h.time.date, set: s ? s.date : null, transitAlt: h.hor.altitude };
  }

  /**
   * Rise, transit and set of a Sun/Moon/planet, as Dates or null, plus `transitAlt` in degrees. The rise is the
   * first one after `date` (pass local midnight for "today"); the transit and the set follow it.
   */
  function riseSet(name, date, loc) {
    if (!AE.Body[name]) throw new Error('Unknown body ' + name);
    return sequence(AE.Body[name], observer(loc), asDate(date));
  }

  /** The same for a fixed star given by J2000 RA (degrees) and Dec; uses one of the engine's star slots. */
  function starRiseSet(ra, dec, date, loc) {
    AE.DefineStar(AE.Body.Star8, ra / 15, dec, 1000);
    return sequence(AE.Body.Star8, observer(loc), asDate(date));
  }

  /** Sun altitude in degrees (no refraction): drives the twilight shading. */
  function sunAltitude(date, loc) { return body('Sun', date, loc).alt; }

  /** Twilight words from the Sun's altitude: day, civil, nautical, astronomical, night. */
  function twilight(sunAlt) {
    return sunAlt > -0.833 ? 'day' : sunAlt > -6 ? 'civil' : sunAlt > -12 ? 'nautical' : sunAlt > -18 ? 'astronomical' : 'night';
  }

  const PHASES = [[0, 'New Moon'], [45, 'Waxing Crescent'], [90, 'First Quarter'], [135, 'Waxing Gibbous'],
    [180, 'Full Moon'], [225, 'Waning Gibbous'], [270, 'Last Quarter'], [315, 'Waning Crescent'], [360, 'New Moon']];

  /** Moon phase: angle (Sun-Moon ecliptic longitude difference, 0 new, 180 full), illuminated fraction 0..1, name. */
  function moonPhase(date) {
    const t = asDate(date), angle = AE.MoonPhase(t);
    let name = 'New Moon';
    for (const [a, n] of PHASES) if (angle >= a - 22.5 && angle < a + 22.5) { name = n; break; }
    return { angle, fraction: AE.Illumination(AE.Body.Moon, t).phase_fraction, name };
  }

  /** The next time the Moon is at a phase angle (0 new, 90 first quarter, 180 full, 270 last quarter). */
  function nextMoonPhase(angle, date) { const r = AE.SearchMoonPhase(angle, asDate(date), 40); return r ? r.date : null; }

  /** The March equinox, June solstice, September equinox and December solstice of a year, as Dates. */
  function seasons(year) {
    const s = AE.Seasons(year);
    return { marEquinox: s.mar_equinox.date, junSolstice: s.jun_solstice.date, sepEquinox: s.sep_equinox.date, decSolstice: s.dec_solstice.date };
  }

  /** The IAU constellation containing a J2000 RA (degrees) / Dec point: { symbol, name }. */
  function constellationOf(ra, dec) { const c = AE.Constellation(ra / 15, dec); return { symbol: c.symbol, name: c.name }; }

  /** Great-circle separation in degrees between two alt/az (or ra/dec) points. */
  function separation(a1, b1, a2, b2) {
    const x = Math.sin(b1 * D2R) * Math.sin(b2 * D2R) + Math.cos(b1 * D2R) * Math.cos(b2 * D2R) * Math.cos((a1 - a2) * D2R);
    return Math.acos(Math.max(-1, Math.min(1, x))) * R2D;
  }

  const API = { BODIES, lst, equToHor, horToEqu, precession, precess, project, body, bodies, riseSet, starRiseSet,
                sunAltitude, twilight, moonPhase, nextMoonPhase, seasons, separation, constellationOf, engine: AE };

  if (typeof module === 'object' && module.exports) module.exports = API;
  global.Astro = API;

})(typeof globalThis !== 'undefined' ? globalThis : this);
