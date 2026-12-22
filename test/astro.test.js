'use strict';
/**
 * astro.test.js — astro.js against published values, with the tolerance stated at each check.
 *
 * "Published" means: the USNO/almanac time to the minute (so a tolerance of a minute or two), and for the
 * Sirius check a standard textbook formula (Meeus, Astronomical Algorithms: GMST, and the mean precession
 * angles zeta, z, theta) written out below, independent of astronomy-engine.
 */
const { test } = require('node:test');
const assert   = require('node:assert');
const A        = require('../public/scripts/astro.js');
const AE       = A.engine;

const NYC = { lat: 40.7128, lon: -74.006 };
const within = (actual, want, tol, what) => assert.ok(Math.abs(actual - want) <= tol, `${what}: ${actual} vs ${want}, tolerance ${tol}`);
const minutesApart = (d, iso) => Math.abs(d.getTime() - Date.parse(iso)) / 60000;

test('the 2026 equinoxes and solstices match the published times to within 90 seconds', () => {
  // USNO, to the minute (UT). The engine says 14:45:36, 08:25:00, 00:05:39 and 20:50:22.
  const s = A.seasons(2026);
  assert.ok(minutesApart(s.marEquinox,  '2026-03-20T14:46:00Z') <= 1.5, 'March equinox ' + s.marEquinox.toISOString());
  assert.ok(minutesApart(s.junSolstice, '2026-06-21T08:24:00Z') <= 1.5, 'June solstice ' + s.junSolstice.toISOString());
  assert.ok(minutesApart(s.sepEquinox,  '2026-09-23T00:06:00Z') <= 1.5, 'September equinox ' + s.sepEquinox.toISOString());
  assert.ok(minutesApart(s.decSolstice, '2026-12-21T20:50:00Z') <= 1.5, 'December solstice ' + s.decSolstice.toISOString());
});

test('known full and new moons are found to within two minutes', () => {
  const full1 = A.nextMoonPhase(180, new Date('2025-01-01T00:00:00Z'));
  assert.ok(minutesApart(full1, '2025-01-13T22:27:00Z') <= 2, full1.toISOString());   // Wolf Moon 2025
  const full2 = A.nextMoonPhase(180, new Date('2026-12-01T00:00:00Z'));
  assert.ok(minutesApart(full2, '2026-12-24T01:28:00Z') <= 2, full2.toISOString());   // Cold Moon 2026
  const nw = A.nextMoonPhase(0, new Date('2026-12-01T00:00:00Z'));
  assert.ok(minutesApart(nw, '2026-12-09T00:52:00Z') <= 2, nw.toISOString());
  // and the illuminated fraction agrees with the phase at those instants
  assert.ok(A.moonPhase(full2).fraction > 0.995);
  assert.equal(A.moonPhase(full2).name, 'Full Moon');
  assert.ok(A.moonPhase(nw).fraction < 0.005);
  assert.equal(A.moonPhase(new Date(full2.getTime() - 7.4 * 864e5)).name, 'First Quarter');
});

// ── An independent Sirius ────────────────────────────────────────────────────
function independentAltAz(raDeg, decDeg, date, lat, lon) {
  const rad = x => x * Math.PI / 180, deg = x => x * 180 / Math.PI;
  const jd = date.getTime() / 864e5 + 2440587.5, T = (jd - 2451545.0) / 36525;
  // Meeus 12.4, mean sidereal time at Greenwich (no nutation: <= 0.005 degrees)
  const gmst = (280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T) % 360;
  // Meeus 21.2, mean precession J2000 -> date, angles in arcseconds
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) / 3600;
  const z    = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) / 3600;
  const th   = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) / 3600;
  const a = rad(raDeg), d = rad(decDeg);
  const A_ = Math.cos(d) * Math.sin(a + rad(zeta));
  const B_ = Math.cos(rad(th)) * Math.cos(d) * Math.cos(a + rad(zeta)) - Math.sin(rad(th)) * Math.sin(d);
  const C_ = Math.sin(rad(th)) * Math.cos(d) * Math.cos(a + rad(zeta)) + Math.cos(rad(th)) * Math.sin(d);
  const ra = Math.atan2(A_, B_) + rad(z), dec = Math.asin(C_);
  const H = rad(gmst + lon) - ra, p = rad(lat);
  const alt = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(H));
  // Meeus 13.5 measures from south; add 180 for north
  const azS = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(p) - Math.tan(dec) * Math.cos(p));
  return { alt: deg(alt), az: (deg(azS) + 180 + 360) % 360 };
}

