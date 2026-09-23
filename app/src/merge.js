'use strict';

/**
 * The sync merge engine. Pure functions, no Electron and no network, so it can
 * be tested exhaustively on its own (`npm run test:merge`).
 *
 * WHY IT LOOKS LIKE THIS
 *
 * The dashboard pages keep their whole state in two localStorage blobs and have
 * no notion of "when was this row last edited" — tasks carry `createdAt` and
 * `completedAt`, but nothing that orders an edit. Rather than rewrite the
 * user's component logic to stamp every mutation, this module derives the
 * stamps from outside: it remembers the exact content it last saw for every
 * addressable path, and whatever changed since is stamped "now".
 *
 * That gives per-row last-write-wins across devices while leaving the pages'
 * own data model untouched. The cost is that two devices editing the *same*
 * row while both offline resolve to whichever clock says later; rows that
 * differ never collide. For a personal planner that trade is the right one.
 */

// ---------------------------------------------------------------- the shape

/**
 * Describes how to address every piece of state. `collections` are arrays of
 * objects merged row by row on the given key; `maps` are objects keyed by a
 * string (the daily journal) whose values follow a nested spec; everything
 * else is a scalar field merged whole.
 */
const STORES = {
  'dailyDashboard.v2': {
    collections: { tasks: 'id', dump: 'id', inbox: 'sid' },
    maps: {},
    scalars: [
      'tab', 'focusId', 'timerMode', 'workMin', 'breakMin', 'countMin', 'cycles',
      'addEst', 'pomoDate', 'pomoCount', 'histCat', 'pinHash', 'themeKey', 'mode',
      'fontKey', 'slots', 'teamName', 'shareIds'
    ]
  },
  'dailyDashboard.personal.v1': {
    collections: { weekPlans: 'id', notes: 'id' },
    maps: {
      // One entry per day (`days["2026-09-18"]`). Merging a whole day at once
      // would mean logging breakfast on the laptop discards the mood you set
      // on the desktop, so each day is merged field by field.
      days: {
        collections: { food: 'id', plans: 'id' },
        scalars: ['mood', 'feelings', 'note', 'sleepHours', 'sleepQuality']
      }
    },
    scalars: ['noteKind', 'foodMeal', 'scope', 'pinHash', 'order']
  },
  'dailyDashboard.it.v1': {
    collections: {},
    maps: {
      // Tickets are stored keyed by their ID — the same shape as the journal's
      // days — so each ticket merges field by field AND each activity-log entry
      // merges individually. Two machines adding notes to one ticket keep both,
      // which matters more here than anywhere else in the app: the log is the
      // record of what was actually done.
      tickets: {
        collections: { log: 'id' },
        scalars: ['id', 'title', 'reporter', 'cat', 'pri', 'status', 'desc',
          'created', 'createdAt', 'updatedAt', 'resolvedAt']
      }
    },
    scalars: ['seq', 'statusFilter', 'dateFilter', 'dateFrom', 'dateTo']
  }
};

/**
 * Paths where the LARGER value wins rather than the later one.
 *
 * `seq` is the per-day ticket-number counter. Last-write-wins would let a
 * machine that has been offline hand out a number another machine already
 * used, so the two counters are merged by taking the highest per day. An ID is
 * then never issued twice, at the cost of occasionally skipping one.
 */
const MONOTONIC = { 'dailyDashboard.it.v1': ['@/seq'] };

function mergeCounters(a, b) {
  const out = {};
  [a, b].forEach((src) => {
    if (!isPlainObject(src)) return;
    Object.keys(src).forEach((k) => {
      const n = Number(src[k]) || 0;
      if (!(k in out) || n > out[k]) out[k] = n;
    });
  });
  return out;
}

const SCALAR_SEGMENT = '@';

