'use strict';

/**
 * Tests for the sync merge engine. Plain Node, no Electron, no network:
 *
 *   npm run test:merge
 *
 * This is the part of sync that silently eats data when it is wrong, so the
 * cases below are deliberately nasty: concurrent edits, deletes racing edits,
 * two devices touching the same day, and repeated merges.
 */

const assert = require('node:assert');
const M = require('../src/merge');
const P = require('../src/account-policy');

const DASH = 'dailyDashboard.v2';
const PERS = 'dailyDashboard.personal.v1';

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failures.push(`  FAIL  ${name}\n        ${err.message.split('\n').slice(0, 6).join('\n        ')}`);
  }
}

/** A device that owns a local state plus the sidecar metadata for it. */
function device(id, states) {
  const metas = {};
  M.storeKeys().forEach((k) => { metas[k] = M.emptyMeta(); });
  return { id, states: JSON.parse(JSON.stringify(states)), metas };
}

function scan(dev, now) {
  M.storeKeys().forEach((key) => {
    dev.metas[key] = M.stampLocalChanges(key, dev.states[key], dev.metas[key], now);
  });
}

function sync(a, b, now) {
  scan(a, now);
  const merged = M.mergeAll({
    localStates: a.states,
    localMetas: a.metas,
    remoteStates: b.states,
    remoteMetas: b.metas,
    localDeviceId: a.id,
    remoteDeviceId: b.id
  });
  a.states = merged.states;
  a.metas = M.reshadow(merged.states, merged.metas);
  // The other side ends up with exactly the same picture.
  b.states = JSON.parse(JSON.stringify(merged.states));
  b.metas = M.reshadow(b.states, merged.metas);
  return merged;
}

const task = (id, text, extra = {}) => ({
  id, text, cat: 'work', created: '2026-09-18', createdAt: 1000, done: false,
  completedAt: null, est: 25, ...extra
});

const baseDash = (tasks = [], rest = {}) => ({
  tasks, dump: [], inbox: [], tab: 'work', themeKey: 'sage', mode: 'light', ...rest
});
const basePers = (rest = {}) => ({ days: {}, weekPlans: [], notes: [], ...rest });

const taskTexts = (dev) => dev.states[DASH].tasks.map((t) => t.text).sort();
const findTask = (dev, id) => dev.states[DASH].tasks.find((t) => t.id === id);

// --------------------------------------------------------------- flattening

test('flatten/unflatten round-trips a realistic dashboard state', () => {
  const state = baseDash(
    [task('t1', 'one'), task('t2', 'two', { comments: [{ id: 'c1', text: 'hi', at: 5 }] })],
    { dump: [{ id: 'd1', text: 'idea' }], slots: { tasks: 'a', timer: 'b', dump: 'c' }, shareIds: ['t1'] }
  );
  const back = M.unflatten(DASH, M.flatten(DASH, state), M.orderOf(DASH, state));
  assert.deepStrictEqual(back.tasks, state.tasks);
  assert.deepStrictEqual(back.dump, state.dump);
  assert.deepStrictEqual(back.slots, state.slots);
  assert.deepStrictEqual(back.shareIds, state.shareIds);
});

test('flatten reaches inside a journal day', () => {
  const state = basePers({
    days: { '2026-09-18': { mood: 'good', food: [{ id: 'f1', text: 'toast', meal: 'Breakfast', at: 1 }] } }
  });
  const flat = M.flatten(PERS, state);
  assert.ok(flat['days/2026-09-18/@/mood'], 'day scalar is addressable');
  assert.ok(flat['days/2026-09-18/food/f1'], 'row inside a day is addressable');
});

// ------------------------------------------------------------- first sight

test('first sight stamps everything and deletes nothing', () => {
  const a = device('a', { [DASH]: baseDash([task('t1', 'one')]), [PERS]: basePers() });
  scan(a, 100);
  assert.strictEqual(a.metas[DASH].stamps['tasks/t1'], 100);
  assert.deepStrictEqual(a.metas[DASH].deleted, {});
});

