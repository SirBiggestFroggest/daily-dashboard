'use strict';

/**
 * Collects whatever editions have been built into `release/`, grouped by
 * edition, with checksums and a README for whoever receives the folder.
 *
 *   node tools/make-editions.js
 *
 * Only files matching the current version are picked up, so stale installers
 * from an earlier version are left where they are rather than shipped by
 * accident. Missing editions are reported rather than silently omitted — the
 * mac pair cannot be built on Windows, and the README has to say so plainly
 * instead of leaving a recipient to wonder.
 *
 * tools/make-release.js stays for the single-edition `npm run dist` flow: it
 * takes one product name from package.json and writes a flat folder, which
 * cannot represent two editions or any mac artifact.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const APP_DIR = path.join(__dirname, '..');
const DIST_DIR = path.join(APP_DIR, 'dist');
const RELEASE_DIR = path.join(APP_DIR, 'release');
const { version } = require(path.join(APP_DIR, 'package.json'));

const EDITIONS = [
  {
    dir: 'Windows - with Google sync',
    offline: false,
    platform: 'win',
    title: 'Windows, with Google sync',
    blurb: 'Optional sign-in with your Google account to sync across devices.'
  },
  {
    dir: 'Windows - no Google sync',
    offline: true,
    platform: 'win',
    title: 'Windows, no Google sync',
    blurb: 'Fully offline. Contains no Google or network code at all.'
  },
  {
    dir: 'macOS - with Google sync',
    offline: false,
    platform: 'mac',
    title: 'macOS, with Google sync',
    blurb: 'Optional sign-in with your Google account to sync across devices.'
  },
  {
    dir: 'macOS - no Google sync',
    offline: true,
    platform: 'mac',
    title: 'macOS, no Google sync',
    blurb: 'Fully offline. Contains no Google or network code at all.'
  }
];

const WIN_EXT = /\.exe$/i;
const MAC_EXT = /\.(dmg|zip)$/i;

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function mb(bytes) {
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function describe(name) {
  if (/portable/i.test(name)) return 'Portable - runs without installing. Keep it somewhere permanent.';
  if (/\.zip$/i.test(name)) return 'Zipped app bundle - unzip and drag to Applications.';
  if (/\.dmg$/i.test(name)) return 'Disk image - open and drag to Applications.';
  if (/arm64/i.test(name)) return 'Installer for ARM machines only.';
  if (/x64/i.test(name)) return 'Installer for Intel/AMD machines only.';
  return 'Installer - carries both architectures. Use this one if unsure.';
}

/**
 * Files in dist/ belonging to this edition at this version.
 *
 * "Daily Dashboard Offline 4.2.0 x64.exe" also starts with "Daily Dashboard",
 * so the two editions are told apart by whether the word Offline is present
 * rather than by a prefix match, which would put every offline file in both.
 */
function filesFor(edition, all) {
  const ext = edition.platform === 'win' ? WIN_EXT : MAC_EXT;
  return all
    .filter((n) => ext.test(n))
    .filter((n) => n.includes(version))
    .filter((n) => /Offline/.test(n) === edition.offline)
    .sort();
}

