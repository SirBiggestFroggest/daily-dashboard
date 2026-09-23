'use strict';

/**
 * "Sign in with Google" for a desktop app.
 *
 * Uses the loopback-IP flow with PKCE, which is what Google documents as the
 * recommended mechanism for Windows/macOS/Linux desktop apps (the old
 * copy-paste "oob" flow is no longer supported). The browser that authenticates
 * you is your own real browser, not a window inside this app, so you are typing
 * your password into Google's actual site with its actual address bar.
 *
 * Scopes requested:
 *   openid, userinfo.email, userinfo.profile  - so we can show whose account it is
 *   drive.appdata                             - a private per-app folder in Drive
 *
 * `drive.appdata` is a NON-SENSITIVE scope: it can only see a hidden folder
 * this app creates, never the user's own files, and it needs no Google review.
 */

const { shell, safeStorage, app } = require('electron');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';

const SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive.appdata'
];

const TOKEN_FILE = () => path.join(app.getPath('userData'), 'account.dat');
const LEGIBLE_FILE = () => path.join(app.getPath('userData'), 'account.json');

// --------------------------------------------------------------- token store

/**
 * Refresh tokens are long-lived credentials, so they go through Electron's
 * safeStorage, which on Windows is backed by DPAPI and tied to the Windows
 * account. If the OS refuses to encrypt we store nothing rather than writing a
 * bearer token to disk in the clear, and the user signs in again next launch.
 */
function saveTokens(tokens) {
  const payload = JSON.stringify(tokens);
  try {
    if (!safeStorage.isEncryptionAvailable()) {
      console.warn('[daily-dashboard] OS encryption unavailable; not storing the refresh token.');
      return false;
    }
    fs.writeFileSync(TOKEN_FILE(), safeStorage.encryptString(payload));
    // A plain-text companion holding only non-secret facts, so the app can show
    // "signed in as ..." without decrypting anything.
    fs.writeFileSync(
      LEGIBLE_FILE(),
      JSON.stringify(
        {
          accountId: tokens.accountId || null,
          email: tokens.email || null,
          name: tokens.name || null,
          signedInAt: tokens.signedInAt || null
        },
        null,
        2
      ),
      'utf8'
    );
    return true;
  } catch (err) {
    console.error('[daily-dashboard] could not save credentials:', err);
    return false;
  }
}

function loadTokens() {
  try {
    if (!fs.existsSync(TOKEN_FILE())) return null;
    if (!safeStorage.isEncryptionAvailable()) return null;
    return JSON.parse(safeStorage.decryptString(fs.readFileSync(TOKEN_FILE())));
  } catch (err) {
    console.error('[daily-dashboard] stored credentials unreadable; signing out:', err.message);
    return null;
  }
}

function clearTokens() {
  [TOKEN_FILE(), LEGIBLE_FILE()].forEach((f) => {
    try {
      fs.rmSync(f, { force: true });
    } catch (err) {
      /* nothing useful to do */
    }
  });
}

function storedIdentity() {
  try {
    return JSON.parse(fs.readFileSync(LEGIBLE_FILE(), 'utf8'));
  } catch (err) {
    return null;
  }
}