// ------------------------------------------------------------ the basics

test('a task added on A reaches B', () => {
  const a = device('a', { [DASH]: baseDash([task('t1', 'from A')]), [PERS]: basePers() });
  const b = device('b', { [DASH]: baseDash([]), [PERS]: basePers() });
  scan(b, 100);
  sync(a, b, 200);
  assert.deepStrictEqual(taskTexts(b), ['from A']);
});

test('separate additions on both devices both survive', () => {
  const a = device('a', { [DASH]: baseDash([task('t1', 'from A')]), [PERS]: basePers() });
  const b = device('b', { [DASH]: baseDash([task('t2', 'from B')]), [PERS]: basePers() });
  scan(a, 100);
  scan(b, 100);
  sync(a, b, 200);
  assert.deepStrictEqual(taskTexts(a), ['from A', 'from B']);
  assert.deepStrictEqual(taskTexts(b), ['from A', 'from B']);
});

test('the later edit of the same task wins', () => {
  const shared = { [DASH]: baseDash([task('t1', 'original')]), [PERS]: basePers() };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);

  a.states[DASH].tasks[0].text = 'edited on A';
  scan(a, 300);
  b.states[DASH].tasks[0].text = 'edited on B';
  scan(b, 200);

  sync(a, b, 400);
  assert.strictEqual(findTask(a, 't1').text, 'edited on A');
});

test('completing a task on one device carries over', () => {
  const shared = { [DASH]: baseDash([task('t1', 'thing')]), [PERS]: basePers() };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);

  b.states[DASH].tasks[0].done = true;
  b.states[DASH].tasks[0].completedAt = 12345;
  scan(b, 200);

  sync(a, b, 300);
  assert.strictEqual(findTask(a, 't1').done, true);
  assert.strictEqual(findTask(a, 't1').completedAt, 12345);
});

// ---------------------------------------------------------------- deletes

test('a delete is not resurrected by the other device', () => {
  const shared = { [DASH]: baseDash([task('t1', 'doomed'), task('t2', 'keep')]), [PERS]: basePers() };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);

  a.states[DASH].tasks = a.states[DASH].tasks.filter((t) => t.id !== 't1');
  scan(a, 200);

  sync(a, b, 300);
  assert.deepStrictEqual(taskTexts(a), ['keep']);
  assert.deepStrictEqual(taskTexts(b), ['keep']);
});

test('an edit made after the delete brings the task back', () => {
  const shared = { [DASH]: baseDash([task('t1', 'doomed')]), [PERS]: basePers() };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);

  a.states[DASH].tasks = [];
  scan(a, 200);
  b.states[DASH].tasks[0].text = 'actually still needed';
  scan(b, 300);

  sync(a, b, 400);
  assert.deepStrictEqual(taskTexts(a), ['actually still needed']);
});

test('a delete made after the edit still wins', () => {
  const shared = { [DASH]: baseDash([task('t1', 'doomed')]), [PERS]: basePers() };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);

  b.states[DASH].tasks[0].text = 'edited first';
  scan(b, 200);
  a.states[DASH].tasks = [];
  scan(a, 300);

  sync(a, b, 400);
  assert.deepStrictEqual(taskTexts(a), []);
});

test('deleting then re-adding the same id clears the tombstone', () => {
  const a = device('a', { [DASH]: baseDash([task('t1', 'v1')]), [PERS]: basePers() });
  scan(a, 100);
  a.states[DASH].tasks = [];
  scan(a, 200);
  assert.ok(a.metas[DASH].deleted['tasks/t1'], 'tombstone recorded');
  a.states[DASH].tasks = [task('t1', 'v2')];
  scan(a, 300);
  assert.ok(!a.metas[DASH].deleted['tasks/t1'], 'tombstone cleared on re-add');
});

// ------------------------------------------------------------ the journal

