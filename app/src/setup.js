'use strict';

/** Behaviour for setup.html. Talks to the main process through the preload bridge. */

const $ = (id) => document.getElementById(id);
const msg = $('msg');

function show(kind, text) {
  msg.className = 'msg ' + kind;
  msg.textContent = text;
}

function values() {
  return {
    clientId: $('clientId').value.trim(),
    clientSecret: $('clientSecret').value.trim()
  };
}

async function save(thenSignIn) {
  const { clientId, clientSecret } = values();
  if (!clientId) return show('error', 'Paste the Client ID first.');

  show('ok', 'Saving…');
  const saved = await window.dailyDashboardSetup.save({ clientId, clientSecret });
  if (!saved.ok) return show('error', saved.error);

  if (!thenSignIn) {
    show('ok', 'Saved. You can sign in from the Account menu whenever you like.');
    setTimeout(() => window.dailyDashboardSetup.close(), 1200);
    return;
  }

  show('ok', 'Opening your browser to sign in…');
  const result = await window.dailyDashboardSetup.signIn();
  if (!result.ok) return show('error', result.error);
  show('ok', 'Signed in as ' + (result.email || 'your account') + '.');
  setTimeout(() => window.dailyDashboardSetup.close(), 1200);
}

$('save').addEventListener('click', () => save(true));
$('saveOnly').addEventListener('click', () => save(false));
$('cancel').addEventListener('click', () => window.dailyDashboardSetup.close());

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.dailyDashboardSetup.close();
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') save(true);
});

// Prefill if something is already configured, so this doubles as "change it".
window.dailyDashboardSetup.current().then((cfg) => {
  if (!cfg) return;
  $('clientId').value = cfg.clientId || '';
  $('clientSecret').value = cfg.clientSecret || '';
});

$('clientId').focus();
