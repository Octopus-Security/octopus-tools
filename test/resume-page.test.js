'use strict';
// The resume page is a shell. The resume itself must never be in this public repo.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public/resume/index.html'), 'utf8');

test('the resume page calls the owner API and holds no resume', () => {
  assert.match(html, /https:\/\/cortex\.octopustechnology\.net/);
  assert.match(html, /credentials: 'include'/);
  assert.doesNotMatch(html, /@gmail\.com|Windshire|DiRamio/i);
  assert.match(html, /textContent/);
  assert.doesNotMatch(html, /innerHTML/);
});
