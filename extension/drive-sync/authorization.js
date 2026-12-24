import { WorkspaceError } from "../workspace-model.js";
import { DRIVE_SYNC_SCOPE } from "./model.js";

/**
 * Solicita acceso a la carpeta privada y distingue una configuración inválida de un permiso pendiente.
 * @param {boolean} interactive Permite mostrar el consentimiento al conectar la cuenta.
 * @param {object} identity Proveedor de identidad de Chrome.
 * @returns {Promise<string>} Token que solo usa el cliente de Drive.
 * @throws {WorkspaceError} Mensaje seguro para el panel, sin datos de la cuenta.
 */
export async function accessToken(interactive, identity = chrome.identity) {
  const fallback = interactive
    ? "No se pudo conectar Google Drive. Confirmá el acceso con la cuenta del perfil de Chrome."
    : "Volvé a conectar tu cuenta de Google para sincronizar.";
  try {
    const result = await identity.getAuthToken({ interactive, scopes: [DRIVE_SYNC_SCOPE], enableGranularPermissions: true });
    if (result?.token && (!result.grantedScopes || result.grantedScopes.includes(DRIVE_SYNC_SCOPE))) return result.token;
  } catch (error) {
    const message = error instanceof Error && /bad client id|invalid_client/i.test(error.message)
      ? "Google rechazó el cliente OAuth. Verificá que esté registrado con el ID de esta instalación de Next Desk."
      : fallback;
    throw new WorkspaceError(message, { cause: error });
  }
  throw new WorkspaceError(fallback);
}