test('two devices touching the same day do not clobber each other', () => {
  const shared = { [DASH]: baseDash(), [PERS]: basePers({ days: { '2026-09-18': {} } }) };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);

  a.states[PERS].days['2026-09-18'].mood = 'good';
  scan(a, 200);
  b.states[PERS].days['2026-09-18'].food = [{ id: 'f1', text: 'toast', meal: 'Breakfast', at: 1 }];
  scan(b, 200);

  sync(a, b, 300);
  const day = a.states[PERS].days['2026-09-18'];
  assert.strictEqual(day.mood, 'good', 'mood from A survived');
  assert.strictEqual(day.food.length, 1, 'food from B survived');
  assert.strictEqual(day.food[0].text, 'toast');
});

test('notes and week plans merge by id', () => {
  const a = device('a', {
    [DASH]: baseDash(),
    [PERS]: basePers({ notes: [{ id: 'n1', text: 'from A', kind: 'idea', at: 5 }] })
  });
  const b = device('b', {
    [DASH]: baseDash(),
    [PERS]: basePers({ weekPlans: [{ id: 'p1', week: 'w', day: 'mon', text: 'from B', done: false, at: 6 }] })
  });
  scan(a, 100);
  scan(b, 100);
  sync(a, b, 200);
  assert.strictEqual(a.states[PERS].notes.length, 1);
  assert.strictEqual(a.states[PERS].weekPlans.length, 1);
});

// ----------------------------------------------------------------- scalars

test('settings follow last-write-wins per field', () => {
  const shared = { [DASH]: baseDash([], { themeKey: 'sage', fontKey: 'instrument' }), [PERS]: basePers() };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);

  a.states[DASH].themeKey = 'plum';
  scan(a, 200);
  b.states[DASH].fontKey = 'sora';
  scan(b, 300);

  sync(a, b, 400);
  assert.strictEqual(a.states[DASH].themeKey, 'plum', 'A theme kept');
  assert.strictEqual(a.states[DASH].fontKey, 'sora', 'B font kept');
});

// ------------------------------------------------------------- invariants

test('both devices reach an identical state', () => {
  const a = device('a', { [DASH]: baseDash([task('t1', 'a')]), [PERS]: basePers() });
  const b = device('b', { [DASH]: baseDash([task('t2', 'b')]), [PERS]: basePers() });
  scan(a, 100);
  scan(b, 110);
  sync(a, b, 200);
  assert.strictEqual(M.stable(a.states[DASH]), M.stable(b.states[DASH]));
});

test('an exact tie resolves the same way whichever device merges', () => {
  const build = () => {
    const x = device('a', { [DASH]: baseDash([task('t1', 'A wins?')]), [PERS]: basePers() });
    const y = device('b', { [DASH]: baseDash([task('t1', 'B wins?')]), [PERS]: basePers() });
    scan(x, 100);
    scan(y, 100);
    return [x, y];
  };
  const [a1, b1] = build();
  const fromA = M.mergeAll({
    localStates: a1.states, localMetas: a1.metas,
    remoteStates: b1.states, remoteMetas: b1.metas,
    localDeviceId: a1.id, remoteDeviceId: b1.id
  });
  const [a2, b2] = build();
  const fromB = M.mergeAll({
    localStates: b2.states, localMetas: b2.metas,
    remoteStates: a2.states, remoteMetas: a2.metas,
    localDeviceId: b2.id, remoteDeviceId: a2.id
  });
  assert.strictEqual(M.stable(fromA.states[DASH]), M.stable(fromB.states[DASH]));
});

test('merging twice changes nothing the second time', () => {
  const a = device('a', { [DASH]: baseDash([task('t1', 'one')]), [PERS]: basePers() });
  const b = device('b', { [DASH]: baseDash([task('t2', 'two')]), [PERS]: basePers() });
  scan(a, 100);
  scan(b, 100);
  sync(a, b, 200);
  const first = M.stable(a.states);
  sync(a, b, 300);
  assert.strictEqual(M.stable(a.states), first);
});

