/**
 * Sincroniza las secciones, su orden y la ubicación de cada espacio.
 * El plegado, el criterio de orden y las fechas siguen siendo propios de cada instalación.
 * @module drive-sync/organization
 */
import { GENERAL_SECTION, INACTIVE_SECTION, orderedSections } from "../workspace-catalog.js";
import { NAME_LIMIT, signature } from "../workspace-model.js";
import {
  addRecord, covers, getDistinctHeads, groupRecords, liveHeads, mergeClocks, readClock, readRemoval, validId,
} from "./revisions.js";

const ORDER_KEY = "order";
const SECTION_PREFIX = "section:";
const PLACEMENT_PREFIX = "placement:";

function isCustomSection(id) {
  return validId(id) && id !== GENERAL_SECTION && id !== INACTIVE_SECTION;
}

function isValidValue(key, value) {
  if (key === ORDER_KEY) {
    return Array.isArray(value) && value.every(validId) && new Set(value).size === value.length &&
      value.includes(GENERAL_SECTION) && !value.includes(INACTIVE_SECTION);
  }
  return key.startsWith(SECTION_PREFIX)
    ? typeof value === "string" && value === value.trim() && value.length > 0 && value.length <= NAME_LIMIT
    : isCustomSection(value);
}

function isValidKey(key) {
  if (key === ORDER_KEY) return true;
  if (typeof key !== "string") return false;
  if (key.startsWith(SECTION_PREFIX)) return isCustomSection(key.slice(SECTION_PREFIX.length));
  return key.startsWith(PLACEMENT_PREFIX) && validId(key.slice(PLACEMENT_PREFIX.length));
}

/**
 * Valida la organización de otra instalación antes de aplicarla.
 * @param {unknown} records Revisiones publicadas. Las versiones anteriores a la 0.6.2 no las incluyen.
 * @param {string} publisher Instalación que publicó el documento.
 * @returns {object[]} Revisiones válidas.
 * @throws {Error} Si alguna revisión está repetida o tiene un formato desconocido.
 */
export function readOrganization(records = [], publisher) {
  if (!Array.isArray(records)) throw new Error("Invalid Next Desk organization");
  const keys = new Set();
  return records.map((record) => {
    if (!isValidKey(record?.id) || keys.has(record.id) ||
      (record.value !== null && !isValidValue(record.id, record.value))) {
      throw new Error("Invalid Next Desk organization revision");
    }
    keys.add(record.id);
    return { id: record.id, clock: readClock(record.clock, publisher), value: record.value, ...readRemoval(record) };
  });
}

function catalogEntries(catalog) {
  const entries = new Map(catalog.sections.map(({ id, name }) => [SECTION_PREFIX + id, name]));
  for (const [workspaceId, sectionId] of Object.entries(catalog.placements)) {
    entries.set(PLACEMENT_PREFIX + workspaceId, sectionId);
  }
  // Sin secciones propias no hay un orden elegido que pueda competir con el de otro equipo.
  if (catalog.sections.length) {
    entries.set(ORDER_KEY, orderedSections(catalog.sections, catalog.generalIndex).map(({ id }) => id));
  }
  return entries;
}

function withoutSections(values, removed) {
  return Object.fromEntries(Object.entries(values ?? {}).filter(([id]) => !removed.has(id)));
}

function applyEntries(catalog, entries, workspaceIds) {
  const names = new Map([...entries].filter(([key]) => key.startsWith(SECTION_PREFIX))
    .map(([key, name]) => [key.slice(SECTION_PREFIX.length), name]));
  const saved = (entries.get(ORDER_KEY) ?? [GENERAL_SECTION]).filter((id) => id === GENERAL_SECTION || names.has(id));
  const order = [...saved, ...[...names.keys()].filter((id) => !saved.includes(id)).sort()];
  const placements = {};
  for (const [key, sectionId] of entries) {
    const workspaceId = key.startsWith(PLACEMENT_PREFIX) && key.slice(PLACEMENT_PREFIX.length);
    if (workspaceId && names.has(sectionId) && workspaceIds.has(workspaceId)) placements[workspaceId] = sectionId;
  }
  const removed = new Set(catalog.sections.map(({ id }) => id).filter((id) => !names.has(id)));
  return {
    ...catalog,
    sections: order.filter((id) => id !== GENERAL_SECTION).map((id) => ({ id, name: names.get(id) })),
    generalIndex: order.indexOf(GENERAL_SECTION),
    placements,
    orders: withoutSections(catalog.orders, removed),
    sorts: withoutSections(catalog.sorts, removed),
    expanded: withoutSections(catalog.expanded, removed),
  };
}

/**
 * Quita lo que ya no está en Drive cuando vuelve una instalación retirada.
 * Conserva las secciones y ubicaciones que cambiaron sin llegar a subirse.
 * @param {object | undefined} organization Revisiones conocidas, con `unsent` para las que no se subieron.
 * @param {object} catalog Catálogo local.
 * @param {object[]} documents Documentos vigentes de las demás instalaciones.
 * @param {Set<string>} workspaceIds Espacios que conserva esta instalación.
 * @returns {{catalog: object, organization: object}} Catálogo y revisiones para volver a combinar.
 */
