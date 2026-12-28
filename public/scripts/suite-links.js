/* suite-links.js: a link to another suite app, written as
 *   <a data-suite-app="code" data-suite-path="/#/networking/learn/subnetting">words</a>
 * gets its address from this page's own host: tools.example.net -> code.example.net. No settings to keep,
 * and no second list of addresses. Every target is a row of octopus-vault/research/links.md.
 * Classic script (not a module), like the others in this folder. */
(function () {
  if (typeof location === 'undefined' || typeof document === 'undefined') return;
  var parts = location.hostname.split('.');
  if (parts.length < 3) return;                 // localhost or a bare file: leave the links without an address
  var domain = parts.slice(1).join('.');
  var links = document.querySelectorAll('a[data-suite-app][data-suite-path]');
  for (var i = 0; i < links.length; i++) {
    var app = links[i].getAttribute('data-suite-app'), path = links[i].getAttribute('data-suite-path');
    if (/^[a-z0-9-]+$/.test(app) && path.charAt(0) === '/') links[i].href = 'https://' + app + '.' + domain + path;
  }
})();
