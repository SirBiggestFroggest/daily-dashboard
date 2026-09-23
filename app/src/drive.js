'use strict';

/**
 * A minimal Google Drive client, scoped to `appDataFolder`.
 *
 * appDataFolder is a hidden per-user folder that only this app can see. It does
 * not appear in the user's Drive, does not count against a shared folder, and
 * the `drive.appdata` scope grants no access whatsoever to their own files.
 * We keep exactly one file in it.
 */

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

const STATE_FILE_NAME = 'daily-dashboard-state.json';

async function call(accessToken, url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { authorization: 'Bearer ' + accessToken, ...(options.headers || {}) }
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let parsed = {};
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      /* not JSON */
    }
    const reason = (parsed.error && parsed.error.message) || text.slice(0, 200) || res.statusText;
    const err = new Error(describe(res.status, reason));
    err.status = res.status;
    throw err;
  }
  return res;
}

function describe(status, reason) {
  if (status === 401) return 'Google rejected the saved sign-in. Sign out and sign in again.';
  if (status === 403 && /insufficient|scope/i.test(reason)) {
    return 'This sign-in is missing the Drive app-data permission. Sign out and sign in again, and accept the permission Google asks for.';
  }
  if (status === 403 && /rate|quota/i.test(reason)) {
    return 'Google is rate-limiting this app. Sync will retry on its own shortly.';
  }
  if (status === 404) return 'The synced file is no longer in the account.';
  if (status >= 500) return 'Google Drive is having trouble right now. Sync will retry on its own.';
  return 'Google Drive said: ' + reason;
}

/** Finds our one file in appDataFolder, or null the first time. */
async function findStateFile(accessToken) {
  const url =
    FILES +
    '?' +
    new URLSearchParams({
      spaces: 'appDataFolder',
      q: `name = '${STATE_FILE_NAME}' and trashed = false`,
      fields: 'files(id,name,modifiedTime,size)',
      pageSize: '10'
    }).toString();

  const res = await call(accessToken, url);
  const body = await res.json();
  const files = body.files || [];
  return files.length ? files[0] : null;
}

async function readState(accessToken, fileId) {
  const res = await call(accessToken, `${FILES}/${fileId}?alt=media`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    // Somebody's sync was interrupted mid-write, or the file was tampered with.
    // Treat it as "no remote data" rather than refusing to ever sync again.
    const error = new Error('The synced file in Google Drive is not readable JSON.');
    error.corrupt = true;
    throw error;
  }
}

/** Creates or replaces the file in one multipart request. */
async function writeState(accessToken, fileId, payload) {
  const boundary = 'ddb' + Math.random().toString(36).slice(2);
  const metadata = fileId
    ? { name: STATE_FILE_NAME }
    : { name: STATE_FILE_NAME, parents: ['appDataFolder'] };

  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata) +
    `\r\n--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(payload) +
    `\r\n--${boundary}--\r\n`;

  const url = fileId
    ? `${UPLOAD}/${fileId}?uploadType=multipart&fields=id,modifiedTime`
    : `${UPLOAD}?uploadType=multipart&fields=id,modifiedTime`;

  const res = await call(accessToken, url, {
    method: fileId ? 'PATCH' : 'POST',
    headers: { 'content-type': `multipart/related; boundary=${boundary}` },
    body
  });
  return res.json();
}

/** Removes the synced file. Used by "Stop syncing and remove cloud copy". */
async function deleteState(accessToken, fileId) {
  await call(accessToken, `${FILES}/${fileId}`, { method: 'DELETE' });
}

module.exports = { STATE_FILE_NAME, findStateFile, readState, writeState, deleteState };
