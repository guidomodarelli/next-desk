import { NAME_LIMIT, readWorkspace, signature } from "../workspace-model.js";
import { readOrganization } from "./organization.js";
import {
  addRecord, covers, getDistinctHeads, groupRecords, liveHeads, mergeClocks, readClock, readRemoval, validId,
} from "./revisions.js";

export const DRIVE_SYNC_STATE = "driveSync";
export const DRIVE_SYNC_STATUS = "driveSyncStatus";
export const DRIVE_SYNC_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
export const SYNC_FORMAT_VERSION = 1;

const CONFLICT_SUFFIX = " (conflicto)";
const CONFLICT_PREFIX = "conflict-";

export function newSyncState() {
  return {
    actor: crypto.randomUUID(),
    enabled: false,
    account: null,
    fileId: null,
    fileCreated: false,
    observed: {},
    owned: {},
    organization: { observed: {}, owned: {} },
    lastSyncedAt: null,
    deferredCount: 0,
  };
}

function readIds(ids = []) {
  if (!Array.isArray(ids) || !ids.every(validId)) throw new Error("Invalid Next Desk device identifiers");
  return ids;
}

function readRevision(revision = 0) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid Next Desk document revision");
  return revision;
}

/** Instalaciones dadas de baja, con la última revisión de su archivo que otra llegó a leer. */
function readRetired(retired = []) {
  if (!Array.isArray(retired) || !retired.every((entry) => validId(entry?.actor))) {
    throw new Error("Invalid Next Desk retired devices");
  }
  return retired.map(({ actor, revision }) => ({ actor, revision: readRevision(revision) }));
}

/** Validates a device document before any of its contents can change local workspaces. */
export function readSyncDocument(document) {
  if (document?.version !== SYNC_FORMAT_VERSION || !validId(document.actor) || !Array.isArray(document.records)) {
    throw new Error("Invalid Next Desk sync document");
  }

  const ids = new Set();
  const records = document.records.map((record) => {
    if (!record || !validId(record.id) || ids.has(record.id)) {
      throw new Error("Invalid Next Desk workspace revision");
    }
    ids.add(record.id);
    return {
      id: record.id,
      clock: readClock(record.clock, document.actor),
      value: record.value === null ? null : readWorkspace(record.value, record.id),
      ...readRemoval(record),
    };
  });
  return {
    actor: document.actor, records, organization: readOrganization(document.organization, document.actor),
    seenAt: Number.isSafeInteger(document.seenAt) && document.seenAt > 0 ? document.seenAt : 0,
    revision: readRevision(document.revision), retired: readRetired(document.retired), deferred: readIds(document.deferred),
  };
}

