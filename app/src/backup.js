'use strict';

/**
 * Automatic on-disk backups of whatever the two pages keep in localStorage.
 * Shared by the app (src/main.js) and the smoke test, so the test exercises
 * the same code path the app uses.
 */

const { app, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const BACKUP_KEEP_DAYS = 30;

const backupDir = path.join(app.getPath('userData'), 'backups');

function ensureBackupDir() {
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    return true;
  } catch (err) {
    console.error('[daily-dashboard] could not create', backupDir, err);
    return false;
  }
}

function dayStamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function pruneOldBackups() {
  try {
    const dated = fs
      .readdirSync(backupDir)
      .filter((f) => /^backup-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    dated.slice(0, Math.max(0, dated.length - BACKUP_KEEP_DAYS)).forEach((f) => {
      try {
        fs.unlinkSync(path.join(backupDir, f));
      } catch (err) {
        /* a file we cannot remove is not worth failing the backup over */
      }
    });
  } catch (err) {
    /* folder may not exist yet */
  }
}

/**
 * Keeps one file per day (rewritten through the day) plus `latest.json`, so a
 * bad edit today never costs more than today, and a month of days stays around.
 */
function writeBackup(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Object.keys(snapshot).length === 0) {
    return { ok: false, reason: 'nothing to back up yet' };
  }
  if (!ensureBackupDir()) return { ok: false, reason: 'could not create the backups folder' };

  const payload = JSON.stringify(
    {
      app: 'dailyDashboard',
      kind: 'auto-backup',
      version: 1,
      savedAt: new Date().toISOString(),
      data: snapshot
    },
    null,
    2
  );

  try {
    fs.writeFileSync(path.join(backupDir, `backup-${dayStamp(new Date())}.json`), payload, 'utf8');
    fs.writeFileSync(path.join(backupDir, 'latest.json'), payload, 'utf8');
  } catch (err) {
    console.error('[daily-dashboard] backup failed:', err);
    return { ok: false, reason: String((err && err.message) || err) };
  }

  pruneOldBackups();
  return { ok: true, folder: backupDir };
}

/** Wires the channels src/preload.js talks to. Safe to call once per process. */
function registerBackupIpc() {
  ipcMain.handle('dd:backup', (_event, snapshot) => writeBackup(snapshot));
  ipcMain.handle('dd:open-backups', () => {
    ensureBackupDir();
    return shell.openPath(backupDir);
  });
  ipcMain.handle('dd:paths', () => ({ userDataDir: app.getPath('userData'), backupDir }));
}

module.exports = { backupDir, ensureBackupDir, writeBackup, registerBackupIpc };
