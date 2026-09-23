'use strict';

/**
 * Collects the built installers into `release/` — the folder you actually hand
 * to someone else — with checksums and instructions for whoever receives it.
 *
 * Runs automatically at the end of `npm run dist`.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const APP_DIR = path.join(__dirname, '..');
const DIST_DIR = path.join(APP_DIR, 'dist');
const RELEASE_DIR = path.join(APP_DIR, 'release');
const { version, build } = require(path.join(APP_DIR, 'package.json'));

const PRODUCT = build.productName;

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function mb(bytes) {
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

/** Installers first (combined, then per-architecture), portable last. */
function rank(name) {
  if (/portable/i.test(name)) return 3;
  if (/arm64/i.test(name)) return 2;
  if (/x64/i.test(name)) return 1;
  return 0; // the combined installer, which carries both architectures
}

function describe(name) {
  switch (rank(name)) {
    case 0:
      return [
        '*** THE ONE TO SEND. Installs on any Windows PC: it carries both',
        'the Intel/AMD and the ARM build and picks the right one for you.'
      ];
    case 1:
      return ['Half the download, Intel/AMD PCs only - which is most of them.'];
    case 2:
      return ['Half the download, Windows on ARM only (Surface Pro X, Snapdragon X).'];
    default:
      return ['Does not install at all - runs straight from a USB stick. Intel/AMD.'];
  }
}

function readMe(files) {
  const lines = [
    `${PRODUCT} ${version}`,
    '='.repeat(40),
    '',
    'Tasks with priorities, a month planner, a pomodoro timer, a brain dump and',
    'a personal check-in journal. Everything runs on your own machine and works',
    'fully offline.',
    '',
    'Optionally, you can sign in with a Google account to keep everything in',
    'step across several computers. That is entirely opt-in: until you sign in,',
    'the app makes no network connections at all.',
    '',
    '',
    'WHICH FILE DO I RUN?',
    '-'.repeat(40),
    ''
  ];

  files.forEach((f) => {
    lines.push(`  ${f.name}   (${mb(f.size)})`);
    describe(f.name).forEach((line) => lines.push(`      ${line}`));
    lines.push('');
  });

  lines.push(
    'If you only send one file, send the first one - it works everywhere.',
    '',
    'Picking a smaller one instead? Settings > System > About > "System type"',
    'tells you which you need: "x64-based" means x64, "ARM-based" means arm64.',
    '',
    '',
    'INSTALLING',
    '-'.repeat(40),
    '',
    'Double-click the installer. It installs for your user only, so there is no',
    'administrator prompt, and it adds a Desktop and Start Menu shortcut.',
    '',
    'Windows will show a blue box: "Windows protected your PC".',
    'This is expected. The app is not code-signed, because a signing',
    'certificate costs money. It is not a sign that anything is wrong.',
    '',
    '    Click "More info", then "Run anyway".',
    '',
    'To be certain the file reached you intact, check it against SHA256SUMS.txt.',
    'In PowerShell:',
    '',
    '    Get-FileHash ".\\<file name>" -Algorithm SHA256',
    '',
    '',
    'REQUIREMENTS',
    '-'.repeat(40),
    '',
    '  Windows 10 (1809) or Windows 11.',
    '  Nothing else. The app bundles everything it needs: you do not need',
    '  Node.js, a browser, or an internet connection to install or to use it.',
    '  About 370 MB of disk space once installed.',
    '',
    '',
    'YOUR DATA',
    '-'.repeat(40),
    '',
    '  Lives in  %APPDATA%\\' + PRODUCT + '\\',
    '  Backed up automatically to a dated file in that folder\'s "backups".',
    '  Uninstalling the app does NOT delete any of it.',
    '',
    '',
    'SYNCING ACROSS COMPUTERS (OPTIONAL)',
    '-'.repeat(40),
    '',
    '  Account > Set up Google sync walks you through it. In short:',
    '',
    '    1. Create a free Google Cloud project and an OAuth "Desktop app"',
    '       Client ID. The app cannot create this for you - Google requires',
    '       that it belong to whoever runs the app.',
    '    2. Paste the Client ID into the setup window.',
    '    3. Account > Sign in with Google.',
    '    4. Repeat steps 2 and 3 on your other computers, using the SAME',
    '       Client ID and the SAME Google account.',
    '',
    '  Set the OAuth consent screen to "Production", not "Testing". Google',
    '  expires sign-ins for Testing apps after 7 days.',
    '',
    '  What the app can see: one hidden folder that it creates in your Google',
    '  Drive. It cannot read your files, and it has no access to your email.',
    '  The permission is called "drive.appdata".',
    '',
    '  Several people can use one copy of this app. Each signs in with their',
    '  own Google account and gets their own private folder - nobody sees',
    '  anyone else\'s tasks, and one Client ID covers everyone. Separate Windows',
    '  logins on one PC are already fully separate. If two Google accounts',
    '  share one Windows login, the app asks whether to move the existing data',
    '  across or start fresh; it never moves data between accounts by itself.',
    '',
    '',
    'UNINSTALLING',
    '-'.repeat(40),
    '',
    '  Settings > Apps > Installed apps > ' + PRODUCT + ' > Uninstall.',
    '',
    'USING IT',
    '-'.repeat(40),
    '',
    '  Priorities: click the chip on a task to cycle high (!) / normal / low.',
    '  Important tasks sort to the top. Drag the handle on the left of a row to',
    '  order them by hand; dropping into another band changes its priority.',
    '',
    '  Plan tab: a month calendar. Click a day, type, and the task is scheduled',
    '  for that date. Drag a task between days to move it. Anything planned',
    '  ahead stays out of today\'s list until its day comes round.',
    '',
    '  IT tickets: the IT button in the header opens a ticket log for the',
    '  person doing the IT work - nobody else files tickets into it. IDs come',
    '  from the date (21092601, 21092602...) and reset to 01 each morning.',
    '  Every ticket keeps an activity log, and EXPORT TO EXCEL writes a real',
    '  .xlsx with one sheet of tickets and one of log entries.',
    '',
    '  Filters: the bar under the add box narrows the list by priority and by',
    '  when a task was added, and switches between just today and everything',
    '  including upcoming work. "Showing 4 of 6" and CLEAR are always visible,',
    '  so a filter left on can never hide work without you noticing.',
    '',
    '',
    'SHORTCUTS',
    '-'.repeat(40),
    '',
    '  Space  start / pause timer      N  new task        B  brain dump',
    '  F      focus mode               P  month planner   H  history',
    '  E      export archive           ,  settings        Esc leave focus mode',
    '  Ctrl+1 dashboard                Ctrl+2 personal    Ctrl+S back up now',
    ''
  );

  return lines.join('\r\n');
}

