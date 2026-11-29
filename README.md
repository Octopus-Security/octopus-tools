# octopus-tools

Static browser utilities — speed reader, typing trainer, hash generator, base converter, subnet
calculator, network planner (VLSM, supernetting, IPv6), tech calculators and password generator.

Plain HTML and JS in `public/`, served by nginx. No backend, no accounts, no
build step, and no data leaves the browser.

The two calculators aimed at coursework show their working rather than only
their answer: the base converter prints the positional expansion, the division
table and the bit regrouping; the subnet calculator prints the AND, the OR and
the borrowed bits.

```sh
npm test          # node --test test/*.test.js
npm run stamp     # rewrite the ?v= content stamps on CSS and JS links
npm run check     # fail if any stamp is stale (pre-push gate)
```

## Map

- `public/*.html`: one page per tool plus `index.html` (the home grid). Page-specific CSS and the glue script are inline; the logic lives in `public/scripts/`.
- `public/scripts/`: pure, DOM-free modules as classic scripts (not ES modules): `bases.js`, `ipv4.js`, `ipv6.js`, `techcalc.js`, `typing.js`, `eff-wordlist.js`. `main.js` is the speed reader's code. `kit-dialog.js` is vendored.
- `public/styles/`: `main.css` (shared), `tool.css`, and vendored `kit-dialog.css`.
- `public/brand/`, `public/vendor/`: icons and manifest; the bundled pdf.js and its licence.
- `config/site.conf.example`: optional name, icons and footer for self-hosters. `tools/apply-site-config.sh` applies it in the image build.
- `tools/stamp-assets.mjs`: writes the `?v=<hash>` stamp on every CSS and JS link (`npm run stamp` / `npm run check`).
- `tools/kit-sync.mjs`: vendors the themed dialog from the shared UI kit at a pinned tag (`npm run kit:sync` / `kit:check`).
- `Dockerfile`, `nginx.conf`: the image, the `/api/build` endpoint and the cache rules. `docker-compose.yml` is the deployed stack; `docker-compose.example.yml` is for self-hosting.
- `test/`: `node --test`. `pages.test.js` runs each page's inline script against a small fake DOM.

## Adding things

- **A tool.** Put the logic in `public/scripts/<name>.js` as a classic script that sets a global and also `module.exports` (no `import`); write `test/<name>.test.js` against it. Make `public/<name>.html` a thin page that loads the script, copy the `<nav>` from an existing page, and mark its own link `nav-link active`. Add the link to the `<nav>` of every other page (including `index.html`) and a `tool-card` to `index.html`. Run `npm run stamp`. Add the page to the list in `test/pages.test.js` and a "loads, runs, shows an answer" test there. `test/assets.test.js` proves the nav, stamps and no-import rules; `test/selfhost.test.js` proves no page loads anything from another host.
- **A change to a script or stylesheet.** Run `npm run stamp` and commit the changed `?v=` values; `npm run check` fails on a stale stamp.
- **A dialog.** Use `oDialog.` from the vendored kit, never `alert`, `confirm` or `prompt`, and load `/scripts/kit-dialog.js` before your code plus `/styles/kit-dialog.css` (`test/dialogs.test.js`). To take a newer kit dialog, change `KIT_TAG` in `tools/kit-sync.mjs` and run `npm run kit:sync`; do not edit the vendored files.
- **A self-host option.** Add the key to `config/site.conf.example` and `tools/apply-site-config.sh`; `test/selfhost.test.js` covers the config rules.
- **Env vars.** There are none for the app itself; `TOOLS_PORT` is read by the example compose file only.

## Self-hosting

You need Docker with Compose. There is no database, account or API key.

```sh
docker compose -f docker-compose.example.yml up -d --build
```

Then open http://127.0.0.1:8080 (`TOOLS_PORT=9000` in front of the command changes the port). The
port is bound to this machine only. To share it, put a reverse proxy with TLS in front.

- **No other server is contacted.** Pages, icons and pdf.js all come from the container. What you type
  or open stays in the browser.
- **Your name and icons (optional).** Copy `config/site.conf.example` to `config/site.conf`, edit it and
  rebuild. Without it, neutral icons and a neutral footer are used.
- **Without Docker.** Any static web server works: serve the `public/` folder.
- **Check it is up.** `GET /api/build` returns the hash of the served files (Docker image only).
- **Update.** Replace the files, keep `config/site.conf`, and run the command again. Nothing is stored
  on the server. Typing scores live in each browser.

Third-party material and its terms: `THIRD-PARTY-NOTICES.md`.
