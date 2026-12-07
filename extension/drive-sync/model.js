import { NAME_LIMIT, readWorkspace } from "../workspace-model.js";

export const DRIVE_SYNC_STATE = "driveSync";
export const DRIVE_SYNC_STATUS = "driveSyncStatus";
export const DRIVE_SYNC_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
export const SYNC_FORMAT_VERSION = 1;

const SYNC_ID = /^[a-zA-Z0-9_-]{1,120}$/;
const CONFLICT_SUFFIX = " (conflicto)";

const signature = (value) => JSON.stringify(value);
const emptyDictionary = () => Object.create(null);

export function newSyncState() {
  return {
    actor: crypto.randomUUID(),
    enabled: false,
    account: null,
    fileId: null,
    fileCreated: false,
    observed: {},
    owned: {},
    lastSyncedAt: null,
    deferredCount: 0,
  };
}

function validId(value) {
  return typeof value === "string" && SYNC_ID.test(value) &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, value);
}

/** Validates a device document before any of its contents can change local workspaces. */
export function readSyncDocument(document) {
  if (document?.version !== SYNC_FORMAT_VERSION || !validId(document.actor) || !Array.isArray(document.records)) {
    throw new Error("Invalid Next Desk sync document");
  }

  const ids = new Set();
  const records = document.records.map((record) => {
    if (!record || !validId(record.id) || ids.has(record.id) ||
      !record.clock || typeof record.clock !== "object" || Array.isArray(record.clock)) {
      throw new Error("Invalid Next Desk workspace revision");
    }
    ids.add(record.id);
    const clock = Object.entries(record.clock);
    if (!clock.length || !clock.some(([actor]) => actor === document.actor) ||
      clock.some(([actor, counter]) => !validId(actor) || !Number.isSafeInteger(counter) || counter < 1)) {
      throw new Error("Invalid Next Desk revision clock");
    }
    return {
      id: record.id,
      clock: Object.fromEntries(clock),
      value: record.value === null ? null : readWorkspace(record.value, record.id),
    };
  });
  return { actor: document.actor, records };
}

function mergeClocks(clocks) {
  const merged = emptyDictionary();
  for (const clock of clocks) {
    for (const [actor, counter] of Object.entries(clock)) {
      merged[actor] = Math.max(merged[actor] ?? 0, counter);
    }
  }
  return merged;
}

function covers(first, second) {
  return Object.entries(second).every(([actor, counter]) => (first[actor] ?? 0) >= counter);
}

function dominates(first, second) {
  return covers(first, second) && Object.entries(first).some(([actor, counter]) => counter > (second[actor] ?? 0));
}

function addRecord(owned, actor, id, value, previous) {
  const clock = mergeClocks([previous ?? {}, owned[id]?.clock ?? {}]);
  clock[actor] = (clock[actor] ?? 0) + 1;
  owned[id] = { id, clock, value };
}

async function digest(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function makeConflictId(workspaceId, content) {
  return `conflict-${await digest(`${workspaceId}\n${content}`)}`;
}

function getDistinctHeads(records) {
  const heads = records.filter((candidate) =>
    !records.some((other) => other !== candidate && dominates(other.clock, candidate.clock)));
  return new Map(heads.map((record) => [signature(record.value), record]));
}

/**
 * Reconciles device-owned revisions without allowing one device to overwrite
 * another device's document. A live edit wins over a concurrent deletion and
 * divergent live edits become deterministic conflict copies.
 *
 * Remote values wait while their workspace window is open, so a sync never
 * closes live tabs or mistakes their unchanged state for a new local edit.
 */
export async function reconcileWorkspaces(state, workspaces, remoteDocuments, openIds) {
  const local = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  const observed = { ...state.observed };
  const owned = { ...state.owned };
  const actor = state.actor;

  for (const id of new Set([...local.keys(), ...Object.keys(observed)])) {
    const value = local.get(id) ?? null;
    const fingerprint = await digest(signature(value));
    if (observed[id]?.fingerprint === fingerprint) continue;
    addRecord(owned, actor, id, value, observed[id]?.clock);
    observed[id] = { fingerprint, clock: owned[id].clock };
  }

  const candidates = new Map();
  for (const record of [...Object.values(owned), ...remoteDocuments.flatMap((document) => document.records)]) {
    const records = candidates.get(record.id) ?? [];
    records.push(record);
    candidates.set(record.id, records);
  }

  // An absent device file is not a deletion. Re-publish the last observed
  // revision if none of the available device documents still carries it.
  for (const [id, previous] of Object.entries(observed)) {
    const records = candidates.get(id) ?? [];
    if (covers(mergeClocks(records.map((record) => record.clock)), previous.clock)) continue;
    addRecord(owned, actor, id, local.get(id) ?? null, previous.clock);
    candidates.set(id, [...records, owned[id]]);
  }

  let deferredCount = 0;
  let conflictCount = 0;
  for (const [id, records] of candidates) {
    const heads = getDistinctHeads(records);
    const live = [...heads.entries()].filter(([, record]) => record.value !== null);
    live.sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0);
    const winner = live[0]?.[1] ?? heads.values().next().value;
    const clock = mergeClocks(records.map((record) => record.clock));

    for (const [content, record] of live.slice(1)) {
      const copyId = await makeConflictId(id, content);
      if (candidates.has(copyId) || observed[copyId]) continue;
      const name = record.value.name.slice(0, NAME_LIMIT - CONFLICT_SUFFIX.length) + CONFLICT_SUFFIX;
      const copy = { ...record.value, id: copyId, name };
      addRecord(owned, actor, copyId, copy, {});
      observed[copyId] = { fingerprint: await digest(signature(copy)), clock: owned[copyId].clock };
      local.set(copyId, copy);
      conflictCount += 1;
    }

    const winningSignature = signature(winner.value);
    if (openIds.has(id) && winningSignature !== signature(local.get(id) ?? null)) {
      deferredCount += 1;
      continue;
    }
    if (winner.value === null) local.delete(id);
    else local.set(id, winner.value);
    observed[id] = { fingerprint: await digest(winningSignature), clock };
  }

  return { workspaces: [...local.values()], observed, owned, deferredCount, conflictCount };
}
