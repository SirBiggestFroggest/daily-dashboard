'use strict';

/**
 * Stand-ins used by builds compiled without Google sync.
 *
 * In those builds `sync.js`, `auth.js`, `drive.js`, `config.js`, `merge.js`,
 * `account-policy.js` and the setup window are not packaged at all — this file
 * supplies the same shapes so `main.js` needs only a handful of conditionals
 * rather than a guard on every call site. Everything reports "not configured",
 * which the existing guards in main.js already treat as "do nothing".
 */

const noop = () => {};
const unavailable = () => {
  throw new Error('This build of Daily Dashboard was made without Google sync.');
};

module.exports = {
  config: {
    load: () => null,
    isConfigured: () => false,
    save: unavailable,
    clear: noop,
    configPath: () => null
  },
  auth: {
    isSignedIn: () => false,
    signIn: unavailable,
    signOut: async () => ({ ok: true, revoked: false }),
    getAccessToken: async () => null,
    storedIdentity: () => null,
    clearTokens: noop,
    SCOPES: []
  },
  sync: {
    AUTO_SYNC_MS: 0,
    getStatus: () => ({
      configured: false, signedIn: false, email: null, name: null,
      state: 'idle', message: '', lastSyncAt: null, pendingApply: false
    }),
    onStatus: noop,
    refreshIdentity: noop,
    startAutoSync: noop,
    stopAutoSync: noop,
    syncNow: async () => ({ ok: false, reason: 'sync-not-in-this-build' }),
    applyPending: async () => ({ ok: false }),
    prepareForAccount: async () => ({ ok: true, action: 'proceed' }),
    recordedAccount: () => ({ account: null, email: null }),
    resetLocalSyncState: noop,
    removeCloudCopy: async () => ({ ok: false, reason: 'sync-not-in-this-build' }),
    hasPending: () => false
  }
};
