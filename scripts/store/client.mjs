/**
 * Accede a un único elemento de la API v2 de Chrome Web Store.
 * @module store/client
 */

const API = "https://chromewebstore.googleapis.com";
const REQUEST_TIMEOUT_MS = 30_000;
const PUBLISH_OPTIONS = { publishType: "DEFAULT_PUBLISH", blockOnWarnings: true };

/** Distingue los diagnósticos aptos para el registro público de sus causas privadas. */
export class StoreError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.code = code;
  }
}

function httpFailure(operation, status) {
  const context = `Chrome Web Store · ${operation} · HTTP ${status}.`;
  if (status === 401 || status === 403) {
    return new StoreError("authorization", `${context} Revisá la cuenta de servicio y sus permisos del publicador.`);
  }
  if (status === 429) return new StoreError("rate-limit", `${context} Se alcanzó el límite de solicitudes de Google.`);
  if (status >= 500) return new StoreError("unavailable", `${context} Google no confirmó la operación.`);
  return new StoreError("rejected", `${context} Revisá el paquete y las advertencias en el panel del desarrollador.`);
}

/**
 * Limita el token al host oficial y evita reenviar una escritura sin conocer el resultado.
 * @param {object} settings Identidad del publicador y credencial efímera.
 * @param {string} settings.publisherId Identificador del publicador de Next Desk.
 * @param {string} settings.extensionId Identificador público de la extensión.
 * @param {string} settings.token Token OAuth de corta duración.
 * @param {typeof fetch} [transport] Transporte HTTP.
 * @returns {object} Operaciones de consulta, carga del ZIP y envío a revisión.
 */
export function chromeWebStore({ publisherId, extensionId, token }, transport = fetch) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(publisherId) ||
      !/^[a-p]{32}$/.test(extensionId) || !token) {
    throw new StoreError("configuration", "Revisá CWS_PUBLISHER_ID, CWS_EXTENSION_ID y la autenticación de Google.");
  }

  const item = `v2/publishers/${publisherId}/items/${extensionId}`;
  async function request(action, body, contentType) {
    const method = body ? "POST" : "GET";
    const path = `/${action === "upload" ? "upload/" : ""}${item}:${action}`;
    const operation = `${method} ${path}`;
    const headers = { Authorization: `Bearer ${token}` };
    if (contentType) headers["Content-Type"] = contentType;
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await transport(API + path, { method, headers, body, signal, redirect: "error" });
      if (response.ok) return await response.json();
    } catch (error) {
      const code = signal.aborted || error?.name === "TimeoutError" ? "timeout" : response ? "invalid-response" : "network";
      throw new StoreError(code, `Chrome Web Store · ${operation}. No se pudo confirmar el resultado de Google.`, error);
    }
    throw httpFailure(operation, response.status);
  }

  return {
    status: () => request("fetchStatus"),
    upload: (archive) => request("upload", archive, "application/zip"),
    publish: () => request("publish", JSON.stringify(PUBLISH_OPTIONS), "application/json"),
  };
}
