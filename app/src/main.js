'use strict';

const { app, BrowserWindow, Menu, shell, dialog, nativeTheme, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { backupDir, ensureBackupDir, writeBackup, registerBackupIpc } = require('./backup');

// Which features this build was compiled with. A feature turned off here also
// has its modules left out of the package, so `no-sync` supplies the shapes
// main.js expects rather than scattering guards across every call site.
const FEATURES = require('./features.json');
const absent = FEATURES.sync ? null : require('./no-sync');
const config = FEATURES.sync ? require('./config') : absent.config;
const auth = FEATURES.sync ? require('./auth') : absent.auth;
const sync = FEATURES.sync ? require('./sync') : absent.sync;
const { registerTicketIpc } = FEATURES.it
  ? require('./tickets-export')
  : { registerTicketIpc: () => {} };

const RENDERER_DIR = path.join(__dirname, 'renderer');
const PAGES = {
  dashboard: 'Daily Dashboard v3.dc.html',
  personal: 'Personal v2.dc.html',
  ...(FEATURES.it ? { it: 'IT v1.dc.html' } : {})
};

const userDataDir = app.getPath('userData');
const windowStateFile = path.join(userDataDir, 'window-state.json');

// ------------------------------------------------------------ window bounds

const DEFAULT_BOUNDS = { width: 1360, height: 900 };

function loadWindowState() {
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(windowStateFile, 'utf8'));
  } catch (err) {
    /* first run, or the file was hand-edited into nonsense */
  }
  if (!saved || typeof saved !== 'object') return { ...DEFAULT_BOUNDS };

  const state = { ...DEFAULT_BOUNDS };
  ['x', 'y', 'width', 'height'].forEach((k) => {
    if (Number.isFinite(saved[k])) state[k] = Math.round(saved[k]);
  });
  state.width = Math.max(900, state.width);
  state.height = Math.max(640, state.height);
  state.maximized = !!saved.maximized;
  return state;
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.isMaximized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      windowStateFile,
      JSON.stringify({ ...bounds, maximized: win.isMaximized() }, null, 2),
      'utf8'
    );
  } catch (err) {
    console.error('[daily-dashboard] could not save window state:', err);
  }
}

// ------------------------------------------------------------------ window

/** @type {BrowserWindow | null} */
let mainWindow = null;

function pageFor(name) {
  return path.join(RENDERER_DIR, PAGES[name] || PAGES.dashboard);
}

function goTo(name) {
  if (mainWindow) mainWindow.loadFile(pageFor(name));
}

function createWindow() {
  const state = loadWindowState();

  mainWindow = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 900,
    minHeight: 640,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1b18' : '#eeeade',
    title: 'Daily Dashboard',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      // The pomodoro clock should keep painting while the window sits behind
      // something else, not freeze until you click back into it.
      backgroundThrottling: false
    }
  });

  if (state.maximized) mainWindow.maximize();

  const entry = pageFor('dashboard');
  if (!fs.existsSync(entry)) {
    dialog.showErrorBox(
      'Daily Dashboard',
      [
        'The dashboard pages are missing from this build.',
        '',
        `Expected: ${RENDERER_DIR}`,
        '',
        'Run "npm run prepare-renderer" in the app folder and start it again.'
      ].join('\n')
    );
    app.quit();
    return;
  }

  mainWindow.loadFile(entry);
  mainWindow.once('ready-to-show', () => mainWindow.show());

  // The pages put the running timer in document.title — keep it in the taskbar.
  mainWindow.on('page-title-updated', (event) => event.preventDefault());

  let saveTimer = null;
  const queueSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowState(mainWindow), 400);
  };
  mainWindow.on('resize', queueSave);
  mainWindow.on('move', queueSave);

  // Closing the window tears it down before `before-quit` can read it, so the
  // moment the user switches away is the reliable last chance to push. Throttled
  // so alt-tabbing does not hammer Drive.
  let lastBlurSync = 0;
  mainWindow.on('blur', () => {
    if (!auth.isSignedIn() || !config.isConfigured()) return;
    if (Date.now() - lastBlurSync < 30000) return;
    lastBlurSync = Date.now();
    sync.syncNow(mainWindow, { reason: 'blur' }).catch(() => {});
  });
  mainWindow.on('close', () => {
    clearTimeout(saveTimer);
    saveWindowState(mainWindow);
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Anything that is not one of our own local pages opens in the real browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  // Exports (backup .json, text archive, team share files) ask where to save.
  mainWindow.webContents.session.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({
      title: 'Save export',
      defaultPath: path.join(app.getPath('downloads'), item.getFilename())
    });
  });

  // Each page load gets the current sync status, and a sync shortly after, so
  // switching between Dashboard and Personal picks up the other device's work.
  mainWindow.webContents.on('did-finish-load', () => {
    pushSyncStatus();
    if (auth.isSignedIn() && config.isConfigured()) {
      setTimeout(() => sync.syncNow(mainWindow, { reason: 'page-load' }).catch(() => {}), 2500);
    }
  });
}