test('a sync with no changes reports nothing moved', () => {
  const shared = { [DASH]: baseDash([task('t1', 'one')]), [PERS]: basePers() };
  const a = device('a', shared);
  const b = device('b', shared);
  scan(a, 100);
  scan(b, 100);
  sync(a, b, 200);
  const result = sync(a, b, 300);
  assert.strictEqual(result.pulled, 0);
  assert.strictEqual(result.pushed, 0);
});

test('local row order survives a sync', () => {
  const a = device('a', {
    [DASH]: baseDash([task('t1', 'first'), task('t2', 'second'), task('t3', 'third')]),
    [PERS]: basePers()
  });
  const b = device('b', { [DASH]: baseDash([]), [PERS]: basePers() });
  scan(b, 100);
  sync(a, b, 200);
  assert.deepStrictEqual(
    a.states[DASH].tasks.map((t) => t.text),
    ['first', 'second', 'third']
  );
});

test('a device that has never synced keeps everything from both sides', () => {
  // The dangerous case: a fresh install signing in to an account that already
  // has data must not wipe either side.
  const fresh = device('fresh', { [DASH]: baseDash([task('t9', 'typed before signing in')]), [PERS]: basePers() });
  const cloud = device('cloud', { [DASH]: baseDash([task('t1', 'already in the account')]), [PERS]: basePers() });
  scan(cloud, 100);
  scan(fresh, 500);
  sync(fresh, cloud, 600);
  assert.deepStrictEqual(taskTexts(fresh), ['already in the account', 'typed before signing in']);
});

test('old tombstones are pruned and recent ones are kept', () => {
  const day = 24 * 60 * 60 * 1000;
  const now = 200 * day;
  const metas = {
    [DASH]: { stamps: {}, deleted: { 'tasks/ancient': now - 100 * day, 'tasks/recent': now - day }, shadow: {} }
  };
  const pruned = M.pruneMetas(metas, now);
  assert.ok(!pruned[DASH].deleted['tasks/ancient'], '100-day-old tombstone dropped');
  assert.strictEqual(pruned[DASH].deleted['tasks/recent'], now - day, 'yesterday kept');
});

test('garbage from the cloud cannot crash the merge', () => {
  const a = device('a', { [DASH]: baseDash([task('t1', 'mine')]), [PERS]: basePers() });
  scan(a, 100);
  const merged = M.mergeAll({
    localStates: a.states,
    localMetas: a.metas,
    remoteStates: { [DASH]: null, [PERS]: 'not an object' },
    remoteMetas: { [DASH]: undefined, [PERS]: null },
    localDeviceId: 'a',
    remoteDeviceId: 'b'
  });
  assert.deepStrictEqual(merged.states[DASH].tasks.map((t) => t.text), ['mine']);
});

// ------------------------------------------------------------- IT tickets

const IT = 'dailyDashboard.it.v1';
const baseIt = (rest = {}) => ({ tickets: {}, seq: {}, ...rest });
const ticket = (id, title, log = [], extra = {}) => ({
  id, title, reporter: 'A. Person', cat: 'Network', pri: 'norm', status: 'open',
  desc: '', created: '2026-09-21', createdAt: 1000, updatedAt: 1000, resolvedAt: null, log, ...extra
});
const itDevice = (id, states) => {
  const d = device(id, { [DASH]: baseDash(), [PERS]: basePers(), ...states });
  return d;
};

test('a ticket logged on one machine reaches the other', () => {
  const a = itDevice('a', { [IT]: baseIt({ tickets: { '21092601': ticket('21092601', 'VPN down') }, seq: { '210926': 1 } }) });
  const b = itDevice('b', { [IT]: baseIt() });
  scan(b, 100);
  sync(a, b, 200);
  assert.ok(b.states[IT].tickets['21092601'], 'ticket copied across');
  assert.strictEqual(b.states[IT].tickets['21092601'].title, 'VPN down');
});