function main() {
  if (!fs.existsSync(DIST_DIR)) {
    console.error('make-editions: no dist/ folder — build something first.');
    process.exit(1);
  }
  const all = fs.readdirSync(DIST_DIR);

  fs.rmSync(RELEASE_DIR, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  const found = [];
  const missing = [];

  EDITIONS.forEach((edition) => {
    const names = filesFor(edition, all);
    if (!names.length) {
      missing.push(edition);
      console.log(`  MISSING  ${edition.title}`);
      return;
    }

    const target = path.join(RELEASE_DIR, edition.dir);
    fs.mkdirSync(target, { recursive: true });

    const entries = names.map((name) => {
      const from = path.join(DIST_DIR, name);
      fs.copyFileSync(from, path.join(target, name));
      return { name, size: fs.statSync(from).size, hash: sha256(from) };
    });

    fs.writeFileSync(
      path.join(target, 'SHA256SUMS.txt'),
      entries.map((e) => `${e.hash}  ${e.name}`).join('\n') + '\n',
      'utf8'
    );

    found.push({ edition, entries });
    console.log(`  ${edition.title}  (${entries.length} file${entries.length === 1 ? '' : 's'})`);
  });

  writeReadme(found, missing);
  console.log(`\nrelease/ ready - ${found.length} of ${EDITIONS.length} editions present.`);
  if (missing.length) {
    console.log('Not built here:');
    missing.forEach((m) => console.log('   ' + m.title));
  }
}

function writeReadme(found, missing) {
  const L = [];
  const fence = '```';

  L.push(`# Daily Dashboard ${version}`);
  L.push('');
  L.push('Four editions, two choices: your operating system, and whether the build can');
  L.push('talk to Google at all.');
  L.push('');
  L.push('"No Google sync" is not a hidden button. Those builds are compiled without the');
  L.push('sync, authentication and Drive modules, so you can unpack the application and');
  L.push('confirm the code is not there. They cannot sign in because there is nothing to');
  L.push('sign in with.');
  L.push('');
  L.push('None of these editions include the IT ticket log.');
  L.push('');

  found.forEach(({ edition, entries }) => {
    L.push(`## ${edition.title}`);
    L.push('');
    L.push(edition.blurb);
    L.push('');
    L.push(`Folder: \`${edition.dir}/\``);
    L.push('');
    entries.forEach((e) => {
      L.push(`- **${e.name}** - ${mb(e.size)}`);
      L.push(`  ${describe(e.name)}`);
    });
    L.push('');
  });

  if (missing.length) {
    L.push('## Not included in this folder');
    L.push('');
    missing.forEach((m) => L.push(`- ${m.title}`));
    L.push('');
    L.push('electron-builder refuses macOS targets on any host that is not macOS, so');
    L.push('these cannot be produced on a Windows machine. Two ways to get them:');
    L.push('');
    L.push('1. On a Mac: `cd app && bash tools/build-mac.sh`');
    L.push('2. Without a Mac: push this repository to GitHub and run the');
    L.push('   "Build editions" workflow, which builds all four on hosted runners.');
    L.push('');
  }

  L.push('## Installing on Windows');
  L.push('');
  L.push('The installers are not code-signed, so SmartScreen shows a blue warning.');
  L.push('Choose **More info** then **Run anyway**. Installs per-user, no admin needed.');
  L.push('');
  L.push('## Installing on macOS');
  L.push('');
  L.push('The builds are not signed or notarised, so Gatekeeper blocks the first launch.');
  L.push('Right-click the app in Applications, choose **Open**, then **Open** again. Only');
  L.push('needed once.');
  L.push('');
  L.push('## Verifying a download');
  L.push('');
  L.push('Each folder carries `SHA256SUMS.txt`.');
  L.push('');
  L.push(fence);
  L.push('# Windows PowerShell');
  L.push('Get-FileHash ".\\Daily Dashboard ' + version + ' x64.exe" -Algorithm SHA256');
  L.push('');
  L.push('# macOS');
  L.push('shasum -a 256 -c SHA256SUMS.txt');
  L.push(fence);
  L.push('');
  L.push('## Your data');
  L.push('');
  L.push('Every edition reads and writes the same folder, so you can switch editions');
  L.push('without losing anything:');
  L.push('');
  L.push('- Windows: `%APPDATA%\\Daily Dashboard`');
  L.push('- macOS: `~/Library/Application Support/Daily Dashboard`');
  L.push('');
  L.push('Because the folder is shared, do not run two editions at the same time - they');
  L.push('would both be writing the same files. Install whichever one you want and use');
  L.push('that.');
  L.push('');
  L.push('A dated backup is written to the `backups` subfolder of that location.');
  L.push('');

  fs.writeFileSync(path.join(RELEASE_DIR, 'README.md'), L.join('\n'), 'utf8');
  console.log('  README.md');
}

main();
