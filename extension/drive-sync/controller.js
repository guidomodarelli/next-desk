import { accessToken } from "./authorization.js";
import { WORKSPACE_CATALOG_KEY, emptyCatalog } from "../workspace-catalog.js";
import { STORAGE_KEY, signature, WorkspaceError } from "../workspace-model.js";
import { DriveRequestError, isExpiredToken, openGoogleDrive } from "./client.js";
import { createLocalChangeSchedule } from "./local-changes.js";
import {
  DRIVE_SYNC_STATE, DRIVE_SYNC_STATUS, SYNC_FORMAT_VERSION, newSyncState,
} from "./model.js";
import { confirmUpload, markUploaded, nextSignal, synchronizeDevices } from "./retention.js";

const SYNC_ALARM = "sync-google-drive";
const SYNC_INTERVAL_MINUTES = 2;
const RUNNING_STATUS = { busy: true, message: "" };
const INITIAL_STATUS = { busy: false, message: "" };
const DRIVE_NOT_FOUND = 404;
const SYNC_IN_PROGRESS = "Esperá a que termine la sincronización.";

function isConfigured() {
  return Boolean(chrome.runtime.getManifest().oauth2?.client_id);
}

async function getState() {
  return (await chrome.storage.local.get(DRIVE_SYNC_STATE))[DRIVE_SYNC_STATE] ?? newSyncState();
}

function syncErrorMessage(error) {
  if (error instanceof WorkspaceError) return error.message;
  if (error instanceof DriveRequestError && error.status === 403) {
    return "Google Drive rechazó el acceso. Revisá los permisos de la cuenta o consultá al administrador de Google Workspace.";
  }
  if (error instanceof DriveRequestError && error.operation === "document too large") {
    return "Los datos de este equipo superan el límite de 5 MB para sincronizar.";
  }
  if (error instanceof DriveRequestError && error.operation === "validate device") {
    return "Una copia de Drive tiene un formato que Next Desk no puede leer. Los espacios locales siguen disponibles.";
  }
  return "No se pudo sincronizar con Google Drive. Los cambios quedan guardados en este equipo.";
}

/**
 * Runs OAuth and network work outside the normal window queue and only takes
 * its lock to publish a consistent set of local spaces and sync metadata.
 */
