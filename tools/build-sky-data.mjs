/**
 * build-sky-data.mjs — writes public/scripts/sky-data.js, the constellations and stars for sky.html.
 *
 *   node tools/build-sky-data.mjs --d3 <d3-celestial/data dir>              # what is committed
 *   node tools/build-sky-data.mjs --d3 <dir> --bsc5 <heasarc_bsc5p.tdat>    # NOT committed, see below
 *
 * Inputs (fetched by hand, never committed):
 *  - d3-celestial data/constellations.json and data/constellations.lines.json
 *    (Olaf Frohn, BSD-3-Clause, github.com/ofrohn/d3-celestial). Reduced to RA/Dec in degrees at 2 decimals.
 *  - optionally the Yale Bright Star Catalogue (5th revised ed., Hoffleit & Warren) as the HEASARC table
 *    https://heasarc.gsfc.nasa.gov/FTP/heasarc/dbase/tdat_files/heasarc_bsc5p.tdat.gz
 *
 * WHY BSC5 IS NOT IN THE REPO: HEASARC's page (heasarc.gsfc.nasa.gov/W3Browse/star-catalog/bsc5p.html,
 * "A Note on Licensing", read 2026-12-21) says it does not own the copyright, cannot clarify terms beyond
 * scientific research, and that Yale University Observatory and/or the authors may still hold the copyright.
 * That is "licence cannot be verified", so the repo rule is: do not bundle. The other free star lists were
 * ruled out too: Hipparcos/Tycho (ESA) are CC BY-NC 3.0 IGO, d3-celestial's own stars files derive from
 * them, and HYG is CC BY-SA. Until someone with the authority settles BSC5, the committed file holds:
 *   - the constellation figures (BSD-3, vertices are the pattern stars' positions), and
 *   - about 90 of the brightest stars, entered by hand below (positions and magnitudes are published
 *     facts; each position is snapped to the matching d3-celestial vertex where there is one), and
 *   - every other vertex of a constellation figure, drawn at a nominal magnitude and flagged `est`.
 * With --bsc5 the script instead writes every BSC5 star to magnitude 6.0 (about 5,000 stars, ~55 KB
 * gzipped here). The page uses whichever it finds, with no code change.
 *
 * Star row: [raDeg, decDeg, mag, bv, name, est]  (name '' when none; est 1 = magnitude is a placeholder)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const d3 = arg('--d3'), bsc = arg('--bsc5');
if (!d3) { console.error('usage: node tools/build-sky-data.mjs --d3 <d3-celestial/data> [--bsc5 <tdat>]'); process.exit(2); }
const out = arg('--out') || join(ROOT, 'public/scripts/sky-data.js');
const r2 = x => Math.round(x * 100) / 100;

// name, RA hours, Dec degrees, V magnitude, B-V   (published values, J2000)
const BRIGHT = `
Sirius|6.752|-16.716|-1.46|0.00;Canopus|6.399|-52.696|-0.74|0.15;Arcturus|14.261|19.182|-0.05|1.23;Rigil Kentaurus|14.660|-60.835|-0.01|0.71
Vega|18.616|38.784|0.03|0.00;Capella|5.278|45.998|0.08|0.80;Rigel|5.242|-8.202|0.13|-0.03;Procyon|7.655|5.225|0.34|0.42
Achernar|1.629|-57.237|0.46|-0.16;Betelgeuse|5.919|7.407|0.42|1.85;Hadar|14.064|-60.373|0.61|-0.23;Altair|19.846|8.868|0.76|0.22
Acrux|12.443|-63.099|0.76|-0.24;Aldebaran|4.599|16.509|0.85|1.54;Antares|16.490|-26.432|0.96|1.83;Spica|13.420|-11.161|0.97|-0.23
Pollux|7.755|28.026|1.14|1.00;Fomalhaut|22.961|-29.622|1.16|0.09;Deneb|20.690|45.280|1.25|0.09;Mimosa|12.795|-59.689|1.25|-0.23
Regulus|10.139|11.967|1.40|-0.11;Adhara|6.977|-28.972|1.50|-0.21;Castor|7.577|31.888|1.58|0.03;Shaula|17.560|-37.104|1.62|-0.22
Gacrux|12.519|-57.113|1.64|1.60;Bellatrix|5.419|6.350|1.64|-0.22;Elnath|5.438|28.608|1.65|-0.13;Miaplacidus|9.220|-69.717|1.68|0.00
Alnilam|5.604|-1.202|1.69|-0.18;Alnair|22.137|-46.961|1.74|-0.13;Alnitak|5.679|-1.943|1.74|-0.21;Alioth|12.900|55.960|1.77|-0.02
Dubhe|11.062|61.751|1.79|1.07;Mirfak|3.405|49.861|1.80|0.48;Wezen|7.140|-26.393|1.83|0.67;Kaus Australis|18.403|-34.385|1.85|-0.03
Sargas|17.622|-42.998|1.87|0.40;Avior|8.375|-59.510|1.86|1.28;Alkaid|13.792|49.313|1.86|-0.10;Menkalinan|5.992|44.947|1.90|0.03
Atria|16.811|-69.028|1.92|1.44;Alhena|6.629|16.399|1.93|0.00;Peacock|20.427|-56.735|1.94|-0.20;Mirzam|6.378|-17.956|1.98|-0.24
Alphard|9.460|-8.659|1.98|1.44;Polaris|2.530|89.264|1.98|0.60;Hamal|2.120|23.462|2.00|1.15;Algieba|10.333|19.842|2.28|1.15
Diphda|0.726|-17.987|2.04|1.02;Mizar|13.399|54.925|2.23|0.02;Nunki|18.921|-26.297|2.05|-0.20;Menkent|14.111|-36.370|2.06|1.01
Mirach|1.162|35.621|2.05|1.58;Alpheratz|0.139|29.091|2.06|-0.11;Rasalhague|17.582|12.560|2.07|0.16;Kochab|14.845|74.156|2.08|1.47
Saiph|5.796|-9.670|2.06|-0.17;Denebola|11.818|14.572|2.14|0.09;Algol|3.136|40.956|2.12|-0.05;Almach|2.065|42.330|2.26|1.37
Schedar|0.675|56.537|2.24|1.17;Eltanin|17.943|51.489|2.23|1.52;Alphecca|15.578|26.715|2.22|-0.02;Gamma Cassiopeiae|0.945|60.717|2.47|-0.15
Caph|0.153|59.150|2.27|0.34;Ruchbah|1.430|60.235|2.68|0.13;Mintaka|5.533|-0.299|2.23|-0.18;Sadr|20.370|40.257|2.23|0.67
Merak|11.031|56.382|2.37|-0.02;Phecda|11.897|53.695|2.44|0.00;Megrez|12.257|57.033|3.31|0.08;Enif|21.736|9.875|2.39|1.52
Markab|23.079|15.205|2.49|-0.04;Scheat|23.063|28.083|2.42|1.67;Algenib|0.220|15.184|2.83|-0.19;Albireo|19.512|27.960|3.18|1.13
Sheratan|1.911|20.808|2.64|0.13;Alcyone|3.790|24.105|2.87|-0.09;Gienah|12.263|-17.542|2.59|-0.11;Delta Velorum|8.745|-54.709|1.96|0.04
Eta Ursae Majoris|13.792|49.313|1.86|-0.10;Zubeneschamali|15.283|-9.383|2.61|-0.11;Dschubba|16.006|-22.622|2.32|-0.12;Sabik|17.173|-15.725|2.43|0.06
Acamar|2.971|-40.305|2.88|0.14;Mira|2.322|-2.977|3.04|1.42;Tarazed|19.771|10.613|2.72|1.52;Sadalsuud|21.526|-5.571|2.91|0.83
Izar|14.750|27.074|2.70|0.97;Alderamin|21.310|62.585|2.45|0.22;Alpha Crucis B|12.443|-63.099|1.64|-0.26;Murzim|6.378|-17.956|1.98|-0.24
Naos|8.060|-40.003|2.25|-0.27;Aspidiske|9.285|-59.275|2.21|0.19;Suhail|9.133|-43.433|2.21|1.66;Hassaleh|5.995|37.213|2.69|1.53
Alnath|5.438|28.608|1.65|-0.13;Kornephoros|16.504|21.490|2.77|0.94;Zeta Persei|3.902|31.884|2.85|0.12;Epsilon Persei|3.964|40.010|2.89|-0.18
`.replace(/\n/g, ';').split(';').filter(Boolean).map(s => s.split('|'));
const DUP = new Set(['Eta Ursae Majoris', 'Alpha Crucis B', 'Murzim', 'Alnath']);   // same star under a second name

const con = JSON.parse(readFileSync(join(d3, 'constellations.json'), 'utf8')).features;
const lin = JSON.parse(readFileSync(join(d3, 'constellations.lines.json'), 'utf8')).features;
const ra = lon => (lon < 0 ? lon + 360 : lon);
const byId = new Map();
for (const f of con) {
  const p = f.properties, [lo, la] = f.geometry.coordinates;
  if (byId.has(f.id)) continue;
  byId.set(f.id, { id: f.id, name: p.en || p.name, ra: r2(ra(lo)), dec: r2(la), rank: +p.rank || 3, lines: [] });
}
const verts = new Map();
for (const f of lin) {
  const c = byId.get(f.id);
  for (const seg of f.geometry.coordinates) {
    c.lines.push(seg.map(([lo, la]) => [r2(ra(lo)), r2(la)]));
    for (const [lo, la] of seg) verts.set(`${r2(ra(lo))},${r2(la)}`, [r2(ra(lo)), r2(la)]);
  }
}
const constellations = [...byId.values()].filter(c => c.lines.length);

const sep = (a, b) => {                           // degrees between two RA/Dec points
  const d = Math.PI / 180, x = Math.sin(a[1] * d) * Math.sin(b[1] * d) + Math.cos(a[1] * d) * Math.cos(b[1] * d) * Math.cos((a[0] - b[0]) * d);
  return Math.acos(Math.min(1, Math.max(-1, x))) / d;
};

let stars = [], source, snapped = 0, loose = 0;
if (bsc) {
  const t = readFileSync(bsc, 'utf8').split('<DATA>\n')[1].split('\n').filter(l => l && !l.startsWith('<'));
  const head = readFileSync(bsc, 'utf8').match(/^line\[1\] = (.*)$/m)[1].split(/\s+/);
  const ix = n => head.indexOf(n);
  for (const l of t) {
    const c = l.split('|'), mag = parseFloat(c[ix('vmag')]);
    if (!(mag <= 6.0)) continue;
    const bv = parseFloat(c[ix('bv_color')]);
    stars.push([r2(+c[ix('ra')]), r2(+c[ix('dec')]), mag, Number.isFinite(bv) ? bv : 0.6, '', 0]);
  }
  for (const b of BRIGHT) if (!DUP.has(b[0])) {                      // put names on the matching rows
    const p = [+b[1] * 15, +b[2]], best = stars.map(s => [sep(p, s), s]).sort((x, y) => x[0] - y[0])[0];
    if (best && best[0] < 0.3) best[1][4] = b[0]; else loose++;
  }
  source = 'Yale Bright Star Catalogue 5th rev. ed. (Hoffleit & Warren), via NASA HEASARC; to magnitude 6.0';
} else {
  const used = new Set();
  for (const b of BRIGHT) {
    if (DUP.has(b[0])) continue;
    const p = [r2(+b[1] * 15), r2(+b[2])];
    let best = null, bd = 0.35;
    for (const [k, v] of verts) { const d = sep(p, v); if (d < bd) { bd = d; best = k; } }
    if (best) { used.add(best); snapped++; stars.push([...verts.get(best), +b[3], +b[4], b[0], 0]); }
    else { loose++; stars.push([...p, +b[3], +b[4], b[0], 0]); }
  }
  for (const [k, v] of verts) if (!used.has(k)) stars.push([...v, 3.8, 0.6, '', 1]);
  source = 'about 90 of the brightest stars entered by hand; the rest are the corners of the constellation figures at a placeholder magnitude';
}
stars.sort((a, b) => a[2] - b[2]);

const body = JSON.stringify({
  note: 'Generated by tools/build-sky-data.mjs. Do not edit.',
  credit: 'Constellation figures and names: d3-celestial by Olaf Frohn, BSD-3-Clause. Stars: ' + source + '.',
  full: !!bsc, constellations, stars,
});
writeFileSync(out, `/* sky-data.js — generated by tools/build-sky-data.mjs; see its header for sources and licences. */\n'use strict';\n(function (root) {\n  var SkyData = ${body};\n  if (typeof module !== 'undefined' && module.exports) module.exports = SkyData;\n  else root.SkyData = SkyData;\n})(typeof self !== 'undefined' ? self : this);\n`);
console.log(`${constellations.length} constellations, ${stars.length} stars (${snapped} snapped to figure vertices, ${loose} not on a figure) -> ${out}`);
