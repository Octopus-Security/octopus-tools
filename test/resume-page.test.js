'use strict';
// The resume page is a shell. The resume itself must never be in this public repo.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public/resume/index.html'), 'utf8');

test('the resume page calls the owner API and holds no resume', () => {
  // Cortex answers at chat.; the cortex. name does not exist in DNS.
  assert.match(html, /const API = 'https:\/\/chat\.octopustechnology\.net'/);
  assert.match(html, /credentials: 'include'/);
  // By shape, never by the owner's real details: this repo is public.
  assert.doesNotMatch(html, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, 'an email address');
  assert.doesNotMatch(html, /\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}/, 'a phone number');
  assert.doesNotMatch(html, /\b\d{1,5} [A-Z][a-z]+ (St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Ln|Lane|Ct|Court|Way|Ter|Terrace)\b/, 'a street address');
  assert.match(html, /textContent/);
  assert.doesNotMatch(html, /innerHTML/);
});
