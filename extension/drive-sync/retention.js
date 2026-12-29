/**
 * Limpia de Drive las eliminaciones que ya conocen todas las instalaciones y retira
 * los archivos de las que dejaron de sincronizar.
 *
 * Las comparaciones entre instalaciones usan la hora de Drive, no la de cada equipo.
 * @module drive-sync/retention
 */
import { reconcileWorkspaces, SYNC_FORMAT_VERSION, wasObserved } from "./model.js";
import { dropAbsentEntries, reconcileOrganization } from "./organization.js";
import { covers } from "./revisions.js";
import { signature } from "../workspace-model.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const INACTIVE_MS = 7 * DAY_MS;
// Cubre la señal diaria y el atraso posible de la hora de Drive conocida al eliminar.
const ACKNOWLEDGED_MS = 2 * DAY_MS;
// Otro equipo puede retirar el archivo segundos después de una subida que no llegó a leer.
const CONFIRMED_MS = 60 * 1000;

/** Renueva una vez por día la señal que distingue a una instalación activa sin cambios. */
function nextSignal(seenAt, now) {
  return seenAt && now >= seenAt && now - seenAt < DAY_MS ? seenAt : now;
}

/**
 * Arma el documento de esta instalación. Sin cambios ni señal pendiente, es igual al publicado.
 * Cada escritura aumenta `revision`, para que una baja indique hasta dónde se leyó el archivo.
 */
export function createDocument(state, published, now = Date.now()) {
  const organization = Object.values(state.organization.owned);
  const content = {
    version: SYNC_FORMAT_VERSION, actor: state.actor, records: Object.values(state.owned),
    ...(organization.length && { organization }), seenAt: nextSignal(published?.seenAt, now),
    ...(state.retired.length && { retired: state.retired }), ...(state.deferred.length && { deferred: state.deferred }),
  };
  const current = { ...content, revision: published?.revision ?? 0 };
  return published && signature(comparable(current)) === signature(comparable(published))
    ? current : { ...current, revision: Math.max(current.revision, state.revision ?? 0) + 1 };
}

function comparable({ actor, records, organization = [], seenAt, retired = [], deferred = [], revision }) {
  return { actor, records, organization, seenAt, retired, deferred, revision };
}

function mapParts(state, update) {
  return { ...update(state), organization: update(state.organization ?? {}) };
}

/** Registra que los cambios se subieron, pero los recuerda hasta confirmar que el archivo sigue en Drive. */
export function markUploaded(state, { revision }, now = Date.now()) {
  if (!state.unsent.length && !state.organization.unsent.length) return { ...state, revision };
  return { ...mapParts(state, (part) => ({
    ...part, unsent: [], unconfirmed: { ...part.unconfirmed, ...Object.fromEntries(part.unsent.map((id) => [id, revision])) },
  })), revision, uploadedAt: now };
}

/** Olvida los cambios subidos cuando su archivo permaneció en Drive. */
export function confirmUpload(state, published, now = Date.now()) {
  if (!published || Math.abs(now - (state.uploadedAt ?? 0)) < CONFIRMED_MS) return state;
  return mapParts(state, (part) => ({ ...part, unconfirmed: {} }));
}

/** Cambios locales que ningún equipo llegó a leer antes de retirar el archivo. */
function pendingIds(part, absorbedRevision) {
  const unread = Object.entries(part?.unconfirmed ?? {}).filter(([, revision]) => revision > absorbedRevision);
  return [...part?.unsent ?? [], ...unread.map(([id]) => id)];
}

/** Une las bajas que conoce cada equipo. */
function mergeRetired(entries) {
  const revisions = new Map();
  for (const { actor, revision } of entries) revisions.set(actor, Math.max(revisions.get(actor) ?? 0, revision));
  return [...revisions].map(([actor, revision]) => ({ actor, revision }))
    .sort((first, second) => first.actor < second.actor ? -1 : 1);
}

function recordsById(documents, part) {
  const groups = new Map();
  for (const document of documents) {
    for (const record of document[part] ?? []) groups.set(record.id, [...groups.get(record.id) ?? [], record]);
  }
  return groups;
}

function lastRemoval(records) {
  return Math.max(0, ...records.map((record) => record?.removedAt ?? 0));
}

