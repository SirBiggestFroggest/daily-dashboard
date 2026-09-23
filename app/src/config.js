'use strict';

/**
 * Where the Google OAuth Client ID comes from.
 *
 * A Client ID has to be created in a Google Cloud project by whoever owns the
 * app — it cannot be generated from inside the app. So it is read, in order,
 * from:
 *
 *   1. `google-oauth.json` next to the app's data (what the setup window writes)
 *   2. the DAILY_DASHBOARD_CLIENT_ID / _SECRET environment variables
 *   3. `google-oauth.json` bundled into the build, if one was baked in
 *
 * Nothing here is a secret in the usual sense: Google's own documentation says
 * installed apps cannot keep a client secret confidential, which is exactly why
 * the sign-in flow uses PKCE.
 */

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const USER_CONFIG = () => path.join(app.getPath('userData'), 'google-oauth.json');
const BUNDLED_CONFIG = path.join(__dirname, 'google-oauth.json');

function readJson(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    return null;
  }
}

/**
 * Accepts either the bare fields or the `client_secret_*.json` file Google's
 * console hands you, so the user can paste whichever they have.
 */
function normalise(raw) {
  if (!raw) return null;
  const nested = raw.installed || raw.web || raw;
  const clientId = nested.client_id || nested.clientId || null;
  const clientSecret = nested.client_secret || nested.clientSecret || null;
  if (!clientId) return null;
  return { clientId: String(clientId).trim(), clientSecret: clientSecret ? String(clientSecret).trim() : null };
}

function load() {
  const fromUser = normalise(readJson(USER_CONFIG()));
  if (fromUser) return { ...fromUser, source: 'your setup' };

  if (process.env.DAILY_DASHBOARD_CLIENT_ID) {
    return {
      clientId: process.env.DAILY_DASHBOARD_CLIENT_ID.trim(),
      clientSecret: (process.env.DAILY_DASHBOARD_CLIENT_SECRET || '').trim() || null,
      source: 'environment'
    };
  }

  const bundled = normalise(readJson(BUNDLED_CONFIG));
  if (bundled) return { ...bundled, source: 'bundled with the app' };

  return null;
}

function save({ clientId, clientSecret }) {
  const id = String(clientId || '').trim();
  if (!id) throw new Error('Paste the Client ID first.');
  if (!/\.apps\.googleusercontent\.com$/.test(id)) {
    throw new Error('That does not look like a Google Client ID — it should end in ".apps.googleusercontent.com".');
  }
  fs.mkdirSync(path.dirname(USER_CONFIG()), { recursive: true });
  fs.writeFileSync(
    USER_CONFIG(),
    JSON.stringify({ client_id: id, client_secret: String(clientSecret || '').trim() || null }, null, 2),
    'utf8'
  );
  return load();
}

function clear() {
  try {
    fs.rmSync(USER_CONFIG(), { force: true });
  } catch (err) {
    /* nothing useful to do */
  }
}

function isConfigured() {
  return !!load();
}

module.exports = { load, save, clear, isConfigured, configPath: USER_CONFIG };
