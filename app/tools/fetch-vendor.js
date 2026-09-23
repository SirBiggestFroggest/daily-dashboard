'use strict';

/**
 * Downloads everything the dashboard pages fetch from the internet at runtime
 * (React, React DOM and the Google Fonts families) into `src/vendor/`, so the
 * installed app never touches the network.
 *
 * Run once after `npm install`:  npm run assets
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VENDOR_DIR = path.join(__dirname, '..', 'src', 'vendor');
const REACT_DIR = path.join(VENDOR_DIR, 'react');
const FONT_DIR = path.join(VENDOR_DIR, 'fonts');
const FONT_FILE_DIR = path.join(FONT_DIR, 'files');

// Pinned to exactly what dc-runtime (support.js) would have loaded from unpkg,
// integrity hashes included, so the vendored copies are provably the same code.
const REACT_ASSETS = [
  {
    file: 'react.production.min.js',
    url: 'https://unpkg.com/react@18.3.1/umd/react.production.min.js',
    sri: 'sha384-DGyLxAyjq0f9SPpVevD6IgztCFlnMF6oW/XQGmfe+IsZ8TqEiDrcHkMLKI6fiB/Z'
  },
  {
    file: 'react-dom.production.min.js',
    url: 'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js',
    sri: 'sha384-gTGxhz21lVGYNMcdJOyq01Edg0jhn/c22nsx0kyqP0TxaV5WVdsSH1fSDUf5YJj1'
  }
];

// The exact families/weights the two pages ask for.
const FONT_CSS_URL =
  'https://fonts.googleapis.com/css2' +
  '?family=Instrument+Sans:wght@400;500;600;700' +
  '&family=Work+Sans:wght@400;500;600;700' +
  '&family=Sora:wght@400;500;600;700' +
  '&family=Newsreader:opsz,wght@6..72,400;6..72,500;6..72,600;6..72,700' +
  '&family=JetBrains+Mono:wght@500;700' +
  '&family=IBM+Plex+Mono:wght@500;600;700' +
  '&display=swap';

// Without a modern browser UA, Google serves ttf instead of the much smaller woff2.
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/131.0.0.0 Safari/537.36';

function mkdirp(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

async function getBuffer(url, headers) {
  const res = await fetch(url, { headers, redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function sriOf(buf) {
  return 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');
}

async function fetchReact() {
  mkdirp(REACT_DIR);
  for (const asset of REACT_ASSETS) {
    const target = path.join(REACT_DIR, asset.file);
    const buf = await getBuffer(asset.url, { 'user-agent': BROWSER_UA });
    const actual = sriOf(buf);
    if (actual !== asset.sri) {
      throw new Error(
        `Integrity mismatch for ${asset.url}\n  expected ${asset.sri}\n  got      ${actual}`
      );
    }
    fs.writeFileSync(target, buf);
    console.log(`  react    ${asset.file}  (${(buf.length / 1024).toFixed(0)} KB, integrity OK)`);
  }
}

function fontFileName(url) {
  const match = /\/s\/([a-z0-9]+)\//i.exec(url);
  const family = match ? match[1] : 'font';
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 8);
  const ext = (url.split('.').pop() || 'woff2').split(/[?#]/)[0];
  return `${family}-${hash}.${ext}`;
}

async function fetchFonts() {
  mkdirp(FONT_FILE_DIR);

  const cssBuf = await getBuffer(FONT_CSS_URL, { 'user-agent': BROWSER_UA });
  let css = cssBuf.toString('utf8');

  const urls = [...new Set([...css.matchAll(/url\((https:\/\/[^)]+)\)/g)].map((m) => m[1]))];
  if (!urls.length) throw new Error('No font URLs found in the Google Fonts stylesheet.');

  console.log(`  fonts    ${urls.length} font files to download...`);

  let downloaded = 0;
  let bytes = 0;
  // Modest concurrency: fast enough, gentle enough not to get throttled.
  const queue = urls.slice();
  const workers = Array.from({ length: 8 }, async () => {
    while (queue.length) {
      const url = queue.shift();
      const name = fontFileName(url);
      const target = path.join(FONT_FILE_DIR, name);
      const buf = await getBuffer(url, { 'user-agent': BROWSER_UA });
      fs.writeFileSync(target, buf);
      bytes += buf.length;
      downloaded += 1;
    }
  });
  await Promise.all(workers);

  urls.forEach((url) => {
    css = css.split(url).join('./files/' + fontFileName(url));
  });

  const header =
    '/* Vendored from Google Fonts so Daily Dashboard renders correctly offline.\n' +
    `   Source: ${FONT_CSS_URL}\n` +
    `   Fetched: ${new Date().toISOString()}\n` +
    '   Fonts are used under the SIL Open Font License. */\n\n';

  fs.writeFileSync(path.join(FONT_DIR, 'fonts.css'), header + css, 'utf8');
  console.log(`  fonts    ${downloaded} files, ${(bytes / 1024 / 1024).toFixed(2)} MB -> fonts.css`);
}

async function main() {
  console.log('Vendoring offline assets into src/vendor ...');
  await fetchReact();
  await fetchFonts();
  console.log('Done. The app no longer needs an internet connection.');
}

main().catch((err) => {
  console.error('\nVendoring failed:', err.message);
  process.exitCode = 1;
});