function storeSpec(storeKey) {
  return STORES[storeKey] || null;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stable(value) {
  // Deterministic stringify so "changed?" is not fooled by key order.
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
}

// ------------------------------------------------------------- flatten/build

/**
 * Turns one store's state into a flat `path -> value` map. Paths look like:
 *   `@/themeKey`            a top-level scalar
 *   `tasks/t17…`            a row in a collection
 *   `days/2026-09-18/@/mood`      a field inside one day
 *   `days/2026-09-18/food/f1`     a row inside one day
 */
function flatten(storeKey, state) {
  const spec = storeSpec(storeKey);
  const out = {};
  if (!spec || !isPlainObject(state)) return out;

  spec.scalars.forEach((field) => {
    if (state[field] !== undefined) out[`${SCALAR_SEGMENT}/${field}`] = state[field];
  });

  Object.entries(spec.collections).forEach(([field, idKey]) => {
    const rows = Array.isArray(state[field]) ? state[field] : [];
    rows.forEach((row) => {
      if (isPlainObject(row) && row[idKey] != null) out[`${field}/${row[idKey]}`] = row;
    });
  });

  Object.entries(spec.maps).forEach(([field, sub]) => {
    const map = isPlainObject(state[field]) ? state[field] : {};
    Object.entries(map).forEach(([mapKey, entry]) => {
      if (!isPlainObject(entry)) return;
      sub.scalars.forEach((f) => {
        if (entry[f] !== undefined) out[`${field}/${mapKey}/${SCALAR_SEGMENT}/${f}`] = entry[f];
      });
      Object.entries(sub.collections).forEach(([cField, idKey]) => {
        const rows = Array.isArray(entry[cField]) ? entry[cField] : [];
        rows.forEach((row) => {
          if (isPlainObject(row) && row[idKey] != null) {
            out[`${field}/${mapKey}/${cField}/${row[idKey]}`] = row;
          }
        });
      });
    });
  });

  return out;
}

/** Rebuilds a store's state from a flat path map. The inverse of `flatten`. */
function unflatten(storeKey, flat, orderHint) {
  const spec = storeSpec(storeKey);
  const state = {};
  if (!spec) return state;

  const collectionRows = {};
  Object.keys(spec.collections).forEach((f) => (collectionRows[f] = []));
  const maps = {};
  Object.keys(spec.maps).forEach((f) => (maps[f] = {}));

  Object.keys(flat).forEach((path) => {
    const value = flat[path];
    const parts = path.split('/');

    if (parts[0] === SCALAR_SEGMENT) {
      state[parts[1]] = value;
      return;
    }
    if (spec.collections[parts[0]] !== undefined && parts.length === 2) {
      collectionRows[parts[0]].push(value);
      return;
    }
    if (spec.maps[parts[0]] !== undefined && parts.length >= 4) {
      const [field, mapKey, seg, leaf] = parts;
      const sub = spec.maps[field];
      const entry = (maps[field][mapKey] = maps[field][mapKey] || {});
      if (seg === SCALAR_SEGMENT) {
        entry[leaf] = value;
      } else if (sub.collections[seg] !== undefined) {
        (entry[seg] = entry[seg] || []).push(value);
      }
    }
  });

  // Keep the order the app produced where we can; it is what the UI shows.
  Object.entries(spec.collections).forEach(([field, idKey]) => {
    state[field] = sortLike(collectionRows[field], idKey, orderHint && orderHint[field]);
  });
  Object.entries(spec.maps).forEach(([field, sub]) => {
    Object.values(maps[field]).forEach((entry) => {
      Object.keys(sub.collections).forEach((cField) => {
        if (Array.isArray(entry[cField])) {
          entry[cField] = sortLike(entry[cField], sub.collections[cField], null);
        }
      });
    });
    state[field] = maps[field];
  });

  return state;
}

/**
 * Restores the local ordering for rows we already had and appends genuinely new
 * rows by their own timestamp, so a sync does not reshuffle the list you are
 * looking at.
 */
function sortLike(rows, idKey, previousIds) {
  const rank = new Map((previousIds || []).map((id, i) => [String(id), i]));
  const at = (row) => Number(row.createdAt || row.at || 0) || 0;
  return rows.slice().sort((a, b) => {
    const ra = rank.has(String(a[idKey])) ? rank.get(String(a[idKey])) : Infinity;
    const rb = rank.has(String(b[idKey])) ? rank.get(String(b[idKey])) : Infinity;
    if (ra !== rb) return ra - rb;
    // New on both sides: newest first matches how the app prepends.
    return at(b) - at(a);
  });
}

/** The row order currently on screen, so `unflatten` can preserve it. */
function orderOf(storeKey, state) {
  const spec = storeSpec(storeKey);
  const hint = {};
  if (!spec || !isPlainObject(state)) return hint;
  Object.entries(spec.collections).forEach(([field, idKey]) => {
    hint[field] = (Array.isArray(state[field]) ? state[field] : [])
      .filter((r) => isPlainObject(r) && r[idKey] != null)
      .map((r) => String(r[idKey]));
  });
  return hint;
}

// ------------------------------------------------------------------- stamps

function emptyMeta() {
  return { stamps: {}, deleted: {}, shadow: {} };
}

/**
 * Compares the current state against the content we last saw and records what
 * changed. Everything new or edited is stamped `now`; everything that vanished
 * becomes a tombstone, so a delete here does not get resurrected by a stale
 * copy on another machine.
 */
function stampLocalChanges(storeKey, state, meta, now) {
  // A store added in a later version has no metadata yet; treat it as first
  // sight rather than throwing.
  const from = meta || emptyMeta();
  const next = {
    stamps: { ...(from.stamps || {}) },
    deleted: { ...(from.deleted || {}) },
    shadow: {}
  };
  const previousShadow = from.shadow || {};
  const flat = flatten(storeKey, state);

  Object.keys(flat).forEach((path) => {
    const fingerprint = stable(flat[path]);
    next.shadow[path] = fingerprint;
    if (previousShadow[path] !== fingerprint) {
      next.stamps[path] = now;
      // Re-adding something previously deleted clears the tombstone.
      delete next.deleted[path];
    }
  });

  Object.keys(previousShadow).forEach((path) => {
    if (flat[path] === undefined) {
      next.deleted[path] = now;
      delete next.stamps[path];
    }
  });

  return next;
}

/**
 * True the first time we ever look at a store. Everything present looks "new",
 * which is right: it should all be uploaded. But nothing may be treated as
 * deleted, because we have no prior knowledge to say it ever existed.
 */
function isFirstSight(meta) {
  return !meta || !meta.shadow || Object.keys(meta.shadow).length === 0;
}

// -------------------------------------------------------------------- merge

/**
 * Three-way-ish merge of two stamped states. Later stamp wins; a tombstone wins
 * over any edit older than it. `deviceId` only breaks exact ties, so the same
 * two inputs always produce the same output on both machines.
 */
function mergeStore(storeKey, local, remote) {
  const localFlat = flatten(storeKey, local.state);
  const remoteFlat = flatten(storeKey, remote.state);
  const localMeta = local.meta || emptyMeta();
  const remoteMeta = remote.meta || emptyMeta();

  const paths = new Set([
    ...Object.keys(localFlat),
    ...Object.keys(remoteFlat),
    ...Object.keys(localMeta.deleted || {}),
    ...Object.keys(remoteMeta.deleted || {})
  ]);

  const mergedFlat = {};
  const stamps = {};
  const deleted = {};
  let pulled = 0; // rows the merge changed relative to what this device had
  let pushed = 0; // rows the merge changed relative to what the cloud had

  paths.forEach((path) => {
    const lStamp = (localMeta.stamps || {})[path] || 0;
    const rStamp = (remoteMeta.stamps || {})[path] || 0;
    const lDead = (localMeta.deleted || {})[path] || 0;
    const rDead = (remoteMeta.deleted || {})[path] || 0;

    const deadAt = Math.max(lDead, rDead);
    const liveAt = Math.max(lStamp, rStamp);

    if (deadAt > 0 && deadAt >= liveAt) {
      deleted[path] = deadAt;
      return;
    }

    let winner;
    if (rStamp > lStamp) winner = 'remote';
    else if (lStamp > rStamp) winner = 'local';
    else winner = local.deviceId <= remote.deviceId ? 'local' : 'remote';

    const value = winner === 'remote' ? remoteFlat[path] : localFlat[path];
    const fallback = winner === 'remote' ? localFlat[path] : remoteFlat[path];
    let chosen = value !== undefined ? value : fallback;
    if (chosen === undefined) return;

    // Counters combine rather than compete.
    if ((MONOTONIC[storeKey] || []).indexOf(path) !== -1) {
      chosen = mergeCounters(localFlat[path], remoteFlat[path]);
    }

    mergedFlat[path] = chosen;
    stamps[path] = liveAt;
    if (deadAt > 0) deleted[path] = deadAt;

    if (stable(chosen) !== stable(localFlat[path])) pulled += 1;
    if (stable(chosen) !== stable(remoteFlat[path])) pushed += 1;
  });

  // Rows that only ever existed on one side also count as movement.
  Object.keys(localMeta.deleted || {}).forEach((path) => {
    if (deleted[path] && remoteFlat[path] !== undefined) pushed += 1;
  });
  Object.keys(remoteMeta.deleted || {}).forEach((path) => {
    if (deleted[path] && localFlat[path] !== undefined) pulled += 1;
  });

  const state = unflatten(storeKey, mergedFlat, orderOf(storeKey, local.state));

  return { state, meta: { stamps, deleted, shadow: {} }, pulled, pushed };
}

/** Merges every known store. `local`/`remote` are `{ [storeKey]: state }`. */
function mergeAll({ localStates, localMetas, remoteStates, remoteMetas, localDeviceId, remoteDeviceId }) {
  const states = {};
  const metas = {};
  let pulled = 0;
  let pushed = 0;

  Object.keys(STORES).forEach((storeKey) => {
    const result = mergeStore(
      storeKey,
      { state: localStates[storeKey], meta: localMetas[storeKey], deviceId: localDeviceId },
      { state: remoteStates[storeKey], meta: remoteMetas[storeKey], deviceId: remoteDeviceId }
    );
    states[storeKey] = result.state;
    metas[storeKey] = result.meta;
    pulled += result.pulled;
    pushed += result.pushed;
  });

  return { states, metas, pulled, pushed };
}

/** Recomputes shadows so the next local scan diffs against what we just wrote. */
function reshadow(states, metas) {
  const out = {};
  Object.keys(STORES).forEach((storeKey) => {
    const meta = metas[storeKey] || emptyMeta();
    const flat = flatten(storeKey, states[storeKey]);
    const shadow = {};
    Object.keys(flat).forEach((path) => (shadow[path] = stable(flat[path])));
    out[storeKey] = { stamps: meta.stamps || {}, deleted: meta.deleted || {}, shadow };
  });
  return out;
}

/** Drops tombstones older than 90 days so the sidecar cannot grow forever. */
function pruneMetas(metas, now, maxAgeMs = 90 * 24 * 60 * 60 * 1000) {
  const out = {};
  Object.keys(metas || {}).forEach((storeKey) => {
    const meta = metas[storeKey] || emptyMeta();
    const deleted = {};
    Object.entries(meta.deleted || {}).forEach(([path, ts]) => {
      if (now - ts < maxAgeMs) deleted[path] = ts;
    });
    out[storeKey] = { stamps: meta.stamps || {}, deleted, shadow: meta.shadow || {} };
  });
  return out;
}

module.exports = {
  STORES,
  storeKeys: () => Object.keys(STORES),
  flatten,
  unflatten,
  orderOf,
  stable,
  emptyMeta,
  isFirstSight,
  stampLocalChanges,
  mergeStore,
  mergeAll,
  reshadow,
  pruneMetas
};
