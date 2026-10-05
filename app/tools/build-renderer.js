'use strict';

/**
 * The two `.dc.html` files in the project root stay the source of truth — edit
 * them there, rerun this, and the app picks the changes up. This script copies
 * them (and support.js) into `src/renderer/` with three offline patches:
 *
 *   1. React + React DOM load from `vendor/react/` instead of unpkg.
 *   2. The Google Fonts links are dropped and the vendored stylesheet is loaded
 *      from <head>, early enough that type never flashes.
 *   3. A Content-Security-Policy that permits only local files, so the offline
 *      guarantee is enforced by the browser engine rather than by convention.
 */

const fs = require('node:fs');
const path = require('node:path');

const APP_DIR = path.join(__dirname, '..');
const SOURCE_DIR = path.join(APP_DIR, '..');
const RENDERER_DIR = path.join(APP_DIR, 'src', 'renderer');
const VENDOR_DIR = path.join(APP_DIR, 'src', 'vendor');

const FEATURES = require(path.join(APP_DIR, 'src', 'features.json'));

const ALL_PAGES = ['Daily Dashboard v3.dc.html', 'Personal v2.dc.html', 'IT v1.dc.html'];
// A feature compiled out of the build has its page left out of the renderer
// entirely, so there is nothing to navigate to and nothing to strip later.
const PAGES = ALL_PAGES.filter((p) => FEATURES.it || p !== 'IT v1.dc.html');
const RUNTIME = 'support.js';