test('Sirius altitude and azimuth agree with an independent textbook calculation to 0.03 degrees', () => {
  // Sirius, J2000: RA 06h 45m 08.917s, Dec -16 deg 42' 58.02" (Hipparcos, as published in SIMBAD)
  const ra = (6 + 45 / 60 + 8.917 / 3600) * 15, dec = -(16 + 42 / 60 + 58.02 / 3600);
  const cases = [
    [new Date('2026-12-21T03:00:00Z'), NYC],
    [new Date('2026-06-01T23:30:00Z'), { lat: -33.8688, lon: 151.2093 }],      // Sydney
    [new Date('2030-01-15T12:00:00Z'), { lat: 64.1466, lon: -21.9426 }],       // Reykjavik
  ];
  for (const [when, loc] of cases) {
    const mine = A.project([[ra, dec]], when, loc), ind = independentAltAz(ra, dec, when, loc.lat, loc.lon);
    within(mine.alt[0], ind.alt, 0.03, `alt at ${when.toISOString()}`);
    if (ind.alt > -80) within(Math.abs(((mine.az[0] - ind.az + 540) % 360) - 180), 0, 0.05, `az at ${when.toISOString()}`);
  }
});

test('at transit a star stands at 90 - |latitude - declination| above the horizon', () => {
  const ra = 101.287155, dec = -16.716116;
  const r = A.starRiseSet(ra, dec, new Date('2026-12-21T05:00:00Z'), NYC);
  const d = A.precess(ra, dec, r.transit).dec;
  within(r.transitAlt, 90 - Math.abs(NYC.lat - d), 0.03, 'transit altitude');
  // and the maths agrees at that instant: due south, at that altitude
  const p = A.project([[ra, dec]], r.transit, NYC);
  within(p.alt[0], r.transitAlt, 0.03, 'project() at transit');
  within(Math.abs(p.az[0] - 180), 0, 0.2, 'transit azimuth');
});

test('equatorial to horizontal and back round-trips', () => {
  let worst = 0;
  for (let ra = 0; ra < 360; ra += 37) for (let dec = -85; dec <= 85; dec += 17) for (const lat of [-60, -5, 0, 33, 80]) {
    const h = A.equToHor(ra, dec, lat, 123.4), e = A.horToEqu(h.alt, h.az, lat, 123.4);
    const err = A.separation(ra, dec, e.ra, e.dec);
    worst = Math.max(worst, err);
  }
  assert.ok(worst < 1e-5,   // 0.04 arcsecond; acos() in separation() limits the check itself, not the conversion
     'worst round-trip error ' + worst + ' degrees');
  // a few known cases: the pole star's altitude is the latitude; a star on the meridian
  within(A.equToHor(10, 90, 52, 200).alt, 52, 1e-9, 'celestial pole altitude');
  within(A.equToHor(100, 20, 40, 100).az, 180, 1e-9, 'meridian star is due south');
  within(A.equToHor(100, 20, 40, 100).alt, 70, 1e-9, 'its altitude is 90 - (40 - 20)');
  
});

test('east and west are not swapped: a star past the meridian is in the west and sinking', () => {
  const h = A.equToHor(0, 0, 0, 30);          // hour angle +30 degrees at the equator
  assert.ok(h.az > 180 && h.az < 360, 'az ' + h.az);
  const rising = A.equToHor(0, 0, 0, 330);    // hour angle -30: east
  assert.ok(rising.az > 0 && rising.az < 180, 'az ' + rising.az);
});

test('project() agrees with the engine for the precession and with equToHor', () => {
  const when = new Date('2026-12-21T03:00:00Z');
  const m = A.precession(when), v = { x: 0.3, y: -0.5, z: 0.8124038404635961, t: new AE.AstroTime(when) };
  const rv = AE.RotateVector(AE.Rotation_EQJ_EQD(v.t), new AE.Vector(v.x, v.y, v.z, v.t));
  within(m[0] * v.x + m[1] * v.y + m[2] * v.z, rv.x, 1e-12, 'x'); within(m[3] * v.x + m[4] * v.y + m[5] * v.z, rv.y, 1e-12, 'y');
  const stars = [[0, 89.26], [101.29, -16.72], [279.23, 38.78], [213.9, 19.18]];
  const p = A.project(stars, when, NYC);
  stars.forEach(([ra, dec], i) => {
    const e = A.precess(ra, dec, when), h = A.equToHor(e.ra, e.dec, NYC.lat, A.lst(when, NYC.lon));
    within(p.alt[i], h.alt, 1e-9, 'alt ' + i); within(Math.abs(p.az[i] - h.az), 0, 1e-7, 'az ' + i);
  });
  // precession from J2000 to 2026 moves a star about 0.35 degrees
  const e0 = A.precess(0, 0, when);   // about 50.3 arcsec a year, along the ecliptic, for 27 years
  within(A.separation(0, 0, e0.ra, e0.dec), 0.376, 0.03, 'precession size');
});