// ---------------------------------------------------------------- PKCE bits

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makePkce() {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

// ------------------------------------------------------------ loopback flow

const SUCCESS_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Signed in</title>
<style>body{font-family:system-ui,sans-serif;background:#eeeade;color:#26241f;display:flex;
align-items:center;justify-content:center;height:100vh;margin:0}
.card{text-align:center;background:#fff;padding:40px 48px;border-radius:16px;
box-shadow:0 2px 20px rgba(0,0,0,.08);max-width:420px}
h1{font-size:20px;margin:0 0 8px}p{color:#5c584e;margin:0;line-height:1.5}
.tick{width:52px;height:52px;border-radius:50%;background:#2d5a49;color:#fff;display:flex;
align-items:center;justify-content:center;font-size:28px;margin:0 auto 18px}</style></head>
<body><div class="card"><div class="tick">&#10003;</div>
<h1>Daily Dashboard is connected</h1>
<p>You can close this tab and go back to the app.</p></div></body></html>`;

const FAILURE_PAGE = (reason) => `<!doctype html><html><head><meta charset="utf-8"><title>Sign-in failed</title>
<style>body{font-family:system-ui,sans-serif;background:#eeeade;color:#26241f;display:flex;
align-items:center;justify-content:center;height:100vh;margin:0}
.card{text-align:center;background:#fff;padding:40px 48px;border-radius:16px;
box-shadow:0 2px 20px rgba(0,0,0,.08);max-width:420px}
h1{font-size:20px;margin:0 0 8px}p{color:#5c584e;margin:0;line-height:1.5}
code{background:#f2efe6;padding:2px 6px;border-radius:4px}</style></head>
<body><div class="card"><h1>Sign-in did not complete</h1>
<p><code>${String(reason).replace(/[<>&]/g, '')}</code></p>
<p style="margin-top:12px">Close this tab and try again from the app.</p></div></body></html>`;

/**
 * Starts a one-shot HTTP server on 127.0.0.1, opens Google's consent page in
 * the system browser, and resolves with `{ code, redirectUri }`. The redirect
 * URI has to come back out because the token exchange must repeat the exact
 * same value, port included. The server accepts one request and always closes.
 */
function awaitAuthorizationCode(clientId, pkce, signal) {
  return new Promise((resolve, reject) => {
    const state = base64url(crypto.randomBytes(16));
    let settled = false;
    let redirectUri = null;

    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }

      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const gotState = url.searchParams.get('state');

      const finish = (page, err, value) => {
        res.writeHead(err ? 400 : 200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page);
        if (settled) return;
        settled = true;
        server.close();
        if (err) reject(err);
        else resolve(value);
      };

      if (error) return finish(FAILURE_PAGE(error), new Error(googleErrorText(error)));
      if (gotState !== state) return finish(FAILURE_PAGE('state mismatch'), new Error('Sign-in was rejected: the response did not match this request. Please try again.'));
      if (!code) return finish(FAILURE_PAGE('no authorization code'), new Error('Google did not return an authorization code.'));
      return finish(SUCCESS_PAGE, null, { code, redirectUri });
    });

    server.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(new Error('Could not open a local port to receive the sign-in: ' + err.message));
    });

    // Port 0 = let the OS pick a free one; Google allows any port on loopback.
    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
      const authUrl =
        AUTH_ENDPOINT +
        '?' +
        new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: SCOPES.join(' '),
          code_challenge: pkce.challenge,
          code_challenge_method: 'S256',
          state,
          access_type: 'offline',
          prompt: 'consent select_account'
        }).toString();

      shell.openExternal(authUrl).catch((err) => {
        if (settled) return;
        settled = true;
        server.close();
        reject(new Error('Could not open your browser: ' + err.message));
      });
    });

    const abort = () => {
      if (settled) return;
      settled = true;
      server.close();
      reject(new Error('Sign-in cancelled.'));
    };
    if (signal) signal.addEventListener('abort', abort, { once: true });

    // Nobody leaves a sign-in window open for five minutes on purpose.
    const timer = setTimeout(abort, 5 * 60 * 1000);
    server.on('close', () => clearTimeout(timer));
  });
}

function googleErrorText(error) {
  if (error === 'access_denied') return 'You declined the permission request, so nothing was connected.';
  return 'Google reported an error during sign-in: ' + error;
}

// ------------------------------------------------------------ token exchange

async function postForm(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString()
  });
  const text = await res.text();
  let body = {};
  try {
    body = JSON.parse(text);
  } catch (err) {
    /* Google returns JSON; anything else is a proxy or captive portal */
  }
  if (!res.ok) {
    const detail = body.error_description || body.error || text.slice(0, 200);
    throw new Error(describeTokenError(body.error, detail));
  }
  return body;
}

function describeTokenError(code, detail) {
  if (code === 'invalid_client') {
    return 'Google rejected this app\'s Client ID. Check it was copied completely, and that it is an OAuth client of type "Desktop app".';
  }
  if (code === 'invalid_grant') {
    return 'Google rejected the saved sign-in. This usually means the app is still in "Testing" publishing status, where refresh tokens expire after 7 days. Sign in again, and set the OAuth consent screen to "Production".';
  }
  return detail || 'Google rejected the request.';
}

/** Runs the whole interactive sign-in and returns the stored token bundle. */
async function signIn(clientId, clientSecret) {
  if (!clientId) throw new Error('No Google Client ID is configured yet.');

  const pkce = makePkce();
  const { code, redirectUri } = await awaitAuthorizationCode(clientId, pkce);

  const params = {
    code,
    client_id: clientId,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: pkce.verifier
  };
  // Google issues a secret for desktop clients and expects it echoed back, while
  // documenting that installed apps cannot actually keep it secret; PKCE above
  // is what makes the exchange safe.
  if (clientSecret) params.client_secret = clientSecret;

  const token = await postForm(TOKEN_ENDPOINT, params);
  if (!token.refresh_token) {
    throw new Error(
      'Google did not return a refresh token, so the app could not stay signed in. Remove Daily Dashboard at myaccount.google.com/permissions and sign in again.'
    );
  }

  const identity = await fetchIdentity(token.access_token);
  const bundle = {
    refreshToken: token.refresh_token,
    accessToken: token.access_token,
    expiresAt: Date.now() + (token.expires_in || 3600) * 1000,
    // OpenID `sub` is the stable per-account identifier; it survives an email
    // change, which a raw address does not. Email is the readable fallback.
    accountId: identity.sub || identity.email || null,
    email: identity.email || null,
    name: identity.name || null,
    signedInAt: Date.now()
  };
  saveTokens(bundle);
  return bundle;
}

async function fetchIdentity(accessToken) {
  try {
    const res = await fetch(USERINFO_ENDPOINT, { headers: { authorization: 'Bearer ' + accessToken } });
    if (!res.ok) return {};
    return await res.json();
  } catch (err) {
    return {};
  }
}

/** Returns a valid access token, refreshing it if the cached one is stale. */
async function getAccessToken(clientId, clientSecret) {
  const tokens = loadTokens();
  if (!tokens || !tokens.refreshToken) return null;

  // 60s of slack so a token cannot expire mid-request.
  if (tokens.accessToken && tokens.expiresAt && tokens.expiresAt - 60000 > Date.now()) {
    return tokens.accessToken;
  }

  const params = {
    client_id: clientId,
    refresh_token: tokens.refreshToken,
    grant_type: 'refresh_token'
  };
  if (clientSecret) params.client_secret = clientSecret;

  const refreshed = await postForm(TOKEN_ENDPOINT, params);
  const bundle = {
    ...tokens,
    accessToken: refreshed.access_token,
    expiresAt: Date.now() + (refreshed.expires_in || 3600) * 1000
  };
  saveTokens(bundle);
  return bundle.accessToken;
}

async function signOut(clientId, clientSecret) {
  const tokens = loadTokens();
  clearTokens();
  if (!tokens || !tokens.refreshToken) return { ok: true, revoked: false };
  try {
    // Best effort: tell Google to forget us too, so the entry disappears from
    // the user's account permissions page rather than lingering.
    await fetch(REVOKE_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: tokens.refreshToken }).toString()
    });
    return { ok: true, revoked: true };
  } catch (err) {
    return { ok: true, revoked: false, reason: err.message };
  }
}

function isSignedIn() {
  const tokens = loadTokens();
  return !!(tokens && tokens.refreshToken);
}

module.exports = {
  SCOPES,
  signIn,
  signOut,
  isSignedIn,
  getAccessToken,
  storedIdentity,
  clearTokens
};