function main() {
  if (!fs.existsSync(DIST_DIR)) {
    console.error('make-release: no dist/ folder — run electron-builder first.');
    process.exit(1);
  }

  const built = fs
    .readdirSync(DIST_DIR)
    .filter((f) => f.toLowerCase().endsWith('.exe'))
    .map((name) => ({ name, size: fs.statSync(path.join(DIST_DIR, name)).size }))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));

  if (!built.length) {
    console.error('make-release: dist/ has no .exe files.');
    process.exit(1);
  }

  fs.rmSync(RELEASE_DIR, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  const sums = [];
  built.forEach((file) => {
    const from = path.join(DIST_DIR, file.name);
    fs.copyFileSync(from, path.join(RELEASE_DIR, file.name));
    const hash = sha256(from);
    sums.push(`${hash}  ${file.name}`);
    console.log(`  release  ${file.name}  (${mb(file.size)})`);
  });

  // These land on someone else's machine and get opened in whatever editor
  // they have, so keep them to plain ASCII with CRLF rather than trusting the
  // reader to guess an encoding.
  const writeAscii = (name, text) => {
    const offender = /[^\x09\x0a\x0d\x20-\x7e]/.exec(text);
    if (offender) {
      console.error(`make-release: ${name} contains a non-ASCII character: ${JSON.stringify(offender[0])}`);
      process.exit(1);
    }
    fs.writeFileSync(path.join(RELEASE_DIR, name), text, 'ascii');
  };

  writeAscii(
    'SHA256SUMS.txt',
    `${PRODUCT} ${version} - SHA-256\r\nBuilt ${new Date().toISOString()}\r\n\r\n` +
      sums.join('\r\n') +
      '\r\n'
  );
  writeAscii('READ ME FIRST.txt', readMe(built));

  console.log(`  release  SHA256SUMS.txt, READ ME FIRST.txt`);
  console.log(`\nHand over: ${RELEASE_DIR}`);
}

main();