export function dropAbsentEntries(organization, catalog, documents, workspaceIds) {
  const known = organization?.observed ?? {};
  const unsent = new Set(organization?.unsent);
  const remote = new Set(documents.flatMap((document) => document.organization.map(({ id }) => id)));
  const before = catalogEntries(catalog);
  const isPending = (key) => unsent.has(key) || !known[key] || signature(known[key].value) !== signature(before.get(key) ?? null);
  const kept = applyEntries(catalog, new Map([...before].filter(([key]) =>
    key === ORDER_KEY || remote.has(key) || isPending(key))), workspaceIds);
  const after = catalogEntries(kept);
  const observed = {};
  for (const [key, entry] of Object.entries(known)) {
    if (key === ORDER_KEY && !isPending(key)) {
      // Quitar secciones cambia el orden, pero no es una elección que deba competir con la de Drive.
      observed[key] = { ...entry, value: after.get(key) ?? null };
    } else if (after.has(key) || (remote.has(key) && !before.has(key))) {
      observed[key] = unsent.has(key) ? { ...entry, value: undefined } : entry;
    }
  }
  return { catalog: kept, organization: { observed, owned: {}, unsent: [] } };
}

/**
 * Combina la organización local con la de otras instalaciones sin crear copias en conflicto.
 * Si dos equipos cambian lo mismo a la vez, todos eligen la misma versión.
 * @param {object} state Estado de sincronización, con `organization` ausente antes de la 0.6.2.
 * @param {object} catalog Catálogo local vigente.
 * @param {object[]} remoteDocuments Documentos ya validados de las demás instalaciones.
 * @param {Set<string>} workspaceIds Espacios que quedan en esta instalación después de combinar.
 * @returns {{catalog: object, organization: {observed: object, owned: object}}} Catálogo y revisiones conocidas.
 */
export function reconcileOrganization(state, catalog, remoteDocuments, workspaceIds) {
  const { actor } = state;
  const observed = { ...state.organization?.observed };
  const owned = { ...state.organization?.owned };
  const local = catalogEntries(catalog);

  for (const key of new Set([...local.keys(), ...Object.keys(observed)])) {
    const value = local.get(key) ?? null;
    if (observed[key] && signature(observed[key].value) === signature(value)) continue;
    addRecord(owned, actor, key, value, observed[key]?.clock);
    observed[key] = { value, clock: owned[key].clock };
  }

  const candidates = groupRecords([
    ...Object.values(owned), ...remoteDocuments.flatMap((document) => document.organization ?? []),
  ]);
  // Si falta el archivo que publicó una revisión, esta instalación la vuelve a publicar.
  for (const [key, previous] of Object.entries(observed)) {
    const records = candidates.get(key) ?? [];
    if (covers(mergeClocks(records.map((record) => record.clock)), previous.clock)) continue;
    addRecord(owned, actor, key, previous.value, previous.clock);
    candidates.set(key, [...records, owned[key]]);
  }

  const winners = new Map([...candidates].map(([key, records]) => {
    const heads = getDistinctHeads(records);
    const winner = liveHeads(heads)[0]?.[1] ?? heads.values().next().value;
    return [key, { value: winner.value, clock: mergeClocks(records.map((record) => record.clock)) }];
  }));
  // Una sección ausente puede estar en un archivo que todavía no llegó. Una eliminada sí tiene revisión.
  const orderPending = (winners.get(ORDER_KEY)?.value ?? [])
    .some((id) => id !== GENERAL_SECTION && !winners.has(SECTION_PREFIX + id));
  for (const [key, winner] of winners) {
    if (key === ORDER_KEY && orderPending) continue;
    // Espera al espacio o a la sección que falta. Registrarla ahora la publicaría como quitada.
    const pending = key.startsWith(PLACEMENT_PREFIX) && winner.value !== null &&
      (!workspaceIds.has(key.slice(PLACEMENT_PREFIX.length)) || !winners.get(SECTION_PREFIX + winner.value)?.value);
    if (pending) continue;
    if (winner.value === null) local.delete(key);
    else local.set(key, winner.value);
    observed[key] = winner;
  }

  const merged = applyEntries(catalog, local, workspaceIds);
  if (orderPending) {
    // El orden provisorio no es una elección local: conserva el reloj anterior para no competir con el remoto.
    observed[ORDER_KEY] = {
      value: catalogEntries(merged).get(ORDER_KEY) ?? null, clock: observed[ORDER_KEY]?.clock ?? {},
    };
  }
  const unchanged = signature([...catalogEntries(merged)].sort()) === signature([...catalogEntries(catalog)].sort());
  return { catalog: unchanged ? catalog : merged, organization: { observed, owned } };
}