/** Olvida las eliminaciones que todas las instalaciones activas ya aplicaron. */
function expireRemovals({ observed, owned }, devices, part, now) {
  const remote = recordsById(devices.map(({ document }) => document), part);
  const expired = new Set();
  for (const id of new Set([...Object.keys(observed), ...Object.keys(owned), ...remote.keys()])) {
    // Esta instalación todavía no la aplicó, por ejemplo porque el espacio está abierto.
    if (observed[id] && !observed[id].removedAt) continue;
    const published = [...remote.get(id) ?? [], ...owned[id] ? [owned[id]] : []];
    if (published.some((record) => record.value !== null || !record.removedAt)) continue;
    const removedAt = lastRemoval([...published, observed[id]]);
    if (!removedAt || now - removedAt < INACTIVE_MS) continue;
    const acknowledged = devices.every(({ modifiedAt, document }) =>
      document.seenAt && modifiedAt - removedAt >= ACKNOWLEDGED_MS && !document.deferred.includes(id));
    if (acknowledged) expired.add(id);
  }
  const keep = (records) => Object.fromEntries(Object.entries(records).filter(([id]) => !expired.has(id)));
  return { observed: keep(observed), owned: keep(owned), expired };
}

/** Fecha las eliminaciones y deja de publicar las versiones que reemplazaron. */
function settleRemovals(previous, { observed, owned }, isRemoved, devices, part, actor, now) {
  const remote = recordsById(devices.map(({ document }) => document), part);
  const settled = { observed: { ...observed }, owned: { ...owned } };
  const unsent = new Set(previous.unsent);
  for (const [id, record] of Object.entries(owned)) {
    if (record.clock[actor] !== previous.owned?.[id]?.clock[actor]) unsent.add(id);
  }
  for (const id of Object.keys(observed).filter(isRemoved)) {
    if (owned[id] && owned[id].value !== null) delete settled.owned[id];
    if (!now) continue;
    // Una eliminación sin subir se fecha de nuevo: los demás equipos todavía no pudieron verla.
    const known = unsent.has(id) ? 0 : lastRemoval([...remote.get(id) ?? [], previous.observed?.[id], previous.owned?.[id]]);
    const removedAt = known || now;
    settled.observed[id] = { ...observed[id], removedAt };
    if (settled.owned[id]) settled.owned[id] = { ...owned[id], removedAt };
  }
  return { ...settled, unsent: [...unsent] };
}

/**
 * Prepara una instalación retirada para tomar lo que hay en Drive.
 * Conserva los espacios abiertos y lo que se creó o cambió sin llegar a subirse.
 */
async function rejoin(state, workspaces, catalog, documents, openIds, absorbedRevision) {
  const remoteIds = new Set(recordsById(documents, "records").keys());
  const unsent = new Set(pendingIds(state, absorbedRevision));
  const observed = {};
  const kept = [];
  for (const workspace of workspaces) {
    const { id } = workspace;
    const pending = unsent.has(id) || !await wasObserved(state.observed[id], workspace);
    if (pending || openIds.has(id) || remoteIds.has(id)) kept.push(workspace);
  }
  const keptIds = new Set(kept.map(({ id }) => id));
  for (const [id, entry] of Object.entries(state.observed)) {
    if (!keptIds.has(id) && !remoteIds.has(id)) continue;
    // Sin huella, la reconciliación vuelve a publicar el cambio que no se había subido.
    observed[id] = unsent.has(id) ? { ...entry, fingerprint: "" } : entry;
  }
  const organized = dropAbsentEntries({ ...state.organization, unsent: pendingIds(state.organization, absorbedRevision) }, catalog, documents, keptIds);
  return {
    workspaces: kept, catalog: organized.catalog,
    state: {
      ...state, actor: crypto.randomUUID(), fileId: null, fileCreated: false, observed, owned: {}, unsent: [], unconfirmed: {}, revision: 0,
      organization: organized.organization,
    },
  };
}

async function reconcile(state, workspaces, catalog, documents, openIds) {
  const spaces = await reconcileWorkspaces(state, workspaces, documents, openIds);
  const { catalog: organized, organization } =
    reconcileOrganization(state, catalog, documents, new Set(spaces.workspaces.map(({ id }) => id)));
  return { ...spaces, catalog: organized, organization };
}