// ----------------------------------------------------------- setup window

/** @type {BrowserWindow | null} */
let setupWindow = null;

function openSetupWindow() {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.focus();
    return;
  }

  setupWindow = new BrowserWindow({
    parent: mainWindow || undefined,
    modal: false,
    width: 720,
    height: 860,
    minWidth: 560,
    minHeight: 600,
    title: 'Set up Google sync',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#211f1b' : '#eeeade',
    webPreferences: {
      preload: path.join(__dirname, 'setup-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  setupWindow.setMenu(null);
  setupWindow.loadFile(path.join(__dirname, 'setup.html'));
  setupWindow.on('closed', () => {
    setupWindow = null;
  });

  // The console link is the one thing here that should leave the app.
  setupWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function closeSetupWindow() {
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.close();
}

// ------------------------------------------------------------ sync plumbing

function pushSyncStatus() {
  const status = sync.getStatus();
  [mainWindow].forEach((win) => {
    if (win && !win.isDestroyed()) win.webContents.send('dd:sync-status', status);
  });
  rebuildMenuSoon();
}

let menuTimer = null;
function rebuildMenuSoon() {
  clearTimeout(menuTimer);
  menuTimer = setTimeout(buildMenu, 50);
}

/**
 * Asked only when a DIFFERENT Google account signs in on a computer that
 * already holds someone's tasks. Guessing here would quietly move one person's
 * data into another person's Drive, so the user decides.
 */
async function askAccountSwitch({ previousEmail, newEmail, summary }) {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: 'A different Google account',
    message: `This computer holds data that belongs to ${previousEmail}.`,
    detail: [
      `You are signing in as ${newEmail}.`,
      '',
      `On this computer right now: ${summary.detail}.`,
      '',
      `Move it across — that data becomes part of ${newEmail} and is uploaded to their Drive.`,
      '',
      `Start fresh — this computer loads ${newEmail}'s own data instead. The current data is backed up to disk first, and ${previousEmail}'s copy in Drive is not touched.`
    ].join('\n'),
    buttons: [`Move it to ${newEmail}`, 'Start fresh', 'Cancel'],
    defaultId: 1,
    cancelId: 2,
    noLink: true
  });
  return response === 0 ? 'move' : response === 1 ? 'fresh' : 'cancel';
}

async function doSignIn() {
  const cfg = config.load();
  if (!cfg) {
    openSetupWindow();
    return { ok: false, error: 'Google sync is not set up on this computer yet.' };
  }
  try {
    const bundle = await auth.signIn(cfg.clientId, cfg.clientSecret);
    sync.refreshIdentity();
    pushSyncStatus();

    if (mainWindow && !mainWindow.isDestroyed()) {
      // Settle whose data this is BEFORE the first sync, never after.
      const prepared = await sync.prepareForAccount(mainWindow, bundle, askAccountSwitch);
      if (!prepared.ok) {
        await doSignOut();
        return { ok: false, error: 'Sign-in cancelled — nothing was changed.' };
      }
      if (prepared.action === 'fresh' && prepared.backup && prepared.backup.ok) {
        showInfo(
          'Daily Dashboard',
          'Starting fresh on this computer.',
          'The previous data was backed up first:\n\n' + prepared.backup.folder
        );
      }
      sync.syncNow(mainWindow, { reason: 'sign-in' }).catch(() => {});
    }

    sync.startAutoSync(() => mainWindow);
    return { ok: true, email: bundle.email };
  } catch (err) {
    sync.refreshIdentity();
    pushSyncStatus();
    return { ok: false, error: err.message || String(err) };
  }
}

async function doSignOut() {
  const cfg = config.load() || {};
  await auth.signOut(cfg.clientId, cfg.clientSecret);
  // Local sync bookkeeping goes too, so signing back in re-merges from scratch
  // rather than trusting stamps from a session that is over.
  sync.resetLocalSyncState();
  sync.stopAutoSync();
  sync.refreshIdentity();
  pushSyncStatus();
  return { ok: true };
}

// ------------------------------------------------------------------- menu

async function backupNowFromMenu() {
  if (!mainWindow) return;
  const snapshot = await mainWindow.webContents
    .executeJavaScript('window.dailyDashboard && window.dailyDashboard.snapshot()')
    .catch(() => null);

  const result = writeBackup(snapshot);
  dialog.showMessageBox(mainWindow, {
    type: result.ok ? 'info' : 'warning',
    title: 'Daily Dashboard',
    message: result.ok ? 'Backup saved.' : 'Nothing was backed up.',
    detail: result.ok ? backupDir : String(result.reason || 'Unknown error.'),
    buttons: ['OK']
  });
}

function showInfo(title, message, detail) {
  if (!mainWindow) return;
  dialog.showMessageBox(mainWindow, { type: 'info', title, message, detail, buttons: ['OK'] });
}

function buildAccountMenu() {
  const status = sync.getStatus();
  const submenu = [];

  if (!status.configured) {
    submenu.push(
      { label: 'Sync across devices is not set up', enabled: false },
      { type: 'separator' },
      { label: 'Set up Google sync…', click: openSetupWindow }
    );
    return { label: '&Account', submenu };
  }

  if (!status.signedIn) {
    submenu.push(
      { label: 'Not signed in', enabled: false },
      { type: 'separator' },
      { label: 'Sign in with Google…', click: () => doSignIn() },
      { label: 'Change the Client ID…', click: openSetupWindow }
    );
    return { label: '&Account', submenu };
  }

  submenu.push(
    { label: `Signed in as ${status.email || 'your Google account'}`, enabled: false },
    {
      label: status.lastSyncAt
        ? `Last synced ${new Date(status.lastSyncAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
        : 'Not synced yet',
      enabled: false
    },
    { type: 'separator' },
    {
      // Not Ctrl+R: that is Reload. And not `force`, because pulling changes
      // means reloading the page, which would stop a running pomodoro. Anything
      // that arrives waits behind the "Refresh" action instead.
      label: 'Sync now',
      accelerator: 'CmdOrCtrl+Shift+S',
      click: () => mainWindow && sync.syncNow(mainWindow, { reason: 'manual' })
    }
  );

  if (status.pendingApply) {
    submenu.push({
      label: 'Apply changes from another device',
      click: () => mainWindow && sync.applyPending(mainWindow)
    });
  }

  submenu.push(
    { type: 'separator' },
    { label: 'Sign out', click: () => confirmSignOut() },
    { label: 'Stop syncing and delete the cloud copy…', click: () => confirmRemoveCloud() },
    { type: 'separator' },
    { label: 'Change the Client ID…', click: openSetupWindow },
    {
      label: 'What gets synced?',
      click: () =>
        showInfo(
          'What gets synced',
          'Everything, to a hidden folder in your own Google Drive.',
          [
            'Synced:',
            '  - tasks, estimates, reminders, comments and history',
            '  - the brain dump',
            '  - the Personal page: mood, sleep, food, plans and notes',
            '  - theme, font, layout and timer settings',
            '',
            'It is stored in Drive\'s "application data" folder, which is hidden',
            'from your normal Drive and readable only by this app. This app has',
            'no access to any of your other files, and none to your email.',
            '',
            'Rows are merged one by one, so two devices editing different things',
            'both keep their work. Editing the same row on two devices keeps the',
            'later edit.'
          ].join('\n')
        )
    },
    {
      label: 'Can several people use this?',
      click: () =>
        showInfo('Several people', 'Yes — each with their own private sync.', [
          'Everyone signs in with their own Google account. Each account gets',
          'its own hidden folder, so no one can see anyone else\'s tasks. One',
          'Client ID covers any number of people; you do not need one each.',
          '',
          'On one computer, data is kept per Windows user account, so separate',
          'Windows logins are already fully separate — including the saved',
          'sign-ins, which Windows encrypts per user.',
          '',
          'If two Google accounts share ONE Windows login, this app asks what to',
          'do the first time the second account signs in: move the existing data',
          'across, or start fresh (the existing data is backed up first either',
          'way). It never moves anything between accounts on its own.'
        ].join('\n'))
    }
  );

  return { label: '&Account', submenu };
}

async function confirmSignOut() {
  if (!mainWindow) return;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: 'Sign out',
    message: 'Sign out of Google?',
    detail:
      'Your tasks stay on this computer, and the copy in your Google Drive is left alone. ' +
      'Signing back in merges the two again.',
    buttons: ['Sign out', 'Cancel'],
    defaultId: 0,
    cancelId: 1
  });
  if (response === 0) await doSignOut();
}

async function confirmRemoveCloud() {
  if (!mainWindow) return;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Delete the cloud copy',
    message: 'Delete the synced copy from Google Drive?',
    detail:
      'This removes the hidden file this app keeps in your Drive, and signs you out.\n\n' +
      'The tasks on THIS computer are not touched. Any other computer you have ' +
      'installed this on keeps its own copy too, and would re-upload it the next ' +
      'time it syncs.',
    buttons: ['Delete cloud copy', 'Cancel'],
    defaultId: 1,
    cancelId: 1
  });
  if (response !== 0) return;

  try {
    const result = await sync.removeCloudCopy();
    await doSignOut();
    showInfo(
      'Daily Dashboard',
      result.removed ? 'The cloud copy was deleted.' : 'There was no cloud copy to delete.',
      'You have been signed out. Everything on this computer is unchanged.'
    );
  } catch (err) {
    dialog.showErrorBox('Daily Dashboard', 'Could not delete the cloud copy:\n\n' + (err.message || err));
  }
}

function buildMenu() {
  const template = [
    {
      label: '&File',
      submenu: [
        { label: 'Dashboard', accelerator: 'CmdOrCtrl+1', click: () => goTo('dashboard') },
        { label: 'Personal', accelerator: 'CmdOrCtrl+2', click: () => goTo('personal') },
        ...(FEATURES.it
          ? [{ label: 'IT tickets', accelerator: 'CmdOrCtrl+3', click: () => goTo('it') }]
          : []),
        { type: 'separator' },
        { label: 'Back up my data now', accelerator: 'CmdOrCtrl+S', click: backupNowFromMenu },
        {
          label: 'Open backups folder',
          click: () => {
            ensureBackupDir();
            shell.openPath(backupDir);
          }
        },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Daily Dashboard' }
      ]
    },
    ...(FEATURES.sync ? [buildAccountMenu()] : []),
    {
      label: '&Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: '&View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    {
      label: '&Help',
      submenu: [
        {
          label: 'Keyboard shortcuts',
          click: () =>
            showInfo(
              'Keyboard shortcuts',
              'Dashboard shortcuts',
              [
                'Space   start / pause the timer',
                'N       jump to the new-task box',
                'B       jump to the brain dump',
                'F       focus mode on / off',
                'P       month planner on / off',
                'H       history on / off',
                'E       export the text archive',
                ',       appearance & layout settings',
                'Esc     leave focus mode or the current field',
                '',
                'Ctrl+1  dashboard    Ctrl+2  personal    Ctrl+3  IT tickets',
                '',
                'On the IT page:',
                'N       log a new ticket',
                'E       export every ticket to Excel',
                '',
                'Ctrl+S        back up my data now',
                'Ctrl+Shift+S  sync with Google now'
              ].join('\n')
            )
        },
        {
          label: 'Where my data lives',
          click: () =>
            showInfo('Where my data lives', 'Everything stays on this computer.', [
              'Tasks, notes and settings are stored in:',
              userDataDir,
              '',
              'Daily automatic backups are written to:',
              backupDir,
              '',
              'Uninstalling the app does not delete either folder.'
            ].join('\n'))
        },
        { type: 'separator' },
        { label: `Version ${app.getVersion()}`, enabled: false }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// -------------------------------------------------------------------- ipc

function registerSyncIpc() {
  ipcMain.handle('dd:sync-get-status', () => sync.getStatus());
  ipcMain.handle('dd:sign-in', () => doSignIn());
  ipcMain.handle('dd:sign-out', () => doSignOut());
  ipcMain.handle('dd:sync-now', () => (mainWindow ? sync.syncNow(mainWindow, { reason: 'manual' }) : { ok: false }));
  ipcMain.handle('dd:sync-apply-pending', () => (mainWindow ? sync.applyPending(mainWindow) : { ok: false }));
  ipcMain.handle('dd:open-setup', () => openSetupWindow());
  ipcMain.handle('dd:close-setup', () => closeSetupWindow());

  ipcMain.handle('dd:config-get', () => {
    const cfg = config.load();
    return cfg ? { clientId: cfg.clientId, clientSecret: cfg.clientSecret, source: cfg.source } : null;
  });
  ipcMain.handle('dd:config-save', (_event, values) => {
    try {
      const saved = config.save(values || {});
      sync.refreshIdentity();
      pushSyncStatus();
      return { ok: true, clientId: saved.clientId };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
}

// ------------------------------------------------------------------- boot

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.eliotspencer.dailydashboard');
    ensureBackupDir();
    registerBackupIpc();
    if (FEATURES.sync) {
      registerSyncIpc();
      sync.onStatus((status) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dd:sync-status', status);
        rebuildMenuSoon();
      });
      sync.refreshIdentity();
    }
    registerTicketIpc(() => mainWindow);

    buildMenu();
    createWindow();

    if (auth.isSignedIn() && config.isConfigured()) sync.startAutoSync(() => mainWindow);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // One last push before we go, so work done in the final minutes is not
  // stranded on this machine.
  let quitSyncDone = false;
  app.on('before-quit', (event) => {
    if (quitSyncDone || !mainWindow || mainWindow.isDestroyed()) return;
    if (!auth.isSignedIn() || !config.isConfigured()) return;
    event.preventDefault();
    quitSyncDone = true;
    sync.stopAutoSync();
    const bail = setTimeout(() => app.quit(), 6000);
    sync
      .syncNow(mainWindow, { reason: 'quit' })
      .catch(() => {})
      .finally(() => {
        clearTimeout(bail);
        app.quit();
      });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