test('Sun, Moon and planets: altitude and azimuth agree with the engine, and the lists are complete', () => {
  const when = new Date('2026-12-21T03:00:00Z'), all = A.bodies(when, NYC);
  assert.deepEqual(all.map(b => b.name), A.BODIES);
  const ob = new AE.Observer(NYC.lat, NYC.lon, 0);
  for (const b of all) {
    const eq = AE.Equator(AE.Body[b.name], when, ob, true, true), hz = AE.Horizon(when, ob, eq.ra, eq.dec, null);
    within(b.alt, hz.altitude, 0.01, b.name + ' alt'); within(Math.abs(b.az - hz.azimuth), 0, 0.01, b.name + ' az');
  }
  const sun = all[0], moon = all[1];
  assert.ok(sun.alt < -30, 'the Sun is below the horizon at 10 pm EST');
  assert.ok(sun.mag < -26 && sun.mag > -27);
  assert.ok(moon.fraction > 0.8 && moon.fraction < 0.95);
  assert.equal(A.twilight(sun.alt), 'night');
  assert.equal(A.twilight(-9), 'nautical'); assert.equal(A.twilight(10), 'day'); assert.equal(A.twilight(-3), 'civil');
});

test('sunrise and sunset in New York on 2026-12-21 match the almanac to 3 minutes', () => {
  // Published: sunrise 7:16 am, sunset 4:32 pm EST  (12:16 and 21:32 UTC).
  const r = A.riseSet('Sun', new Date('2026-12-21T05:00:00Z'), NYC);
  assert.ok(minutesApart(r.rise, '2026-12-21T12:16:00Z') <= 3, r.rise.toISOString());
  assert.ok(minutesApart(r.set,  '2026-12-21T21:32:00Z') <= 3, r.set.toISOString());
  assert.ok(r.transit > r.rise && r.transit < r.set);
  within(r.transitAlt, 90 - (40.7128 + 23.44), 0.2, 'solstice noon altitude');
});

test('a body that does not set says so with null, not a wrong time', () => {
  const r = A.riseSet('Sun', new Date('2026-06-21T00:00:00Z'), { lat: 78.2, lon: 15.6 });   // Svalbard, midnight sun
  assert.equal(r.set, null);
});

test('the constellation lookup names the right constellations', () => {
  assert.equal(A.constellationOf(101.287, -16.716).symbol, 'CMa');   // Sirius
  assert.equal(A.constellationOf(37.95, 89.26).symbol, 'UMi');       // Polaris
  assert.equal(A.constellationOf(88.79, 7.41).name, 'Orion');        // Betelgeuse
});

test('the vendored engine is the published build with its licence, and the data credits its sources', () => {
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const dir = path.join(__dirname, '..', 'public', 'vendor', 'astronomy-engine');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'astronomy.browser.min.js'))).digest('hex');
  assert.equal(sha, 'd1b3ab4b86aa409f78c0f0d95162a847496cba7e938eb6f4712cf9c1c45f4a2e');   // astronomy-engine 2.1.19
  assert.match(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8'), /MIT License[\s\S]*Don Cross/);
  const data = require('../public/scripts/sky-data.js');
  assert.match(data.credit, /d3-celestial/);
  assert.ok(data.constellations.length >= 80);
  for (const c of data.constellations) for (const seg of c.lines) for (const [ra, dec] of seg) assert.ok(ra >= 0 && ra < 360 && dec >= -90 && dec <= 90, c.id);
  // the hand-entered bright stars: Sirius is where Sirius is, and Betelgeuse is red, Rigel blue
  const by = n => data.stars.find(s => s[4] === n);
  within(by('Sirius')[0], 101.29, 0.4, 'Sirius RA'); within(by('Sirius')[1], -16.72, 0.4, 'Sirius Dec'); within(by('Sirius')[2], -1.46, 0.01, 'Sirius mag');
  assert.ok(by('Betelgeuse')[3] > 1.5 && by('Rigel')[3] < 0.2);
  assert.ok(data.stars.filter(s => s[4]).length >= 85, 'named stars');
});