/** Comprueba que esta instalación ya tenga todo lo que publicó otra. */
function isAbsorbed(document, { observed, organization, workspaces }) {
  const ids = new Set(workspaces.map(({ id }) => id));
  const known = (entries, record) => entries[record.id] && covers(entries[record.id].clock, record.clock);
  return document.records.every((record) => known(observed, record)) &&
    document.organization.every((record) => known(organization.observed, record) ||
      // Una ubicación no se aplica nunca si ya no existe el espacio o se eliminó la sección.
      (record.id.startsWith("placement:") && (!ids.has(record.id.slice("placement:".length)) ||
        organization.observed[`section:${record.value}`]?.value === null)));
}

/**
 * Combina los datos locales con los de las demás instalaciones y decide qué se puede limpiar.
 * @param {object} input
 * @param {object} input.state Estado de sincronización de esta instalación.
 * @param {object[]} input.workspaces Espacios locales.
 * @param {object} input.catalog Catálogo local.
 * @param {{modifiedAt: number, document: object}[]} input.devices Archivos validados de las demás instalaciones.
 * @param {Set<string>} input.openIds Espacios abiertos.
 * @param {boolean} input.published Si Drive conserva el archivo de esta instalación.
 * @param {number} input.now Última hora conocida de Drive, o `0` si todavía no hay archivos.
 * @returns {Promise<object>} Datos combinados, estado nuevo e `inactive`: los archivos que se
 * pueden borrar **después** de subir el estado, porque su contenido pasa a publicarlo esta instalación.
 */
export async function synchronizeDevices({ state, workspaces, catalog, devices, openIds, published, now }) {
  const documents = devices.map(({ document }) => document);
  let current = { state, workspaces, catalog };
  const retired = mergeRetired([...state.retired ?? [], ...documents.flatMap((document) => document.retired)]);
  const departure = retired.find((entry) => entry.actor === state.actor);
  if (!published && departure) {
    current = await rejoin(state, workspaces, catalog, documents, openIds, departure.revision);
  }
  const { actor } = current.state;

  const spaces = expireRemovals(current.state, devices, "records", now);
  const sections = expireRemovals({ observed: {}, owned: {}, ...current.state.organization }, devices, "organization", now);
  const available = devices.map((device) => ({ ...device, document: {
    ...device.document,
    records: device.document.records.filter(({ id }) => !spaces.expired.has(id)),
    organization: device.document.organization.filter(({ id }) => !sections.expired.has(id)),
  } }));
  const base = {
    ...current.state, observed: spaces.observed, owned: spaces.owned,
    organization: { ...current.state.organization, observed: sections.observed, owned: sections.owned },
  };

  let merged = await reconcile(base, current.workspaces, current.catalog, available.map(({ document }) => document), openIds);
  const inactive = available.filter(({ modifiedAt, document }) =>
    // Hasta la 0.7.0 no hay señal diaria y el equipo no sabría reincorporarse: reviviría lo eliminado.
    document.seenAt && modifiedAt && now - modifiedAt > INACTIVE_MS && isAbsorbed(document, merged));
  if (inactive.length) {
    // Sin esos archivos, esta instalación pasa a publicar lo que solo estaba en ellos.
    const active = available.filter((device) => !inactive.includes(device)).map(({ document }) => document);
    const { conflictCount } = merged;
    merged = await reconcile({ ...base, ...merged }, merged.workspaces, merged.catalog, active, openIds);
    merged.conflictCount += conflictCount;
  }

  const ids = new Set(merged.workspaces.map(({ id }) => id));
  const { conflictCount, deferredCount, deferred } = merged;
  return {
    workspaces: merged.workspaces, catalog: merged.catalog, conflictCount,
    inactive: inactive.map(({ fileId, modifiedAt }) => ({ fileId, modifiedAt })),
    state: {
      ...base, deferredCount, deferred,
      ...settleRemovals(base, merged, (id) => !ids.has(id), available, "records", actor, now),
      organization: {
        ...base.organization,
        ...settleRemovals(base.organization, merged.organization,
          (key) => merged.organization.observed[key].value === null, available, "organization", actor, now),
      },
      retired: mergeRetired([
        ...retired, ...inactive.map(({ document }) => ({ actor: document.actor, revision: document.revision })),
      ]),
    },
  };
}
