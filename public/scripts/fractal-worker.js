'use strict';
/**
 * fractal-worker.js — renders fractals off the page's thread.
 *
 * The page starts it as  new Worker('/scripts/fractal-worker.js?v=<stamp>&m=<stamp of fractal.js>')
 * and posts { id, recipe, W, H, coarse, quick, div }. It answers with the pieces runJob
 * describes. All the maths is in fractal.js, loaded here with importScripts, so the page, the
 * worker and the tests share one implementation.
 *
 * The ?m= value is the content stamp of fractal.js: the stamper can only version links in
 * HTML, so the page hands this file the stamp and it puts it on the importScripts URL.
 * (The address is built in a variable, not written inline: test/selfhost.test.js refuses
 * an importScripts call whose argument is a string literal, to catch a script pulled from another host.)
 */
(function (global) {
  const m = /[?&]m=([0-9a-f]+)/.exec(global.location ? global.location.search : '');
  // No stamp means the page could not say which fractal.js it was built with. Refuse, loudly: the
  // page then renders on its own thread, rather than this worker importing an unversioned copy.
  if (!m) throw new Error('fractal-worker.js needs ?m=<stamp of fractal.js>');
  const MATH_URL = '/scripts/fractal.js?v=' + m[1];
  global.importScripts(MATH_URL);

  let wanted = 0;                                   // the newest job id; older ones stop at their next step
  global.onmessage = e => {
    const job = e.data;
    if (job.type === 'cancel') { wanted = job.id; return; }
    wanted = job.id;
    global.Fractal.runJob(job, (msg, transfer) => global.postMessage(msg, transfer || []),
      id => id === wanted, fn => global.setTimeout(fn, 0));
  };
})(self);