test('log entries added on both machines are all kept', () => {
  const shared = { [IT]: baseIt({
    tickets: { '21092601': ticket('21092601', 'VPN down', [{ id: 'l1', at: 1, text: 'Ticket created' }]) },
    seq: { '210926': 1 }
  }) };
  const a = itDevice('a', shared);
  const b = itDevice('b', shared);
  scan(a, 100);
  scan(b, 100);

  a.states[IT].tickets['21092601'].log.push({ id: 'l2', at: 2, text: 'Called the user' });
  scan(a, 200);
  b.states[IT].tickets['21092601'].log.push({ id: 'l3', at: 3, text: 'Reissued certificate' });
  scan(b, 200);

  sync(a, b, 300);
  const texts = a.states[IT].tickets['21092601'].log.map(e => e.text).sort();
  assert.deepStrictEqual(texts, ['Called the user', 'Reissued certificate', 'Ticket created']);
});

test('status and priority merge field by field on one ticket', () => {
  const shared = { [IT]: baseIt({ tickets: { '21092601': ticket('21092601', 'VPN down') }, seq: { '210926': 1 } }) };
  const a = itDevice('a', shared);
  const b = itDevice('b', shared);
  scan(a, 100);
  scan(b, 100);

  a.states[IT].tickets['21092601'].status = 'prog';
  scan(a, 200);
  b.states[IT].tickets['21092601'].pri = 'crit';
  scan(b, 200);

  sync(a, b, 300);
  assert.strictEqual(a.states[IT].tickets['21092601'].status, 'prog');
  assert.strictEqual(a.states[IT].tickets['21092601'].pri, 'crit');
});

test('the ID counter takes the highest, so a number is never issued twice', () => {
  // The dangerous case: both machines log tickets offline on the same day.
  const a = itDevice('a', { [IT]: baseIt({
    tickets: { '21092601': ticket('21092601', 'From A'), '21092602': ticket('21092602', 'Also from A') },
    seq: { '210926': 2 }
  }) });
  const b = itDevice('b', { [IT]: baseIt({
    tickets: { '21092603': ticket('21092603', 'From B') },
    seq: { '210926': 3 }
  }) });
  scan(a, 100);
  scan(b, 300); // B stamped later, so plain last-write-wins would pick B's 3...
  sync(a, b, 400);
  assert.strictEqual(a.states[IT].seq['210926'], 3, 'the higher counter wins');

  // ...and the reverse direction must agree.
  const a2 = itDevice('a', { [IT]: baseIt({ seq: { '210926': 9 } }) });
  const b2 = itDevice('b', { [IT]: baseIt({ seq: { '210926': 4 } }) });
  scan(a2, 100);
  scan(b2, 500);
  sync(a2, b2, 600);
  assert.strictEqual(a2.states[IT].seq['210926'], 9, 'the higher counter still wins when it is older');
});

test('counters for different days both survive', () => {
  const a = itDevice('a', { [IT]: baseIt({ seq: { '210926': 4 } }) });
  const b = itDevice('b', { [IT]: baseIt({ seq: { '200926': 7 } }) });
  scan(a, 100);
  scan(b, 100);
  sync(a, b, 200);
  assert.deepStrictEqual(a.states[IT].seq, { '200926': 7, '210926': 4 });
});

test('deleting a ticket does not bring it back from the other machine', () => {
  const shared = { [IT]: baseIt({
    tickets: { '21092601': ticket('21092601', 'Gone'), '21092602': ticket('21092602', 'Stays') },
    seq: { '210926': 2 }
  }) };
  const a = itDevice('a', shared);
  const b = itDevice('b', shared);
  scan(a, 100);
  scan(b, 100);
  delete a.states[IT].tickets['21092601'];
  scan(a, 200);
  sync(a, b, 300);
  assert.ok(!a.states[IT].tickets['21092601'], 'stays deleted locally');
  assert.ok(!b.states[IT].tickets['21092601'], 'and on the other machine');
  assert.ok(b.states[IT].tickets['21092602'], 'the other ticket is untouched');
});

