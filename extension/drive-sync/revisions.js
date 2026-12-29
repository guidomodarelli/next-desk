/**
 * Relojes por instalación que comparten los espacios y su organización en secciones.
 * @module drive-sync/revisions
 */

import { signature } from "../workspace-model.js";

const SYNC_ID = /^[a-zA-Z0-9_-]{1,120}$/;
const emptyDictionary = () => Object.create(null);

export function validId(value) {
  return typeof value === "string" && SYNC_ID.test(value) &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, value);
}

/** Comprueba que la revisión incluya a la instalación que publica el documento. */
export function readClock(value, publisher) {
  const clock = value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
  if (!clock.some(([actor]) => actor === publisher) ||
    clock.some(([actor, counter]) => !validId(actor) || !Number.isSafeInteger(counter) || counter < 1)) {
    throw new Error("Invalid Next Desk revision clock");
  }
  return Object.fromEntries(clock);
}

/** Lee la hora de Drive en que se eliminó un elemento. Las versiones hasta la 0.7.0 no la publican. */
export function readRemoval(record) {
  return record.value === null && Number.isSafeInteger(record.removedAt) && record.removedAt > 0
    ? { removedAt: record.removedAt } : {};
}

export function mergeClocks(clocks) {
  const merged = emptyDictionary();
  for (const clock of clocks) {
    for (const [actor, counter] of Object.entries(clock)) {
      merged[actor] = Math.max(merged[actor] ?? 0, counter);
    }
  }
  return merged;
}

export function covers(first, second) {
  return Object.entries(second).every(([actor, counter]) => (first[actor] ?? 0) >= counter);
}

function dominates(first, second) {
  return covers(first, second) && Object.entries(first).some(([actor, counter]) => counter > (second[actor] ?? 0));
}

export function addRecord(owned, actor, id, value, previous) {
  const clock = mergeClocks([previous ?? {}, owned[id]?.clock ?? {}]);
  clock[actor] = (clock[actor] ?? 0) + 1;
  owned[id] = { id, clock, value };
}

export function getDistinctHeads(records) {
  const heads = records.filter((candidate) =>
    !records.some((other) => other !== candidate && dominates(other.clock, candidate.clock)));
  return new Map(heads.map((record) => [signature(record.value), record]));
}

/** Agrupa las revisiones propias y remotas de cada elemento. */
export function groupRecords(records) {
  const groups = new Map();
  for (const record of records) {
    const group = groups.get(record.id) ?? [];
    group.push(record);
    groups.set(record.id, group);
  }
  return groups;
}

/** Ordena las versiones vigentes igual en todas las instalaciones. Una edición prevalece sobre una eliminación. */
export function liveHeads(heads) {
  return [...heads.entries()].filter(([, record]) => record.value !== null)
    .sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0);
}
