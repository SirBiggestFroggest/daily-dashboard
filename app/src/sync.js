'use strict';

/**
 * Sync orchestration: read what the pages have, merge it with what the account
 * has, write the result to both.
 *
 * Two rules shape everything here:
 *
 *   1. Never interrupt the user. A running pomodoro or a half-typed task is
 *      more important than being instantly up to date, so incoming changes wait
 *      for a safe moment rather than reloading the page underneath them.
 *   2. Never lose data. Merging is additive by default; the only thing that
 *      removes a row is an explicit tombstone that is newer than any edit.
 */

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const merge = require('./merge');
const auth = require('./auth');
const drive = require('./drive');
const config = require('./config');
const policy = require('./account-policy');
const { writeBackup } = require('./backup');

const META_FILE = () => path.join(app.getPath('userData'), 'sync-meta.json');
const PAYLOAD_VERSION = 1;
const AUTO_SYNC_MS = 2 * 60 * 1000;

// ------------------------------------------------------------- local sidecar

function loadMeta() {
  try {
    const parsed = JSON.parse(fs.readFileSync(META_FILE(), 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (err) {
    /* first run */
  }
  return { deviceId: null, account: null, accountEmail: null, stores: {}, lastSyncAt: null, remoteFileId: null };
}

function saveMeta(meta) {
  try {
    fs.writeFileSync(META_FILE(), JSON.stringify(meta, null, 2), 'utf8');
  } catch (err) {
    console.error('[daily-dashboard] could not save sync metadata:', err);
  }
}

function deviceId(meta) {
  if (!meta.deviceId) {
    meta.deviceId = crypto.randomUUID();
    saveMeta(meta);
  }
  return meta.deviceId;
}

function storeMetas(meta) {
  const out = {};
  merge.storeKeys().forEach((key) => {
    out[key] = meta.stores[key] || merge.emptyMeta();
  });
  return out;
}

// -------------------------------------------------------------- the page side

/** Pulls the raw localStorage blobs out of the focused window and parses them. */
async function readLocalStates(win) {
  const raw = await win.webContents
    .executeJavaScript('window.dailyDashboard && window.dailyDashboard.snapshot()')
    .catch(() => null);

  const states = {};
  merge.storeKeys().forEach((key) => {
    const text = raw && raw[key];
    if (!text) return;
    try {
      states[key] = JSON.parse(text);
    } catch (err) {
      console.warn('[daily-dashboard] local state for', key, 'is not valid JSON; ignoring it this round.');
    }
  });
  return states;
}

/**
 * Is it safe to swap the page's state out from under it right now?
 * The timer writes "12:34 · focus" into document.title only while running.
 */
async function isSafeToApply(win) {
  try {
    return await win.webContents.executeJavaScript(`(() => {
      const running = /\\d+:\\d\\d\\s*\\u00b7/.test(document.title);
      const el = document.activeElement;
      const typing = !!(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value);
      const modal = !!document.querySelector('input[type="password"]');
      return !running && !typing && !modal;
    })()`);
  } catch (err) {
    return false;
  }
}

/** Writes merged state into localStorage and reloads so the pages re-read it. */
async function applyStates(win, states) {
  const payload = {};
  Object.keys(states).forEach((key) => {
    payload[key] = JSON.stringify(states[key]);
  });
  await win.webContents.executeJavaScript(`(() => {
    const data = ${JSON.stringify(JSON.stringify(payload))};
    const parsed = JSON.parse(data);
    Object.keys(parsed).forEach(k => { try { localStorage.setItem(k, parsed[k]); } catch (e) {} });
    return true;
  })()`);
  win.webContents.reload();
}

// ------------------------------------------------------------------- status

const status = {
  configured: false,
  signedIn: false,
  email: null,
  name: null,
  state: 'idle', // idle | syncing | error | pending-refresh
  message: '',
  lastSyncAt: null,
  pendingApply: false
};

let broadcast = () => {};
let pendingStates = null;
let inFlight = false;
let autoTimer = null;

function setStatus(patch) {
  Object.assign(status, patch);
  broadcast({ ...status });
}

function refreshIdentity() {
  const cfg = config.load();
  const identity = auth.storedIdentity();
  const meta = loadMeta();
  setStatus({
    configured: !!cfg,
    signedIn: auth.isSignedIn(),
    email: identity ? identity.email : null,
    name: identity ? identity.name : null,
    lastSyncAt: meta.lastSyncAt || null
  });
}

function getStatus() {
  return { ...status };
}

// --------------------------------------------------------------------- sync

/**
 * One full round trip. `reason` is only used for the message the user sees.
 */
async function syncNow(win, { reason = 'auto', force = false } = {}) {
  if (inFlight) return { ok: false, skipped: 'a sync is already running' };

  const cfg = config.load();
  if (!cfg) {
    setStatus({ configured: false, state: 'idle', message: 'Google sign-in is not set up yet.' });
    return { ok: false, reason: 'not-configured' };
  }
  if (!auth.isSignedIn()) {
    setStatus({ configured: true, signedIn: false, state: 'idle', message: 'Not signed in.' });
    return { ok: false, reason: 'signed-out' };
  }
  if (!win || win.isDestroyed()) return { ok: false, reason: 'no-window' };

  inFlight = true;
  setStatus({ state: 'syncing', message: 'Syncing...' });

  try {
    const meta = loadMeta();
    const myDeviceId = deviceId(meta);
    const now = Date.now();

    // 1. What do we have locally, and what changed since last time?
    const localStates = await readLocalStates(win);
    const localMetas = storeMetas(meta);
    merge.storeKeys().forEach((key) => {
      localMetas[key] = merge.stampLocalChanges(key, localStates[key], localMetas[key], now);
    });

    // 2. What does the account have?
    const token = await auth.getAccessToken(cfg.clientId, cfg.clientSecret);
    if (!token) throw new Error('Could not get a Google access token. Sign out and sign in again.');

    const file = await drive.findStateFile(token);
    let remote = { states: {}, metas: {}, deviceId: 'cloud' };
    if (file) {
      try {
        const body = await drive.readState(token, file.id);
        if (body && body.states) {
          remote = { states: body.states, metas: body.metas || {}, deviceId: body.deviceId || 'cloud' };
        }
      } catch (err) {
        if (!err.corrupt) throw err;
        console.warn('[daily-dashboard] remote file unreadable; treating the account as empty and overwriting it.');
      }
    }

    // 3. Merge.
    const merged = merge.mergeAll({
      localStates,
      localMetas,
      remoteStates: remote.states,
      remoteMetas: remote.metas,
      localDeviceId: myDeviceId,
      remoteDeviceId: remote.deviceId
    });

    const mergedMetas = merge.pruneMetas(merge.reshadow(merged.states, merged.metas), now);

    // 4. Push, but only when we actually have something new for the account.
    const remoteChanged = merged.pushed > 0 || !file;
    let fileId = file ? file.id : null;
    if (remoteChanged) {
      const saved = await drive.writeState(token, fileId, {
        version: PAYLOAD_VERSION,
        app: 'dailyDashboard',
        deviceId: myDeviceId,
        savedAt: new Date().toISOString(),
        states: merged.states,
        metas: stripShadows(mergedMetas)
      });
      fileId = saved.id || fileId;
    }

    // 5. Record where we got to before touching the page, so a crash mid-apply
    //    cannot make us re-download and re-merge the same thing forever.
    meta.stores = mergedMetas;
    meta.lastSyncAt = now;
    meta.remoteFileId = fileId;
    saveMeta(meta);

    // 6. Pull into the page if the merge changed anything we are showing.
    let applied = false;
    if (merged.pulled > 0) {
      if (force || (await isSafeToApply(win))) {
        await applyStates(win, merged.states);
        applied = true;
        pendingStates = null;
      } else {
        pendingStates = merged.states;
      }
    }

    setStatus({
      configured: true,
      signedIn: true,
      state: pendingStates ? 'pending-refresh' : 'idle',
      lastSyncAt: now,
      pendingApply: !!pendingStates,
      message: pendingStates
        ? 'Changes from another device are ready - click to refresh.'
        : describeResult(merged)
    });

    return { ok: true, pulled: merged.pulled, pushed: merged.pushed, applied, pending: !!pendingStates };
  } catch (err) {
    console.error('[daily-dashboard] sync failed:', err);
    setStatus({ state: 'error', message: err.message || String(err) });
    return { ok: false, error: err.message || String(err) };
  } finally {
    inFlight = false;
  }
}

function describeResult(merged) {
  if (merged.pulled === 0 && merged.pushed === 0) return 'Up to date.';
  const bits = [];
  if (merged.pushed) bits.push(`sent ${merged.pushed}`);
  if (merged.pulled) bits.push(`received ${merged.pulled}`);
  return 'Synced - ' + bits.join(', ');
}

/** The cloud copy does not need our local shadows; they are per-device. */
function stripShadows(metas) {
  const out = {};
  Object.keys(metas).forEach((key) => {
    out[key] = { stamps: metas[key].stamps || {}, deleted: metas[key].deleted || {} };
  });
  return out;
}

// --------------------------------------------------- signing in as somebody

function reloadAndWait(win) {
  return new Promise((resolve) => {
    const done = setTimeout(resolve, 8000);
    win.webContents.once('did-finish-load', () => {
      clearTimeout(done);
      // Give the pages a beat to rehydrate from the storage we just changed.
      setTimeout(resolve, 900);
    });
    win.webContents.reload();
  });
}

/** Empties the two stores the pages own, then reloads so they re-read them. */
async function clearLocalStores(win) {
  await win.webContents.executeJavaScript(`(() => {
    ${JSON.stringify(merge.storeKeys())}.forEach(k => {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    return true;
  })()`);
  await reloadAndWait(win);
}

/**
 * Called straight after a successful sign-in, before any syncing happens.
 *
 * `ask` is supplied by the caller (the main process shows the dialog) and
 * returns 'move', 'fresh' or 'cancel'. Keeping it out of here means this file
 * stays testable and the wording lives next to the rest of the UI.
 */
async function prepareForAccount(win, account, ask) {
  const meta = loadMeta();
  const previous = meta.account || null;
  const incoming = (account && account.accountId) || null;

  const states = await readLocalStates(win);
  const summary = policy.summariseLocalData(states);
  const decision = policy.decideAccountSwitch({
    previousAccount: previous,
    newAccount: incoming,
    hasLocalData: summary.hasData
  });

  const claim = (extra = {}) => {
    const current = loadMeta();
    saveMeta({
      ...current,
      account: incoming || current.account || null,
      accountEmail: (account && account.email) || current.accountEmail || null,
      ...extra
    });
  };
  const freshBookkeeping = { stores: {}, lastSyncAt: null, remoteFileId: null };

  if (decision === 'proceed' || decision === 'claim') {
    claim();
    return { ok: true, action: decision };
  }

  if (decision === 'switch') {
    // Different account, but there is nothing here to lose.
    claim(freshBookkeeping);
    return { ok: true, action: 'switch' };
  }

  // A different account, and this computer holds real data. Ask.
  const choice = await ask({
    previousEmail: meta.accountEmail || 'a different Google account',
    newEmail: (account && account.email) || 'this account',
    summary
  });

  if (choice === 'cancel') return { ok: false, action: 'cancel' };

  if (choice === 'fresh') {
    // Back the data up before removing it. This is the only place the app
    // deletes the user's content, so it does not happen without a copy on disk.
    const snapshot = {};
    Object.keys(states).forEach((key) => {
      snapshot[key] = JSON.stringify(states[key]);
    });
    const backup = writeBackup(snapshot);
    await clearLocalStores(win);
    claim(freshBookkeeping);
    return { ok: true, action: 'fresh', backup };
  }

  // 'move': keep everything, wipe the bookkeeping so all of it uploads fresh.
  claim(freshBookkeeping);
  return { ok: true, action: 'move' };
}

/** Applies changes that were held back because the moment was not right. */
async function applyPending(win) {
  if (!pendingStates || !win || win.isDestroyed()) return { ok: false };
  const states = pendingStates;
  pendingStates = null;
  await applyStates(win, states);
  setStatus({ state: 'idle', pendingApply: false, message: 'Up to date.' });
  return { ok: true };
}

// ----------------------------------------------------------------- lifecycle

function startAutoSync(getWindow) {
  stopAutoSync();
  autoTimer = setInterval(() => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    if (!auth.isSignedIn() || !config.isConfigured()) return;
    syncNow(win, { reason: 'auto' }).catch(() => {});
  }, AUTO_SYNC_MS);
}

function stopAutoSync() {
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = null;
}

/**
 * Forgets the per-sync bookkeeping without touching the user's actual data, so
 * signing back in re-merges from scratch instead of trusting stamps from a
 * session that is over.
 *
 * `account` deliberately survives: it is the record of WHOSE data is sitting on
 * this computer, and that question outlives any one sign-in. Losing it is what
 * would let one person's tasks drift into another person's Drive.
 */
function resetLocalSyncState() {
  const meta = loadMeta();
  saveMeta({
    deviceId: meta.deviceId || null,
    account: meta.account || null,
    accountEmail: meta.accountEmail || null,
    stores: {},
    lastSyncAt: null,
    remoteFileId: null
  });
  pendingStates = null;
}

function recordedAccount() {
  const meta = loadMeta();
  return { account: meta.account || null, email: meta.accountEmail || null };
}

async function removeCloudCopy() {
  const cfg = config.load();
  if (!cfg || !auth.isSignedIn()) return { ok: false, reason: 'not signed in' };
  const token = await auth.getAccessToken(cfg.clientId, cfg.clientSecret);
  const file = await drive.findStateFile(token);
  if (!file) return { ok: true, removed: false };
  await drive.deleteState(token, file.id);
  resetLocalSyncState();
  return { ok: true, removed: true };
}

function onStatus(fn) {
  broadcast = fn;
}

module.exports = {
  AUTO_SYNC_MS,
  syncNow,
  applyPending,
  prepareForAccount,
  recordedAccount,
  startAutoSync,
  stopAutoSync,
  resetLocalSyncState,
  removeCloudCopy,
  refreshIdentity,
  getStatus,
  onStatus,
  hasPending: () => !!pendingStates
};
