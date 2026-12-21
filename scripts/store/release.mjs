/**
 * Coordina la carga y el envío a revisión sin cancelar entregas anteriores.
 * @module store/release
 */
import { setTimeout as delay } from "node:timers/promises";
import { StoreError } from "./client.mjs";
import { compareVersions } from "./version.mjs";

const PUBLISHED = "PUBLISHED";
const PENDING = "PENDING_REVIEW";
const PROCESSING = "IN_PROGRESS";
const UPLOADED = "SUCCEEDED";
const POLL_INTERVAL_MS = 3_000;
const MAX_POLLS = 20;

function versionOf(revision) {
  const channels = revision?.distributionChannels;
  if (channels?.length !== 1 || !channels[0]?.crxVersion) {
    throw new StoreError("unknown-version", "Revisá los canales de distribución. No se identificó una versión única.");
  }
  return channels[0].crxVersion;
}

async function waitForUpload(store) {
  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    await delay(POLL_INTERVAL_MS);
    const { lastAsyncUploadState } = await store.status();
    if (lastAsyncUploadState === UPLOADED) return;
    if (lastAsyncUploadState === "FAILED") throw new StoreError("upload-failed", "Google rechazó la carga del ZIP.");
    if (lastAsyncUploadState !== PROCESSING) break;
  }
  throw new StoreError("upload-unknown", "Google no confirmó la carga del ZIP. Consultá el borrador antes de volver a enviarlo.");
}

/**
 * Consulta la ficha en modo manual. Un push solo puede proponer una versión más nueva.
 * @param {ReturnType<import("./client.mjs").chromeWebStore>} store Cliente autenticado para la extensión.
 * @param {string} version Versión del ZIP verificado en CI.
 * @param {Buffer} [archive] Si se omite, la consulta es de solo lectura.
 * @returns {Promise<string>} Estado comprobado para el resumen de GitHub Actions.
 */
export async function release(store, version, archive) {
  const status = await store.status();
  const published = status?.publishedItemRevisionStatus;
  const submitted = status?.submittedItemRevisionStatus;
  if (published?.state !== PUBLISHED || status.takenDown || status.warned) {
    throw new StoreError("store-blocked", "Revisá la visibilidad y las advertencias de Next Desk en Chrome Web Store.");
  }
  const current = versionOf(published);
  const difference = compareVersions(version, current);
  if (!archive) return `Conexión verificada. Versión pública **${current}**. No se envió ningún paquete.`;
  if (difference <= 0) return `La tienda ya publica **${current}**. Se omitió el envío de **${version}**.`;
  if (submitted) {
    if (submitted.state === PENDING && compareVersions(version, versionOf(submitted)) === 0) {
      return `La versión **${version}** ya está en revisión.`;
    }
    if (!["CANCELLED", "REJECTED"].includes(submitted.state) ||
        compareVersions(version, versionOf(submitted)) <= 0) {
      throw new StoreError("submission-conflict", "Hay otro envío en la tienda. Revisá su estado antes de reejecutar el flujo.");
    }
  }
  if (status.lastAsyncUploadState === PROCESSING) {
    throw new StoreError("upload-conflict", "Hay una carga en curso. Esperá a que se resuelva antes de reejecutar el flujo.");
  }

  const upload = await store.upload(archive);
  if (upload?.uploadState === PROCESSING) {
    await waitForUpload(store);
  } else if (upload?.uploadState !== UPLOADED || upload.crxVersion !== version) {
    throw new StoreError("upload-mismatch", `Google no confirmó el ZIP de la versión ${version}. Revisá el borrador.`);
  }

  const submission = await store.publish();
  if (submission?.state === PENDING) return `**${version}** en revisión. Google la publicará al aprobarla.`;
  if (submission?.state === PUBLISHED) return `Google publicó **${version}**.`;
  throw new StoreError("publish-unknown", `ZIP ${version} cargado. Verificá en el panel si se aceptó el envío a revisión.`);
}