test('tickets survive a flatten/unflatten round trip', () => {
  const state = baseIt({
    tickets: {
      '21092601': ticket('21092601', 'VPN down', [
        { id: 'l1', at: 1, text: 'Ticket created' },
        { id: 'l2', at: 2, text: 'Reissued cert' }
      ], { desc: 'Error 13801', status: 'prog' })
    },
    seq: { '210926': 1 }
  });
  const back = M.unflatten(IT, M.flatten(IT, state), M.orderOf(IT, state));
  assert.strictEqual(back.tickets['21092601'].title, 'VPN down');
  assert.strictEqual(back.tickets['21092601'].desc, 'Error 13801');
  assert.strictEqual(back.tickets['21092601'].log.length, 2);
  assert.deepStrictEqual(back.seq, { '210926': 1 });
});

// -------------------------------------------------- multiple Google accounts

const decide = (previousAccount, newAccount, hasLocalData) =>
  P.decideAccountSwitch({ previousAccount, newAccount, hasLocalData });

test('the first ever sign-in claims whatever is already on the machine', () => {
  assert.strictEqual(decide(null, 'google-sub-A', true), 'claim');
  assert.strictEqual(decide(null, 'google-sub-A', false), 'claim');
});

test('signing back in as the same account just proceeds', () => {
  assert.strictEqual(decide('google-sub-A', 'google-sub-A', true), 'proceed');
});

test('a different account with data present must ask first', () => {
  assert.strictEqual(decide('google-sub-A', 'google-sub-B', true), 'ask');
});

test('a different account with nothing to lose switches silently', () => {
  assert.strictEqual(decide('google-sub-A', 'google-sub-B', false), 'switch');
});

test('an unidentifiable account never triggers a spurious switch', () => {
  // If userinfo failed we cannot tell who this is; inventing a "switch" would
  // be worse than carrying on as before.
  assert.strictEqual(decide('google-sub-A', null, true), 'proceed');
});

test('two people on separate machines never collide', () => {
  // Each machine claims its own account on first sign-in; neither ever sees
  // the other's identifier, so neither is ever asked to merge.
  assert.strictEqual(decide(null, 'google-sub-A', true), 'claim');
  assert.strictEqual(decide(null, 'google-sub-B', true), 'claim');
});

test('the switch question names real quantities', () => {
  const summary = P.summariseLocalData({
    [DASH]: baseDash([task('t1', 'a'), task('t2', 'b')], { dump: [{ id: 'd1', text: 'x' }] }),
    [PERS]: basePers({
      days: { '2026-09-18': { mood: 'good' } },
      notes: [{ id: 'n1', text: 'hi', kind: 'idea', at: 1 }]
    })
  });
  assert.strictEqual(summary.hasData, true);
  assert.strictEqual(summary.items, 5);
  assert.match(summary.detail, /2 tasks/);
  assert.match(summary.detail, /1 brain-dump note/);
  assert.match(summary.detail, /1 day of journal/);
  assert.match(summary.detail, /1 personal note/);
});

test('settings alone do not count as data worth asking about', () => {
  const summary = P.summariseLocalData({
    [DASH]: baseDash([], { themeKey: 'plum', fontKey: 'sora', workMin: 40 }),
    [PERS]: basePers({ noteKind: 'idea' })
  });
  assert.strictEqual(summary.hasData, false);
  assert.strictEqual(summary.detail, 'nothing yet');
});

test('an empty or missing machine summarises safely', () => {
  assert.strictEqual(P.summariseLocalData({}).hasData, false);
  assert.strictEqual(P.summariseLocalData({ [DASH]: null, [PERS]: undefined }).hasData, false);
  assert.strictEqual(P.summariseLocalData(null).hasData, false);
});

// ---------------------------------------------------------------- reporting

console.log('\nSync logic tests\n');
failures.forEach((f) => console.log(f));
console.log(`\n${passed} passed, ${failures.length} failed\n`);
process.exit(failures.length ? 1 : 0);
