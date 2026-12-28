'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// A link to another suite app is data-suite-app + data-suite-path (public/scripts/suite-links.js adds the address):
// a known app, a path that starts with "/", and words that say it needs a sign-in, because every page here is open.
const APPS = new Set(['code', 'school', 'science', 'math', 'ee', 'it', 'fab']);

test('suite links are a known app, a path, and say they need a sign-in', () => {
  const dir = path.join(__dirname, '..', 'public');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8');
    const found = [...html.matchAll(/<a data-suite-app="([^"]*)" data-suite-path="([^"]*)">[^<]*<\/a>([^<]*)/g)];
    for (const [, app, p, after] of found) {
      assert.ok(APPS.has(app), `${f}: unknown app ${app}`);
      assert.ok(p.startsWith('/'), `${f}: ${p}`);
      assert.match(after, /needs a sign-in/, `${f}: say the page needs a sign-in`);
    }
    if (found.length) assert.match(html, /scripts\/suite-links\.js/, `${f}: loads suite-links.js`);
  }
});