export function installDriveSync({ transact, getOpenWorkspaceIds }) {
  let operation;
  const deviceCache = new Map();
  let enabled;
  const localChanges = createLocalChangeSchedule({
    isRunning: () => Boolean(operation),
    synchronize: () => void run().catch(() => {
      // The periodic alarm retries; run() already kept the actionable error.
    }),
  });

  async function requestLocalChange() {
    if (!isConfigured()) return;
    if (enabled === undefined) {
      const state = await getState();
      enabled ??= state.enabled;
    }
    if (enabled) localChanges.request();
  }
  async function status() {
    const configured = isConfigured();
    const state = await getState();
    const status = (await chrome.storage.session.get(DRIVE_SYNC_STATUS))[DRIVE_SYNC_STATUS] ?? INITIAL_STATUS;
    return {
      configured, enabled: state.enabled, account: state.account?.email ?? "",
      photoLink: configured && state.enabled ? state.account?.photoLink ?? "" : "",
      lastSyncedAt: state.lastSyncedAt, deferredCount: state.deferredCount,
      busy: Boolean(operation) && status.busy, message: status.message,
    };
  }

  async function getDriveSession(interactive) {
    let token = await accessToken(interactive);
    let drive = openGoogleDrive(token);
    try {
      return { drive, account: await drive.account() };
    } catch (error) {
      if (!isExpiredToken(error)) throw error;
      await chrome.identity.removeCachedAuthToken({ token });
      token = await accessToken(false);
      drive = openGoogleDrive(token);
      return { drive, account: await drive.account() };
    }
  }

  async function synchronize(interactive) {
    if (!isConfigured()) throw new WorkspaceError("Esta instalación todavía no tiene un cliente de Google configurado.");
    const initial = await getState();
    if (!interactive && !initial.enabled) {
      enabled = false;
      localChanges.snapshotTaken();
      return;
    }

    const { drive, account } = await getDriveSession(interactive);
    if (initial.account && initial.account.id !== account.id) {
      throw new WorkspaceError("Estos espacios están asociados a otra cuenta. Usá un perfil de Chrome separado para esta cuenta.");
    }

    if (interactive) {
      await chrome.storage.local.set({ [DRIVE_SYNC_STATE]: { ...initial, account, enabled: true } });
      enabled = true;
      await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
    }

    const files = await drive.listDeviceFiles();
    const ownFiles = files.filter((file) => file.appProperties?.device === initial.actor);
    const preferred = ownFiles.find((file) => file.id === initial.fileId) ?? ownFiles[0];
    const remote = files.filter((file) => file.appProperties?.device !== initial.actor);
    const ownId = preferred?.id ?? (initial.fileCreated ? initial.fileId : null);
    let removed = false;
    const [published, documents] = await Promise.all([
      ownId ? drive.readDeviceFile(ownId, initial.actor).catch((error) => {
        if (error instanceof DriveRequestError && error.status === DRIVE_NOT_FOUND) {
          removed = true;
          return null;
        }
        throw error;
      }) : null,
      drive.readOtherDevices(remote, deviceCache),
    ]);

    const modifiedAt = (file) => Date.parse(file.modifiedTime) || 0;
    const devices = remote.map((file, index) => ({ fileId: file.id, modifiedAt: modifiedAt(file), document: documents[index] }));
    const now = Math.max(0, ...files.map(modifiedAt));

    const reconciled = await transact(async () => {
      localChanges.snapshotTaken();
      const state = await getState();
      const { [STORAGE_KEY]: workspaces = [], [WORKSPACE_CATALOG_KEY]: catalog = emptyCatalog() } =
        await chrome.storage.local.get([STORAGE_KEY, WORKSPACE_CATALOG_KEY]);
      const openIds = await getOpenWorkspaceIds();
      const { workspaces: merged, catalog: organized, state: next, conflictCount, inactive } = await synchronizeDevices({
        state: confirmUpload(state, Boolean(published)), workspaces, catalog, devices, openIds, published: Boolean(published), now,
      });
      const updated = { ...next, account };
      const changed = signature(merged) !== signature(workspaces);
      try {
        await chrome.storage.local.set({
          ...(changed && { [STORAGE_KEY]: merged }),
          ...(organized !== catalog && { [WORKSPACE_CATALOG_KEY]: organized }),
          [DRIVE_SYNC_STATE]: updated,
        });
      } catch (error) {
        if (error instanceof Error && /QUOTA_BYTES/i.test(error.message)) {
          throw new WorkspaceError("Los datos sincronizados superan el almacenamiento local de Next Desk.");
        }
        throw error;
      }
      return { state: updated, conflictCount, inactive };
    });

    let state = reconciled.state;
    const records = Object.values(state.owned);
    const organization = Object.values(state.organization.owned);
    const seenAt = nextSignal(state.seenAt);
    const json = JSON.stringify({
      version: SYNC_FORMAT_VERSION, actor: state.actor, records, ...(organization.length && { organization }),
      seenAt, ...(state.retired.length && { retired: state.retired }), ...(state.deferred.length && { deferred: state.deferred }),
    });
    // Un equipo que solo recibió espacios también publica su archivo, para que los demás sepan que existe.
    const hasData = Object.keys(state.observed).length || Object.keys(state.organization.observed).length;
    if ((hasData || published) && published?.json !== json) {
      const fileId = (removed ? null : ownId ?? state.fileId) ?? await drive.allocateFileId();
      const exists = Boolean(published);
      state = { ...state, fileId, fileCreated: exists };
      await chrome.storage.local.set({ [DRIVE_SYNC_STATE]: state });
      await drive.writeDeviceFile(fileId, state.actor, json, exists);
      state = { ...state, fileCreated: true, seenAt };
    }
    state = markUploaded(state);
    if (reconciled.inactive.length) {
      // Recién ahora el archivo propio tiene lo que publicaban los equipos inactivos.
      // Si uno volvió mientras tanto, su archivo cambió y se conserva.
      const latest = new Map((await drive.listDeviceFiles()).map((file) => [file.id, modifiedAt(file)]));
      await Promise.all(reconciled.inactive.filter((file) => latest.get(file.fileId) === file.modifiedAt)
        .map(({ fileId }) => drive.deleteDeviceFile(fileId)));
    }

    await chrome.storage.local.set({ [DRIVE_SYNC_STATE]: {
      ...state, fileId: state.fileId ?? ownId, fileCreated: state.fileCreated || Boolean(published), lastSyncedAt: Date.now(),
    } });
    return { conflictCount: reconciled.conflictCount, deferredCount: state.deferredCount };
  }

  function run(interactive = false) {
    if (operation) return Promise.reject(new WorkspaceError(SYNC_IN_PROGRESS));

    operation = (async () => {
      let message = "";
      try {
        await chrome.storage.session.set({ [DRIVE_SYNC_STATUS]: RUNNING_STATUS });
        return await synchronize(interactive);
      } catch (error) {
        // A failure before reading local state leaves edits stored in Chrome.
        // Let the periodic alarm retry instead of spinning a debounce loop.
        localChanges.snapshotTaken();
        message = syncErrorMessage(error);
        if (!(error instanceof WorkspaceError)) {
          console.error("Drive sync failed", {
            operation: error instanceof DriveRequestError ? error.operation : "reconcile",
            status: error instanceof DriveRequestError ? error.status : undefined,
          });
        }
        throw new WorkspaceError(message);
      } finally {
        try {
          await chrome.storage.session.set({ [DRIVE_SYNC_STATUS]: { busy: false, message } });
        } finally {
          operation = undefined;
          localChanges.operationFinished();
        }
      }
    })();
    return operation;
  }

  async function disconnect() {
    if (operation) throw new WorkspaceError(SYNC_IN_PROGRESS);
    operation = (async () => {
      await chrome.storage.session.set({ [DRIVE_SYNC_STATUS]: RUNNING_STATUS });
      const state = await getState();
      deviceCache.clear();

      // Pause writes before clearing the OAuth cache since a provider failure
      // should never leave cloud sync active against the user's intent.
      const account = state.account && { id: state.account.id, email: state.account.email };
      await chrome.storage.local.set({ [DRIVE_SYNC_STATE]: { ...state, account, enabled: false } });
      enabled = false;
      localChanges.snapshotTaken();
      if (isConfigured()) {
        await chrome.alarms.clear(SYNC_ALARM);
        await chrome.identity.clearAllCachedAuthTokens();
      }
    })();
    try {
      await operation;
    } finally {
      try {
        await chrome.storage.session.set({ [DRIVE_SYNC_STATUS]: INITIAL_STATUS });
      } finally {
        operation = undefined;
      }
    }
  }

  async function prepareAlarm() {
    if (!isConfigured() || !(await getState()).enabled) return;
    if (!await chrome.alarms.get(SYNC_ALARM)) {
      await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
    }
  }

  if (isConfigured()) {
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === SYNC_ALARM) void run().catch(() => {});
    });
    const restoreAlarm = () => void prepareAlarm().catch(() => console.error("Drive sync alarm could not be restored"));
    chrome.runtime.onStartup.addListener(restoreAlarm);
    chrome.runtime.onInstalled.addListener(restoreAlarm);
  }

  return { status, connect: () => run(true), sync: () => run(), disconnect, requestLocalChange };
}