const SUPPORT_TAG = '<script src="./support.js"></script>';
const REMOTE_LINK_RE = /[ \t]*<link\b[^>]*https?:\/\/[^>]*>\s*\n?/gi;
const EXISTING_CSP_RE = /[ \t]*<meta\b[^>]*http-equiv\s*=\s*["']?Content-Security-Policy[^>]*>\s*\n?/gi;

// dc-runtime compiles the component class with `new Function`, so 'unsafe-eval'
// is required; every style in these pages is a style="" attribute, so
// 'unsafe-inline' is too. What matters is that no remote scheme is listed:
// the page physically cannot reach the network.
const CSP =
  "default-src 'none'; " +
  "script-src 'self' 'unsafe-eval' 'unsafe-inline'; " +
  "style-src 'self' 'unsafe-inline'; " +
  "font-src 'self'; " +
  "img-src 'self' data: blob:; " +
  "media-src 'self' data: blob:; " +
  "connect-src 'self' blob: data:; " +
  "form-action 'none'; " +
  "base-uri 'none'";

const HEAD_INJECT =
  `<meta http-equiv="Content-Security-Policy" content="${CSP}">\n` +
  '<link rel="stylesheet" href="./vendor/fonts/fonts.css">\n' +
  '<script src="./vendor/react/react.production.min.js"></script>\n' +
  '<script src="./vendor/react/react-dom.production.min.js"></script>\n' +
  // Deferred so it runs after the page exists but never blocks first paint.
  // It appends its own element to <body>, outside <x-dc>, so React is unaware
  // of it and the dc runtime cannot clobber it on re-render.
  (FEATURES.sync ? '<script src="./sync-overlay.js" defer></script>\n' : '');

function fail(message) {
  console.error('\nbuild-renderer: ' + message);
  process.exit(1);
}

function checkVendor() {
  const required = [
    path.join(VENDOR_DIR, 'react', 'react.production.min.js'),
    path.join(VENDOR_DIR, 'react', 'react-dom.production.min.js'),
    path.join(VENDOR_DIR, 'fonts', 'fonts.css')
  ];
  const missing = required.filter((f) => !fs.existsSync(f));
  if (missing.length) {
    fail(
      'offline assets are missing:\n  ' +
        missing.map((f) => path.relative(APP_DIR, f)).join('\n  ') +
        '\n\nRun "npm run assets" once (it needs internet) and try again.'
    );
  }
}

function patchPage(html, name) {
  if (!html.includes(SUPPORT_TAG)) {
    fail(`${name} does not load ./support.js — it is not a dc page this app can run.`);
  }

  // Every <link> to an http(s) URL goes: the Google Fonts stylesheet (now
  // vendored) and its preconnect hints, which would stall with no network.
  let removedRemoteLinks = 0;
  let out = html.replace(REMOTE_LINK_RE, () => {
    removedRemoteLinks += 1;
    return '';
  });

  out = out.replace(EXISTING_CSP_RE, '');
  out = out.replace(SUPPORT_TAG, () => HEAD_INJECT + SUPPORT_TAG);

  // A page compiled out of this build must not be linked from the pages that
  // remain, or the header button would navigate to a file that is not there.
  if (!FEATURES.it) {
    const before = out;
    out = out.replace(/[ \t]*<a\b[^>]*href="\.\/IT v1\.dc\.html"[\s\S]*?<\/a>[ \t]*\r?\n?/g, '');
    if (out !== before) console.log(`  stripped   IT link from ${name}`);
  }

  if (/https?:\/\//.test(out.replace(/<!--[\s\S]*?-->/g, ''))) {
    console.warn(`  note     ${name} still mentions an http(s) URL; the CSP will block it at runtime.`);
  }

  return { html: out, removedRemoteLinks };
}

function main() {
  checkVendor();
  fs.mkdirSync(RENDERER_DIR, { recursive: true });

  // src/renderer/ is build output, and electron-builder packages whatever it
  // finds there. A previous full-feature run leaves files behind, so anything
  // this variant does not use is deleted rather than merely not rewritten —
  // otherwise an "offline" build ships the sync overlay and a build with no IT
  // ships the IT page.
  const stale = ALL_PAGES.filter((page) => !PAGES.includes(page));
  if (!FEATURES.sync) stale.push('sync-overlay.js');
  stale.forEach((name) => {
    const dead = path.join(RENDERER_DIR, name);
    if (fs.existsSync(dead)) {
      fs.rmSync(dead);
      console.log(`  removed  ${name}  (not in this build)`);
    }
  });

  const runtimeSrc = path.join(SOURCE_DIR, RUNTIME);
  if (!fs.existsSync(runtimeSrc)) fail(`${RUNTIME} not found next to the page files (${SOURCE_DIR}).`);
  fs.copyFileSync(runtimeSrc, path.join(RENDERER_DIR, RUNTIME));
  console.log(`  copied   ${RUNTIME}`);

  // The sync pill is ours, not the user's, so it is copied in from src/.
  if (FEATURES.sync) {
    const overlaySrc = path.join(APP_DIR, 'src', 'sync-overlay.js');
    if (!fs.existsSync(overlaySrc)) fail('src/sync-overlay.js is missing.');
    fs.copyFileSync(overlaySrc, path.join(RENDERER_DIR, 'sync-overlay.js'));
    console.log('  copied   sync-overlay.js');
  }

  PAGES.forEach((page) => {
    const src = path.join(SOURCE_DIR, page);
    if (!fs.existsSync(src)) fail(`page not found: ${src}`);

    const { html, removedRemoteLinks } = patchPage(fs.readFileSync(src, 'utf8'), page);
    fs.writeFileSync(path.join(RENDERER_DIR, page), html, 'utf8');
    console.log(`  patched  ${page}  (${removedRemoteLinks} remote link${removedRemoteLinks === 1 ? '' : 's'} removed)`);
  });

  // The pages ask for ./vendor/... relative to themselves.
  const linkTarget = path.join(RENDERER_DIR, 'vendor');
  fs.rmSync(linkTarget, { recursive: true, force: true });
  fs.cpSync(VENDOR_DIR, linkTarget, { recursive: true });
  console.log('  copied   vendor/ (react + fonts)');

  console.log('Renderer ready:', path.relative(APP_DIR, RENDERER_DIR));
}

main();
