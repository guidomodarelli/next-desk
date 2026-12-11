import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { DRIVE_SYNC_SCOPE } from "../extension/drive-sync/model.js";

const PUBLIC_CLIENT_ID = /^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/;

/**
 * Lee solo el cliente local para aislar la instalación de las variables de distribución.
 * @param {string} root Carpeta del proyecto.
 * @returns {Promise<string | undefined>} Cliente configurado o undefined para uso sin Drive.
 */
export async function localClientId(root) {
  try {
    const settings = parseEnv(await readFile(resolve(root, ".env.local"), "utf8"));
    return settings.NEXT_DESK_GOOGLE_CLIENT_ID?.trim();
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Parte siempre de la plantilla para retirar también los permisos al desactivar Drive.
 * @param {string} target Carpeta donde Chrome busca el manifiesto.
 * @param {string} [clientId] Cliente OAuth de esa instalación.
 * @param {string} [key] Clave pública de la extensión distribuida.
 * @returns {Promise<void>}
 */
export async function writeManifest(target, clientId, key) {
  const template = resolve(import.meta.dirname, "../manifest.template.json");
  const manifest = JSON.parse(await readFile(template, "utf8"));
  if (clientId !== undefined) {
    if (!PUBLIC_CLIENT_ID.test(clientId)) {
      throw new Error("Configurá NEXT_DESK_GOOGLE_CLIENT_ID con el ID público del cliente OAuth de Chrome Extension.");
    }
    manifest.permissions = [...new Set([...manifest.permissions, "identity", "alarms"])];
    manifest.host_permissions = ["https://www.googleapis.com/*"];
    manifest.oauth2 = { client_id: clientId, scopes: [DRIVE_SYNC_SCOPE] };
  }
  if (key) manifest.key = key;
  await writeFile(resolve(target, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}
