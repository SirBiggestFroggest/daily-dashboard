'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * The dashboard pages are plain web pages — they know nothing about Electron.
 * This is the only bridge they get: read their own saved state, hand it to the
 * main process for backup, and open the folder those backups live in.
 */
const FEATURES = require('./features.json');

// Every store this app has ever written, listed unconditionally and on purpose.
// An edition built without a feature still backs that feature's data up: all
// editions share one user-data folder, so a narrower build that snapshotted
// only its own keys would quietly replace a backup written by a wider one and
// drop the rest. Backing up a key that this edition cannot display costs one
// absent localStorage read; losing it costs the user their data.
const STORAGE_KEYS = [
  'dailyDashboard.v2',
  'dailyDashboard.personal.v1',
  'dailyDashboard.it.v1'
];

function snapshot() {
  const out = {};
  STORAGE_KEYS.forEach((key) => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) out[key] = raw;
    } catch (err) {
      /* storage can be unavailable; an incomplete snapshot beats no snapshot */
    }
  });
  return out;
}

function isEmpty(snap) {
  return Object.keys(snap).length === 0;
}

// Sync status arrives as a push from the main process; the overlay subscribes.
const statusListeners = new Set();
ipcRenderer.on('dd:sync-status', (_event, status) => {
  statusListeners.forEach((fn) => {
    try {
      fn(status);
    } catch (err) {
      console.error('[daily-dashboard] sync status listener failed:', err);
    }
  });
});

contextBridge.exposeInMainWorld('dailyDashboard', {
  isDesktopApp: true,
  snapshot,
  backupNow: () => ipcRenderer.invoke('dd:backup', snapshot()),
  openBackupsFolder: () => ipcRenderer.invoke('dd:open-backups'),
  paths: () => ipcRenderer.invoke('dd:paths'),
  exportTickets: !FEATURES.it ? undefined : (payload) => ipcRenderer.invoke('dd:export-tickets', payload),

  // Present only in builds compiled with Google sync. The pages check for it
  // before rendering the sync pill, so its absence is the whole switch.
  sync: !FEATURES.sync ? undefined : {
    status: () => ipcRenderer.invoke('dd:sync-get-status'),
    onStatus: (fn) => {
      if (typeof fn === 'function') statusListeners.add(fn);
      return () => statusListeners.delete(fn);
    },
    signIn: () => ipcRenderer.invoke('dd:sign-in'),
    signOut: () => ipcRenderer.invoke('dd:sign-out'),
    syncNow: () => ipcRenderer.invoke('dd:sync-now'),
    applyPending: () => ipcRenderer.invoke('dd:sync-apply-pending'),
    openSetup: () => ipcRenderer.invoke('dd:open-setup')
  }
});

// --------------------------------------------------------- automatic backup

const BACKUP_INTERVAL_MS = 5 * 60 * 1000;
let lastSerialized = '';

function backupIfChanged() {
  const snap = snapshot();
  if (isEmpty(snap)) return;
  const serialized = JSON.stringify(snap);
  if (serialized === lastSerialized) return;
  lastSerialized = serialized;
  ipcRenderer.invoke('dd:backup', snap).catch((err) => {
    console.error('[daily-dashboard] auto-backup failed:', err);
  });
}

window.addEventListener('DOMContentLoaded', () => {
  // Give the page a moment to hydrate its state before the first snapshot.
  setTimeout(backupIfChanged, 4000);
  setInterval(backupIfChanged, BACKUP_INTERVAL_MS);
});

// Leaving the page (navigating between Dashboard and Personal, closing, or
// reloading) is the moment most likely to lose unsaved work.
window.addEventListener('pagehide', backupIfChanged);
window.addEventListener('blur', backupIfChanged);