async function digest(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** El primer identificador es el vigente. El segundo es el que usaban las versiones hasta la 0.6.2. */
function conflictIds(workspace) {
  return Promise.all([signature(workspace), JSON.stringify(readWorkspace(workspace, workspace.id))].map(async (content) =>
    `${CONFLICT_PREFIX}${await digest(`${workspace.id}\n${content}`)}`));
}

/** Las versiones hasta la 0.6.2 calculaban la huella con el orden de campos del documento. */
export async function wasObserved(observed, value) {
  if (!observed) return false;
  if (observed.fingerprint === await digest(signature(value))) return true;
  if (!value) return false;
  try {
    return observed.fingerprint === await digest(JSON.stringify(readWorkspace(value, value.id)));
  } catch {
    // Un espacio local que el formato ya no admite cuenta como modificado.
    return false;
  }
}

function isConflictCopy(workspace) {
  return workspace.id.startsWith(CONFLICT_PREFIX) && workspace.name.endsWith(CONFLICT_SUFFIX);
}

/** Cambiar de pestaña, moverla o agruparla no justifica una copia: no se pierde ninguna página. */
function includesPages(workspace, candidate) {
  const urls = new Set(workspace.snapshot.tabs.map((tab) => tab.url));
  return candidate.snapshot.tabs.every((tab) => urls.has(tab.url));
}

/**
 * Reconciles device-owned revisions without allowing one device to overwrite
 * another device's document. A live edit wins over a concurrent deletion,
 * except for conflict copies that keep their generated name, and
 * divergent live edits become deterministic conflict copies.
 *
 * Remote values wait while their workspace window is open, so a sync never
 * closes live tabs or mistakes their unchanged state for a new local edit.
 * An edit made in an open window since the last sync supersedes concurrent
 * revisions, which are copied once. Otherwise every device picks the same winner.
 */
export async function reconcileWorkspaces(state, workspaces, remoteDocuments, openIds) {
  const local = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  const observed = { ...state.observed };
  const owned = { ...state.owned };
  const actor = state.actor;
  const edited = new Set();

  for (const id of new Set([...local.keys(), ...Object.keys(observed)])) {
    const value = local.get(id) ?? null;
    if (await wasObserved(observed[id], value)) continue;
    const fingerprint = await digest(signature(value));
    addRecord(owned, actor, id, value, observed[id]?.clock);
    edited.add(id);
    observed[id] = { fingerprint, clock: owned[id].clock };
  }

  const candidates = groupRecords([...Object.values(owned), ...remoteDocuments.flatMap((document) => document.records)]);

  // An absent device file is not a deletion. Re-publish the last observed
  // revision if none of the available device documents still carries it.
  for (const [id, previous] of Object.entries(observed)) {
    const records = candidates.get(id) ?? [];
    if (covers(mergeClocks(records.map((record) => record.clock)), previous.clock)) continue;
    addRecord(owned, actor, id, local.get(id) ?? null, previous.clock);
    candidates.set(id, [...records, owned[id]]);
  }

  const deferred = [];
  let conflictCount = 0;
  for (const [id, records] of candidates) {
    const heads = getDistinctHeads(records);
    const live = liveHeads(heads);
    const current = local.get(id);
    const liveEdit = openIds.has(id) && edited.has(id) && current && heads.size > 1 ? heads.get(signature(current)) : undefined;
    // Las versiones hasta la 0.6.2 republican las copias que reciben y anulaban su eliminación.
    const removal = heads.get(signature(null));
    const removedCopy = removal && live.every(([, record]) => isConflictCopy(record.value));
    const winner = liveEdit ?? (removedCopy ? removal : live[0]?.[1]) ?? heads.values().next().value;
    let clock = mergeClocks(records.map((record) => record.clock));

    for (const [, record] of winner.value ? live : []) {
      if (record === winner || (record.value.name === winner.value.name && includesPages(winner.value, record.value))) continue;
      // Una copia sin renombrar converge a una versión. Copiarla otra vez multiplicaría los espacios.
      if (isConflictCopy(record.value) && isConflictCopy(winner.value)) continue;
      const ids = await conflictIds(record.value);
      if (ids.some((candidate) => candidates.has(candidate) || observed[candidate])) continue;
      const [copyId] = ids;
      const name = record.value.name.slice(0, NAME_LIMIT - CONFLICT_SUFFIX.length) + CONFLICT_SUFFIX;
      const copy = { ...record.value, id: copyId, name };
      addRecord(owned, actor, copyId, copy, {});
      observed[copyId] = { fingerprint: await digest(signature(copy)), clock: owned[copyId].clock };
      local.set(copyId, copy);
      conflictCount += 1;
    }

    if (liveEdit) {
      // Publicar una revisión que cubra a las demás evita repetir el conflicto en cada navegación.
      addRecord(owned, actor, id, winner.value, clock);
      clock = owned[id].clock;
    }

    const winningSignature = signature(winner.value);
    const unchanged = winningSignature === signature(current ?? null);
    if (openIds.has(id) && !unchanged) {
      deferred.push(id);
      continue;
    }
    if (winner.value === null) local.delete(id);
    else if (!unchanged) local.set(id, winner.value);
    observed[id] = { fingerprint: await digest(winningSignature), clock };
  }

  return { workspaces: [...local.values()], observed, owned, deferred, deferredCount: deferred.length, conflictCount };
}
