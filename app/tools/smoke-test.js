'use strict';

/**
 * End-to-end check of the packaged renderer, run as its own Electron app:
 *
 *   npm test
 *
 * It boots both pages hidden, fails on any console error or uncaught
 * exception, fails if anything at all is requested off the local disk, and
 * drives the real UI (type a task, press Add) to prove state reaches
 * localStorage and survives a reload.
 */

const { app, BrowserWindow, session, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { registerBackupIpc } = require('../src/backup');
const config = require('../src/config');
const authModule = require('../src/auth');

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
const DASHBOARD = path.join(RENDERER_DIR, 'Daily Dashboard v3.dc.html');
const PERSONAL = path.join(RENDERER_DIR, 'Personal v2.dc.html');

const failures = [];
const notes = [];
const offDiskRequests = [];

function check(name, ok, detail) {
  if (ok) {
    notes.push(`  PASS  ${name}`);
  } else {
    failures.push(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Types into a React-controlled input the way a person would. */
const TYPE_INTO = `(selector, text) => {
  const el = document.querySelector(selector);
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}`;

async function loadPage(win, file, label) {
  const errors = [];
  const onConsole = (_e, level, message, line, source) => {
    // level 3 = error
    if (level >= 3) errors.push(`${message} (${source}:${line})`);
  };
  const onCrash = (_e, details) => errors.push('renderer gone: ' + JSON.stringify(details));

  win.webContents.on('console-message', onConsole);
  win.webContents.on('render-process-gone', onCrash);

  await win.loadFile(file);
  await sleep(1500);

  win.webContents.off('console-message', onConsole);
  win.webContents.off('render-process-gone', onCrash);

  check(`${label}: loads without console errors`, errors.length === 0, errors.join(' | '));
  return errors;
}

async function run() {
  check('renderer built: dashboard page exists', fs.existsSync(DASHBOARD));
  check('renderer built: personal page exists', fs.existsSync(PERSONAL));
  check(
    'renderer built: vendored react present',
    fs.existsSync(path.join(RENDERER_DIR, 'vendor', 'react', 'react.production.min.js'))
  );
  check(
    'renderer built: vendored fonts present',
    fs.existsSync(path.join(RENDERER_DIR, 'vendor', 'fonts', 'fonts.css'))
  );
  if (failures.length) return;

  // Anything not on the local disk is a bug: the app must work with no network.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (!/^(file|devtools|chrome-extension|blob|data):/i.test(details.url)) {
      offDiskRequests.push(details.url);
    }
    callback({});
  });

  const win = new BrowserWindow({
    show: false,
    width: 1360,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      offscreen: false
    }
  });

  // ------------------------------------------------------------- dashboard
  await loadPage(win, DASHBOARD, 'dashboard');

  const wc = win.webContents;
  const evaluate = (code) => wc.executeJavaScript(code);

  check(
    'dashboard: React mounted (header renders)',
    await evaluate(`!!document.querySelector('h1') && document.querySelector('h1').textContent.trim() === 'Daily Dashboard'`)
  );
  check(
    'dashboard: task input rendered',
    await evaluate(`!!document.querySelector('input[aria-label="New task"]')`)
  );
  check(
    'dashboard: timer panel rendered',
    await evaluate(`document.body.innerText.includes('FOCUS SESSION') || document.body.innerText.includes('Start')`)
  );
  check(
    'dashboard: preload bridge available',
    await evaluate(`!!(window.dailyDashboard && window.dailyDashboard.isDesktopApp)`)
  );

  // Only the subsets the page actually uses get downloaded, so `fonts.check()`
  // is always false here; what matters is that some face of each family loaded
  // from disk rather than silently falling back to a system font.
  await evaluate(`document.fonts.ready.then(() => true)`);
  const loadedFamilies = await evaluate(
    `[...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family))]`
  );
  check(
    'dashboard: vendored sans font loaded from disk',
    loadedFamilies.includes('Instrument Sans'),
    'loaded: ' + loadedFamilies.join(', ')
  );
  check(
    'dashboard: vendored mono font loaded from disk',
    loadedFamilies.includes('JetBrains Mono'),
    'loaded: ' + loadedFamilies.join(', ')
  );
  check(
    'dashboard: font stylesheet is not double-loaded',
    (await evaluate(
      `[...document.styleSheets].filter(s => (s.href || '').includes('fonts.css')).length`
    )) === 1
  );

  // Drive the real add-a-task flow.
  const SMOKE_TASK = 'smoke-test-' + Date.now();
  await evaluate(`localStorage.removeItem('dailyDashboard.v2'); true`);
  await wc.reload();
  await sleep(1200);

  check(
    'dashboard: typed into the new-task field',
    await evaluate(`(${TYPE_INTO})('input[aria-label="New task"]', ${JSON.stringify(SMOKE_TASK)})`)
  );
  await sleep(150);
  check(
    'dashboard: Add button clicked',
    await evaluate(`
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add');
      if (!btn) false; else { btn.click(); true; }
    `)
  );
  await sleep(400);

  check(
    'dashboard: task appears in the list',
    await evaluate(`document.body.innerText.includes(${JSON.stringify(SMOKE_TASK)})`)
  );
  check(
    'dashboard: task written to localStorage',
    await evaluate(
      `(JSON.parse(localStorage.getItem('dailyDashboard.v2') || '{}').tasks || []).some(t => t.text === ${JSON.stringify(
        SMOKE_TASK
      )})`
    )
  );

  // Persistence across a restart of the page.
  await wc.reload();
  await sleep(1200);
  check(
    'dashboard: task survives a reload',
    await evaluate(`document.body.innerText.includes(${JSON.stringify(SMOKE_TASK)})`)
  );

  // Timer starts.
  check(
    'dashboard: timer starts on Start',
    await evaluate(`
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Start');
      if (!btn) false; else { btn.click(); true; }
    `)
  );
  await sleep(1400);
  check(
    'dashboard: timer is counting down',
    await evaluate(`!document.body.innerText.includes('25:00') && document.body.innerText.includes('RUNNING')`)
  );

  check(
    'dashboard: local-only Content-Security-Policy is in place',
    await evaluate(
      `!!document.querySelector('meta[http-equiv="Content-Security-Policy"]') &&
       !/https?:/.test(document.querySelector('meta[http-equiv="Content-Security-Policy"]').content)`
    )
  );

  // Exporting produces a real file — the whole point of the archive button.
  const downloadTarget = path.join(app.getPath('temp'), 'dd-smoke-export.txt');
  fs.rmSync(downloadTarget, { force: true });
  const downloaded = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 8000);
    session.defaultSession.once('will-download', (_e, item) => {
      item.setSavePath(downloadTarget);
      item.once('done', (__e, state) => {
        clearTimeout(timer);
        resolve(state);
      });
    });
  });
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true })); true`);
  const downloadState = await downloaded;
  check('dashboard: "E" exports a text archive to disk', downloadState === 'completed', String(downloadState));
  if (downloadState === 'completed') {
    const archive = fs.readFileSync(downloadTarget, 'utf8');
    check('dashboard: exported archive contains the task', archive.includes(SMOKE_TASK));
    fs.rmSync(downloadTarget, { force: true });
  }

  // Backup bridge round-trip.
  const backup = await evaluate(`window.dailyDashboard.backupNow()`);
  check('bridge: backup written to disk', !!(backup && backup.ok), JSON.stringify(backup));
  if (backup && backup.ok) {
    check('bridge: backup file exists on disk', fs.existsSync(path.join(backup.folder, 'latest.json')));
    const saved = JSON.parse(fs.readFileSync(path.join(backup.folder, 'latest.json'), 'utf8'));
    check(
      'bridge: backup contains the task',
      String(saved.data['dailyDashboard.v2'] || '').includes(SMOKE_TASK)
    );
  }

  // Clean up after ourselves so the first real launch is a blank slate.
  await evaluate(`localStorage.removeItem('dailyDashboard.v2'); true`);

  // -------------------------------------------------------------- personal
  // Follow the in-page link rather than loading the file directly: the page
  // names have spaces in them, and inside an asar that path has to survive
  // URL encoding on the way through.
  const personalErrors = [];
  const onPersonalConsole = (_e, level, message) => {
    if (level >= 3) personalErrors.push(message);
  };
  wc.on('console-message', onPersonalConsole);

  const navigated = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 8000);
    wc.once('did-finish-load', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  await evaluate(`
    const link = document.querySelector('a[href*="Personal v2.dc.html"]');
    if (!link) false; else { link.click(); true; }
  `);
  check('navigation: the Personal link loads', await navigated);
  await sleep(1500);
  wc.off('console-message', onPersonalConsole);

  check('personal: loads without console errors', personalErrors.length === 0, personalErrors.join(' | '));
  check(
    'personal: mood check-in rendered',
    await evaluate(`document.body.innerText.includes('MOOD FOR THE DAY')`)
  );
  check(
    'personal: sleep and food panels rendered',
    await evaluate(
      `document.body.innerText.includes('SLEEP') && document.body.innerText.includes('FOOD LOG')`
    )
  );
  check(
    'personal: links back to the dashboard',
    await evaluate(`!!document.querySelector('a[href*="Daily Dashboard v3.dc.html"]')`)
  );

  // ------------------------------------------------------------------ sync
  // No Google account is involved here. What is checked is that the sync
  // surface exists, degrades honestly when nothing is configured, and that the
  // page itself still never reaches the network (all Google traffic happens in
  // the main process, never in the renderer).
  check(
    'sync: bridge is exposed to the page',
    await evaluate(`!!(window.dailyDashboard && window.dailyDashboard.sync &&
      typeof window.dailyDashboard.sync.signIn === 'function')`)
  );

  const syncStatus = await evaluate(`window.dailyDashboard.sync.status()`);
  check('sync: status is readable', !!syncStatus && typeof syncStatus === 'object', JSON.stringify(syncStatus));
  check(
    'sync: reports signed out when no account is connected',
    syncStatus && syncStatus.signedIn === false,
    JSON.stringify(syncStatus)
  );
  check('sync: no credentials are stored on a clean install', authModule.isSignedIn() === false);

  check(
    'sync: signing in with no Client ID fails with a clear message',
    await (async () => {
      try {
        await authModule.signIn(null);
        return false;
      } catch (err) {
        return /Client ID/i.test(err.message);
      }
    })()
  );

  check(
    'sync: a bad Client ID is rejected before anything is saved',
    await (async () => {
      try {
        config.save({ clientId: 'definitely-not-a-google-client-id' });
        return false;
      } catch (err) {
        return /apps\.googleusercontent\.com/.test(err.message);
      }
    })()
  );

  check(
    'sync: the status pill rendered into the page',
    await evaluate(`!!document.getElementById('dd-sync-pill')`)
  );
  check(
    'sync: the pill sits outside the component tree',
    await evaluate(`(() => {
      const pill = document.getElementById('dd-sync-pill');
      const dc = document.querySelector('x-dc');
      return !!pill && (!dc || !dc.contains(pill));
    })()`)
  );
  check(
    'sync: the pill invites you to connect an account',
    await evaluate(`/sign in|set up/i.test(document.getElementById('dd-sync-pill').textContent)`)
  );

  // ------------------------------------------------- switching Google accounts
  // The case that would otherwise move one person's tasks into another
  // person's Drive. Exercised against the real sync module; no Google involved.
  const syncModule = require('../src/sync');
  const metaFile = path.join(app.getPath('userData'), 'sync-meta.json');

  const readMeta = () => {
    try {
      return JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    } catch (err) {
      return null;
    }
  };
  const writeMeta = (account, email) =>
    fs.writeFileSync(
      metaFile,
      JSON.stringify({ deviceId: 'test-device', account, accountEmail: email, stores: {}, lastSyncAt: null, remoteFileId: null }),
      'utf8'
    );
  const seedTasks = async (texts) => {
    const state = { tasks: texts.map((t, i) => ({ id: 'seed' + i, text: t, cat: 'work', created: '2026-09-18', createdAt: Date.now(), done: false, completedAt: null, est: 25 })), dump: [] };
    await evaluate(`localStorage.setItem('dailyDashboard.v2', ${JSON.stringify(JSON.stringify(state))}); true`);
    await wc.reload();
    await sleep(1200);
  };
  const localTaskTexts = async () =>
    evaluate(`(JSON.parse(localStorage.getItem('dailyDashboard.v2') || '{}').tasks || []).map(t => t.text)`);

  const ACCT_A = { accountId: 'sub-AAA', email: 'ada@example.com' };
  const ACCT_B = { accountId: 'sub-BBB', email: 'bob@example.com' };

  // 1. Same account signing back in: never interrupts.
  await seedTasks(['ada task one', 'ada task two']);
  writeMeta(ACCT_A.accountId, ACCT_A.email);
  let asked = 0;
  let result = await syncModule.prepareForAccount(win, ACCT_A, async () => {
    asked += 1;
    return 'cancel';
  });
  check('accounts: same account is never asked to choose', asked === 0 && result.action === 'proceed', JSON.stringify(result));
  check('accounts: same account keeps its data', (await localTaskTexts()).length === 2);

  // 2. A different account MUST ask.
  writeMeta(ACCT_A.accountId, ACCT_A.email);
  let seenPrompt = null;
  result = await syncModule.prepareForAccount(win, ACCT_B, async (info) => {
    seenPrompt = info;
    return 'cancel';
  });
  check('accounts: a different account triggers the question', !!seenPrompt && result.ok === false, JSON.stringify(result));
  check(
    'accounts: the question names both accounts and the data',
    !!seenPrompt && seenPrompt.previousEmail === ACCT_A.email && seenPrompt.newEmail === ACCT_B.email && /2 tasks/.test(seenPrompt.summary.detail),
    JSON.stringify(seenPrompt)
  );
  check(
    'accounts: cancelling changes nothing at all',
    readMeta().account === ACCT_A.accountId && (await localTaskTexts()).length === 2
  );

  // 3. "Start fresh" clears this machine and backs it up first.
  writeMeta(ACCT_A.accountId, ACCT_A.email);
  result = await syncModule.prepareForAccount(win, ACCT_B, async () => 'fresh');
  check('accounts: "start fresh" empties this computer', (await localTaskTexts()).length === 0, JSON.stringify(await localTaskTexts()));
  check('accounts: "start fresh" hands the machine to the new account', readMeta().account === ACCT_B.accountId);
  check('accounts: "start fresh" backs the old data up first', !!(result.backup && result.backup.ok), JSON.stringify(result.backup));
  if (result.backup && result.backup.ok) {
    const saved = fs.readFileSync(path.join(result.backup.folder, 'latest.json'), 'utf8');
    check('accounts: the backup really contains the old tasks', saved.includes('ada task one'));
  }

  // 4. "Move it across" keeps the data and reassigns it.
  await seedTasks(['ada task one', 'ada task two']);
  writeMeta(ACCT_A.accountId, ACCT_A.email);
  result = await syncModule.prepareForAccount(win, ACCT_B, async () => 'move');
  check('accounts: "move" keeps the data on this computer', (await localTaskTexts()).length === 2);
  check('accounts: "move" reassigns it to the new account', readMeta().account === ACCT_B.accountId);

  // 5. The claim survives a sign-out, which is what makes step 2 possible.
  writeMeta(ACCT_A.accountId, ACCT_A.email);
  syncModule.resetLocalSyncState();
  check(
    'accounts: signing out forgets the bookkeeping but remembers whose data this is',
    readMeta().account === ACCT_A.accountId && Object.keys(readMeta().stores).length === 0
  );

  await evaluate(`localStorage.removeItem('dailyDashboard.v2'); true`);
  fs.rmSync(metaFile, { force: true });

  // --------------------------------------------------------------- offline
  check(
    'offline: the pages still never request anything off the local disk',
    offDiskRequests.length === 0,
    offDiskRequests.slice(0, 5).join(', ')
  );

  win.destroy();
}

app.whenReady().then(async () => {
  try {
    registerBackupIpc();
    // The real sync module, so the pill renders against real status rather than
    // a stub. Sign-in/sync channels are deliberately not wired: this test never
    // contacts Google, and the modules behind them are exercised directly.
    const syncModule = require('../src/sync');
    syncModule.refreshIdentity();
    ipcMain.handle('dd:sync-get-status', () => syncModule.getStatus());
    await run();
  } catch (err) {
    failures.push('  FAIL  smoke test threw — ' + (err && err.stack ? err.stack : err));
  }

  console.log('\nDaily Dashboard smoke test\n');
  notes.forEach((n) => console.log(n));
  failures.forEach((f) => console.log(f));
  console.log(`\n${notes.length} passed, ${failures.length} failed\n`);

  app.exit(failures.length ? 1 : 0);
});
