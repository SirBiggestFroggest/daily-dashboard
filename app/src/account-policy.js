'use strict';

/**
 * What to do when a Google account signs in on a computer that already holds
 * somebody's tasks.
 *
 * Without this, signing out as one person and in as another on the same Windows
 * profile would quietly merge the first person's tasks into the second person's
 * Drive. Nothing would be deleted, but data would cross accounts, which is not
 * something to guess about on the user's behalf.
 *
 * Pure: no Electron, no network, no filesystem, so it can be tested directly.
 */

/**
 * `previousAccount` is whoever this computer's data belongs to (remembered
 * across sign-out), `newAccount` is whoever is signing in now.
 *
 *   proceed - same account as before; carry on
 *   claim   - nobody had claimed this computer's data; it joins this account
 *   switch  - a different account, but nothing here worth worrying about
 *   ask     - a different account AND real data present; the user must decide
 */
function decideAccountSwitch({ previousAccount, newAccount, hasLocalData }) {
  // No stable identifier (older sign-in, or userinfo unavailable): behave as
  // before rather than inventing a switch that might not be one.
  if (!newAccount) return 'proceed';
  if (!previousAccount) return 'claim';
  if (previousAccount === newAccount) return 'proceed';
  return hasLocalData ? 'ask' : 'switch';
}

/**
 * Counts what is actually on this computer, so the question we ask names real
 * quantities ("14 tasks, 3 days of journal") instead of a vague warning.
 * Settings and themes deliberately do not count as data worth asking about.
 */
function summariseLocalData(states) {
  const parts = [];
  let items = 0;

  const len = (value) => (Array.isArray(value) ? value.length : 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  const dashboard = states && states['dailyDashboard.v2'];
  if (dashboard && typeof dashboard === 'object') {
    const tasks = len(dashboard.tasks);
    const dump = len(dashboard.dump);
    if (tasks) parts.push(plural(tasks, 'task', 'tasks'));
    if (dump) parts.push(plural(dump, 'brain-dump note', 'brain-dump notes'));
    items += tasks + dump;
  }

  const personal = states && states['dailyDashboard.personal.v1'];
  if (personal && typeof personal === 'object') {
    const days =
      personal.days && typeof personal.days === 'object' && !Array.isArray(personal.days)
        ? Object.keys(personal.days).length
        : 0;
    const notes = len(personal.notes);
    const plans = len(personal.weekPlans);
    if (days) parts.push(plural(days, 'day of journal', 'days of journal'));
    if (notes) parts.push(plural(notes, 'personal note', 'personal notes'));
    if (plans) parts.push(plural(plans, 'week plan', 'week plans'));
    items += days + notes + plans;
  }

  return { items, hasData: items > 0, detail: parts.join(', ') || 'nothing yet' };
}

module.exports = { decideAccountSwitch, summariseLocalData };
