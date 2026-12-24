'use strict';
// The downloads page is a shell: no files, no people, nothing trusted from the answer but text.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'downloads/index.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];

// The few parts of a page the script uses.
class Node {
  constructor(tag) { this.tag = tag; this.kids = []; this.textContent = ''; this.className = ''; this.attrs = {}; this.on = {};
    this.classList = { toggle: (c, yes) => { this.hidden = yes; } }; }
  append(...k) { this.kids.push(...k); }
  replaceChildren(...k) { this.kids = k; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { this.on[t] = f; }
  all(tag) { return this.kids.flatMap(k => [...(k.tag === tag ? [k] : []), ...k.all(tag)]); }
  text() { return [this.textContent, ...this.kids.map(k => k.text())].join(' '); }
}
async function open(status, body) {
  const ids = {};
  const document = { getElementById: id => (ids[id] ||= new Node('x')), createElement: t => new Node(t) };
  const asked = [];
  const fetch = async (url, opt) => { asked.push([url, opt.credentials]); if (!status) throw new Error('offline'); return { status, json: async () => body }; };
  vm.runInNewContext(script, { document, fetch, location: { origin: 'https://tools.octopustechnology.net', pathname: '/downloads/' }, encodeURIComponent, Date });
  await new Promise(r => setImmediate(r));
  return { ids, asked };
}

test('shows each shared app, its files, a link to the hub and install steps', async () => {
  const file = { id: 'a'.repeat(32), name: 'octopus-keyboard.apk', size: 4900000, sha256: 'f'.repeat(64), note: 'Version 1', added: 1 };
  const { ids, asked } = await open(200, { user: 'ann', apps: [{ id: 'keyboard', icon: 'K', name: 'Octopus Keyboard', about: 'x', files: [file] }, { id: 'router', icon: 'R', name: 'Octopus Router', about: 'y', files: [] }] });
  assert.deepStrictEqual(asked, [['https://chat.octopustechnology.net/api/downloads', 'include']]);
  assert.strictEqual(ids.apps.kids.length, 2);
  assert.deepStrictEqual(ids.apps.all('a').map(a => a.href), [`https://chat.octopustechnology.net/api/downloads/keyboard/${file.id}`]);
  assert.match(ids.apps.text(), /4\.7 MB[\s\S]*Version 1[\s\S]*f{64}[\s\S]*Import a model file[\s\S]*Nothing here yet/);
  assert.match(ids.lead.textContent, /Signed in as ann/);
  assert.ok(ids.signin.hidden && ids.retry.hidden);
});

test('says plainly: not signed in, on no list, could not check, offline', async () => {
  const out = await open(401, {});
  assert.strictEqual(out.ids.signin.hidden, false);
  assert.match(out.ids['signin-link'].href, /login\?redirect=https%3A%2F%2Ftools\.octopustechnology\.net%2Fdownloads%2F$/);
  assert.match((await open(200, { user: 'bob', apps: [] })).ids.lead.textContent, /Ask the owner/);
  const unsure = await open(503, { error: 'Could not check your access just now.' });
  assert.match(unsure.ids.lead.textContent, /Could not check/);
  assert.strictEqual(unsure.ids.retry.hidden, false);
  assert.strictEqual((await open(0)).ids.retry.hidden, false);
});

test('text only, and no app file is ever in this public site', () => {
  assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'), /href="\/downloads\/"/);
  for (const f of fs.readdirSync(PUBLIC, { recursive: true })) assert.doesNotMatch(String(f), /\.(apk|bin|zip|t?gz)$/);
});
