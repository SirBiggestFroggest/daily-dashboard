'use strict';

/**
 * The only visible change this app makes to the dashboard pages: a small sync
 * pill in the bottom-right corner.
 *
 * It is deliberately built with plain DOM and appended to <body>, outside the
 * <x-dc> element the dc runtime renders into, so React never sees it and it
 * cannot interfere with the component tree. It reads the page's own CSS custom
 * properties, so it follows whatever theme and font the user picked for free.
 *
 * When there is nothing to say it collapses to a small dot.
 */

(function () {
  if (!window.dailyDashboard || !window.dailyDashboard.sync) return;

  const sync = window.dailyDashboard.sync;

  const root = document.createElement('div');
  root.id = 'dd-sync-pill';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');

  const style = document.createElement('style');
  style.textContent = `
    #dd-sync-pill{
      position:fixed; right:14px; bottom:12px; z-index:2147483000;
      display:flex; align-items:center; gap:8px;
      padding:7px 12px; border-radius:999px;
      font-family:var(--font-sans, system-ui, sans-serif); font-size:12.5px; font-weight:600;
      color:var(--ink-2, #4a4a4a);
      background:var(--surface, #fff);
      border:1px solid var(--border, #ddd);
      box-shadow:0 2px 10px var(--shadow, rgba(0,0,0,.12));
      cursor:default; user-select:none;
      transition:opacity .25s ease, transform .25s ease, padding .2s ease;
      max-width:min(420px, calc(100vw - 28px));
    }
    #dd-sync-pill[data-collapsed="true"]{
      padding:0; width:9px; height:9px; gap:0; opacity:.3; box-shadow:none;
      border-color:var(--border-soft, #e4e4e4);
    }
    #dd-sync-pill[data-collapsed="true"]:hover{ opacity:1; }
    #dd-sync-pill[data-collapsed="true"] .dd-sync-text,
    #dd-sync-pill[data-collapsed="true"] .dd-sync-action{ display:none; }
    #dd-sync-pill[data-tone="error"]{
      color:var(--warn-ink, #8a3b1e); background:var(--warn-bg, #fbe7de);
      border-color:var(--warn-bd, #f0cdbc);
    }
    #dd-sync-pill[data-tone="attention"]{
      color:var(--accent-ink, #2d5a49); background:var(--accent-soft, #dfeee7);
      border-color:var(--accent-soft-bd, #c6e0d4);
    }
    #dd-sync-pill .dd-sync-dot{
      flex:none; width:8px; height:8px; border-radius:999px;
      background:var(--ink-4, #999);
    }
    #dd-sync-pill[data-tone="ok"] .dd-sync-dot{ background:var(--accent, #2d5a49); }
    #dd-sync-pill[data-tone="error"] .dd-sync-dot{ background:var(--warn, #b4472a); }
    #dd-sync-pill[data-tone="attention"] .dd-sync-dot{ background:var(--accent, #2d5a49); }
    #dd-sync-pill[data-tone="busy"] .dd-sync-dot{
      background:var(--accent, #2d5a49); animation:ddSyncPulse 1s ease-in-out infinite;
    }
    @keyframes ddSyncPulse{ 0%,100%{opacity:.35} 50%{opacity:1} }
    #dd-sync-pill .dd-sync-text{
      white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    }
    #dd-sync-pill .dd-sync-action{
      flex:none; padding:3px 9px; border:none; border-radius:999px; cursor:pointer;
      font-family:inherit; font-size:11.5px; font-weight:700; letter-spacing:.03em;
      color:var(--on-accent, #fff); background:var(--accent, #2d5a49);
    }
    #dd-sync-pill .dd-sync-action:hover{ background:var(--accent-strong, #234639); }
    @media (prefers-reduced-motion: reduce){
      #dd-sync-pill, #dd-sync-pill .dd-sync-dot{ transition:none; animation:none; }
    }
  `;

  const dot = document.createElement('span');
  dot.className = 'dd-sync-dot';
  const text = document.createElement('span');
  text.className = 'dd-sync-text';
  const action = document.createElement('button');
  action.className = 'dd-sync-action';
  action.type = 'button';

  root.append(dot, text, action);

  function mount() {
    if (!document.body) return;
    document.head.appendChild(style);
    document.body.appendChild(root);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  // ------------------------------------------------------------- rendering

  let collapseTimer = null;
  let current = null;

  function relativeTime(ms) {
    if (!ms) return 'never';
    const secs = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (secs < 60) return 'just now';
    const mins = Math.round(secs / 60);
    if (mins < 60) return mins + 'm ago';
    const hours = Math.round(mins / 60);
    if (hours < 24) return hours + 'h ago';
    return Math.round(hours / 24) + 'd ago';
  }

  function present(status) {
    current = status;
    clearTimeout(collapseTimer);

    let tone = 'ok';
    let label = '';
    let actionLabel = '';
    let onAction = null;
    let collapse = false;

    if (!status.configured) {
      tone = 'ok';
      label = 'Sync is not set up';
      actionLabel = 'SET UP';
      onAction = () => sync.openSetup();
    } else if (!status.signedIn) {
      tone = 'attention';
      label = 'Sync your tasks across devices';
      actionLabel = 'SIGN IN';
      onAction = () => sync.signIn();
    } else if (status.state === 'syncing') {
      tone = 'busy';
      label = 'Syncing…';
    } else if (status.state === 'error') {
      tone = 'error';
      label = status.message || 'Sync failed';
      actionLabel = 'RETRY';
      onAction = () => sync.syncNow();
    } else if (status.state === 'pending-refresh' || status.pendingApply) {
      tone = 'attention';
      label = 'Updated on another device';
      actionLabel = 'REFRESH';
      onAction = () => sync.applyPending();
    } else {
      tone = 'ok';
      label = 'Synced ' + relativeTime(status.lastSyncAt);
      collapse = true;
    }

    root.dataset.tone = tone;
    text.textContent = label;
    root.title = status.email ? `${label}\nSigned in as ${status.email}` : label;

    if (actionLabel && onAction) {
      action.textContent = actionLabel;
      action.style.display = '';
      action.onclick = (e) => {
        e.stopPropagation();
        onAction();
      };
    } else {
      action.style.display = 'none';
      action.onclick = null;
    }

    root.dataset.collapsed = 'false';
    if (collapse) {
      // Say "Synced" briefly, then get out of the way.
      collapseTimer = setTimeout(() => {
        root.dataset.collapsed = 'true';
      }, 2600);
    }
  }

  // Expand the collapsed dot on hover so the last status is always reachable.
  root.addEventListener('mouseenter', () => {
    if (root.dataset.collapsed === 'true' && current) {
      text.textContent = 'Synced ' + relativeTime(current.lastSyncAt);
    }
  });

  sync.onStatus(present);
  sync.status().then(present).catch(() => {});
})();
