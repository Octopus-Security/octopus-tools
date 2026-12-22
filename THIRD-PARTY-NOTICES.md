# Third-party notices

This project is MIT (see `LICENSE`). The material below keeps its own terms.

| What | Where | Terms |
|---|---|---|
| pdf.js 3.11.174 (Mozilla) | `public/vendor/pdfjs-3.11.174/`, unmodified files from the npm package `pdfjs-dist` | Apache-2.0, full text in that folder |
| astronomy-engine 2.1.19 (Don Cross) | `public/vendor/astronomy-engine/astronomy.browser.min.js`, unmodified, from github.com/cosinekitty/astronomy at 865d3da; SHA-256 `d1b3ab4b…45f4a2e` | MIT, full text in that folder |
| Constellation figures and names (Olaf Frohn, d3-celestial) | reduced to RA/Dec degrees in `public/scripts/sky-data.js` by `tools/build-sky-data.mjs` | BSD-3-Clause, github.com/ofrohn/d3-celestial LICENSE: keep the copyright notice and disclaimer; the author's name is not used to endorse this project |
| Themed dialog from octopus-kit | `public/scripts/kit-dialog.js`, `public/styles/kit-dialog.css` | MIT as declared by that package |
| EFF Long Wordlist (Joseph Bonneau, Electronic Frontier Foundation), 7,776 words | `public/scripts/eff-wordlist.js`, used by `public/password-generator.html`; dice numbers removed, words and order unchanged | CC BY 4.0, https://creativecommons.org/licenses/by/4.0/ |
| nginx and Alpine Linux | base image, pulled at build, not included here | their own licences |

pdf.js 3.11.174 predates the fix for CVE-2024-4367. `public/scripts/main.js` opens files with
`isEvalSupported: false`, the published workaround.

The EFF word list was retrieved on 2026-11-25 from
https://www.eff.org/files/2016/07/18/eff_large_wordlist.txt, SHA-256
`addd35536511597a02fa0a9ff1e5284677b8883b83e986e43f15a3db996b903e`. Its licence is the one EFF states at
https://www.eff.org/copyright: original material on the EFF website is under the Creative Commons
Attribution 4.0 International License unless otherwise noted. EFF's page for the lists is
https://www.eff.org/dice. EFF does not endorse this project.

Sky Tonight, checked 2026-12-21: the constellation figures are d3-celestial's (its LICENSE read and is BSD-3-Clause;
the file's author is "Copyright (c) 2015, Olaf Frohn"). No star catalogue is bundled: the Yale Bright Star Catalogue
is not (its HEASARC page says the copyright holder cannot be confirmed), Hipparcos/Tycho are CC BY-NC 3.0 IGO, and
HYG is CC BY-SA. The roughly 90 named stars are published positions and magnitudes entered by hand.
