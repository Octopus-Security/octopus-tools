# octopus-tools

Static browser utilities — speed reader, typing trainer, hash generator, base converter, subnet
calculator, network planner (VLSM, supernetting, IPv6), tech calculators, fractal generator, sky map and password generator.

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
- `public/scripts/`: pure, DOM-free modules as classic scripts (not ES modules): `bases.js`, `ipv4.js`, `ipv6.js`, `techcalc.js`, `typing.js`, `eff-wordlist.js`, `fractal.js`, `astro.js` (sky maths over astronomy-engine), `sky-data.js` (generated constellations and stars). `fractal-worker.js` is the one non-pure file: a Web Worker that loads `fractal.js` with `importScripts`. `main.js` is the speed reader's code. `kit-dialog.js` is vendored.
- `public/styles/`: `main.css` (shared), `tool.css`, and vendored `kit-dialog.css`.
- `public/brand/`, `public/vendor/`: icons and manifest; the bundled pdf.js and astronomy-engine, each with its licence.
- `config/site.conf.example`: optional name, icons and footer for self-hosters. `tools/apply-site-config.sh` applies it in the image build.
- `tools/stamp-assets.mjs`: writes the `?v=<hash>` stamp on every CSS and JS link (`npm run stamp` / `npm run check`).
- `tools/build-sky-data.mjs`: writes `public/scripts/sky-data.js` from d3-celestial's constellation files (and, if you supply it, a star catalogue). Its header says which star data is and is not bundled, and why.
- `tools/kit-sync.mjs`: vendors the themed dialog from the shared UI kit at a pinned tag (`npm run kit:sync` / `kit:check`).
- `Dockerfile`, `nginx.conf`: the image, the `/api/build` endpoint and the cache rules. `docker-compose.yml` is the deployed stack; `docker-compose.example.yml` is for self-hosting.
- `fixtures/fractal-v1.json`: the shared fractal test data (eight recipes at 64×36 with the RGB of three pixels each). **The recorded values are a contract** with the Octopus keyboard app, which renders the same recipes in Kotlin; do not regenerate them to make a test pass.
- `test/`: `node --test`. `pages.test.js` runs each page's inline script against a small fake DOM.

## Fractal generator

`public/fractal.html` over `public/scripts/fractal.js`. A *recipe* is a small JSON object (kind, centre, scale, palette and optional shape, colour, light and adjust options) that fully describes a picture; it is the same format the Octopus keyboard reads, so a recipe made here pastes there and gives the same pixels (within ±2 per channel). The page draws on a canvas through `fractal-worker.js` (a coarse pass first, then bands, so the page never freezes), falling back to the page's own thread when there is no Worker. Pan and zoom use pointer events, `touch-action: none` is set on the canvases only, and the recipe lives in the URL hash (`#r=…`). Nothing is sent anywhere.

- `test/fractal-browser.test.js` drives the page in Chromium (changes every control, checks for page and worker errors and a changed picture); it is skipped unless `OCTOPUS_LENDER` (a `node_modules` with playwright) and, if needed, `PLAYWRIGHT_CHROMIUM_PATH` are set. The page starts its worker only when it can read the stamp of `fractal.js` from its own `<script>` tag; otherwise it draws on the page's thread.
- Where the choices the spec leaves open are settled (start values, what counts as step `n`, rounding), see the header of `fractal.js`.
- Gradient angles, in the keyboard's recipe, follow CSS (degrees clockwise from up). Tools does not make gradients; the fractal `rotate` is counter-clockwise.
- Animation (`anim`) is a page feature only: the recipe stores speeds, the page works out each frame. It is off when the device asks for reduced motion.
- Pan and zoom move the plain view, so with Spokes, Swirl, Stretch or Ripple on they follow the finger only approximately.

## Sky tonight

`public/sky.html` over `public/scripts/astro.js`, which wraps the vendored astronomy-engine (MIT, `public/vendor/astronomy-engine/`). Angles are degrees, azimuth runs from north through east, longitude is east-positive; star positions are J2000 and are precessed to the date before they become altitude and azimuth (`Astro.project`, plain maths per star, the engine called once per date). Rise, transit and set come back as one sequence (`Astro.riseSet`). The page draws on one canvas in two views: the whole sky from the zenith (north up, east left, as you see it looking up) and a panned "look" view; drag, pinch and wheel use pointer events, with `touch-action: none` on the canvas only. "Point at the sky" uses `deviceorientation` behind a button (with the iOS `requestPermission`). Location is a typed latitude/longitude or the browser's geolocation, kept only in this browser's localStorage.

- **Stars are a stop-gap.** The Yale Bright Star Catalogue's licence cannot be verified (HEASARC says so on its page) and Hipparcos is non-commercial, so `sky-data.js` holds about 90 hand-entered bright stars plus the corners of the constellation figures at a placeholder magnitude (flagged `est`, shown as "an estimate"). Details and the full-catalogue path are in the header of `tools/build-sky-data.mjs`.
- Not modelled: proper motion, refraction (for the dome), parallax of stars.

## Downloads

`public/downloads/index.html` is a shell. The files, the sign-in check and the list of who may have which app are in the hub, which checks the list again on every download; nothing here decides access. **Never put an app file in this repo** (`test/downloads-page.test.js` refuses one). Install steps per app are the `STEPS` table in the page. A copy of this site run by someone else shows the sign-in message there.

## Adding things

- **Sky data or a sky object.** Constellations and stars come only from `node tools/build-sky-data.mjs --d3 <d3-celestial/data>`; do not edit `sky-data.js`. Maths goes in `astro.js` with a test in `test/astro.test.js` against a published value; drawing and tapping are in `sky.html` (`paint`, `pick`, `refreshInfo`).

- **A fractal kind, colour mode or option.** Change the recipe contract first (`octopus-vault/FRACTALS.md`, bump `v` if old readers would misread it), then `fractal.js`: `KINDS`/`COLOR_MODES`, `OPTION_DEFAULTS` and `CLAMPS`, `iterate` or `renderRows`, and `validateRecipe`. Add a recipe to `fixtures/fractal-v1.json` (append; never change recorded pixels), a test in `test/fractal.test.js`, and a row in the `SLIDERS` table in `fractal.html` if it needs a control.
- **A palette preset or a Random spot.** Add to `PALETTES` or `SPOTS` in `fractal.js`; the tests check they validate.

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
