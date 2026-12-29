import {
  CATALOG_ACTION, LOCAL_CATALOG_ACTIONS, WORKSPACE_CATALOG_KEY, catalogAfterWorkspaceChange, catalogForCreation, emptyCatalog, updateCatalog,
} from "./workspace-catalog.js";
import {
  BACKUP_FILE_LIMIT, BACKUP_VERSION, BINDINGS_KEY, MESSAGE, NEW_TAB,
  RECENT_WORKSPACES_KEY, STORAGE_KEY, SWITCH_RECENT_COMMAND,
  WorkspaceError, captureSnapshot, readBackup, restorableUrl, signature, workspaceName,
} from "./workspace-model.js";
import { installDriveSync } from "./drive-sync/controller.js";
import { installMoveMenu, takeMoveRequest } from "./move-menu.js";
import { findRestoredWindows, keepWindow, markAutomaticWindow, matchingWindows, preferLateWindow, restoredBindings } from "./workspace-recovery.js";
import { forgetWindow, previousWorkspaceIds, recoverReloadedWindows, rememberWindow, restoreEmptyLabel } from "./workspace-reload.js";
import { mergeWorkspaceWindows, planWindowMerge } from "./workspace-merge.js";
import { authorizesRemoval, closeWorkspaceWindow, removalConfirmation } from "./workspace-removal.js";
import { moveLiveTab, discardWorkspaceTab, ensureWorkspaceTab, workspaceIdFromTab, workspaceTabUrl } from "./workspace-tab.js";

const STARTUP_GRACE_MS = 1500;
const NORMAL_WINDOW = "normal";
const DRAG_RETRY_DELAYS = [100, 300, 600, 1000, 2000, 4000];
const RECENT_LIMIT = 2;
const DEFAULT_WORKSPACE_NUMBER_KEY = "defaultWorkspaceNumber";
const DEFAULT_WORKSPACE_NAME = /^Espacio ([1-9]\d*)$/i;
const EMPTY_SNAPSHOT = { tabs: [], groups: [], activeIndex: 0 };
const closingWindows = new Set();
const removingWorkspaces = new Set();
let startupTimer;
let reopenAtStartup = false;
let queuedOperation = Promise.resolve();

/** Serializes writes from panels and Chrome events across all windows. */
function enqueue(operation) {
  const result = queuedOperation.then(() => operation());
  queuedOperation = result.catch(() => {});
  return result;
}

async function getCatalog() {
  return (await chrome.storage.local.get(WORKSPACE_CATALOG_KEY))[WORKSPACE_CATALOG_KEY] ?? emptyCatalog();
}

async function getWorkspaces() {
  return (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] ?? [];
}

function queueDriveSync() {
  void driveSync.requestLocalChange().catch(() => console.error("Could not queue Drive sync for a local workspace change"));
}

/** Saves a local workspace edit and queues a Drive sync when connected. */
async function saveLocalWorkspaces(workspaces, extraState = {}) {
  await chrome.storage.local.set({ ...extraState, [STORAGE_KEY]: workspaces });
  queueDriveSync();
}

async function getBindings() {
  return (await chrome.storage.session.get(BINDINGS_KEY))[BINDINGS_KEY] ?? {};
}

/** Restablece la sesión sin guardar una captura parcial durante el arranque de Chrome. */
async function restoreWindowBindings({ reload = false, previous } = {}) {
  const [workspaces, bindings] = await Promise.all([getWorkspaces(), getBindings()]);
  if (workspaces.every(({ id }) => Object.hasOwn(bindings, id))) return;
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: [NORMAL_WINDOW] });
  const live = windows.filter((window) => !window.incognito && !closingWindows.has(window.id));
  const restored = restoredBindings(workspaces, bindings, live);
  const reloaded = reload ? await recoverReloadedWindows(workspaces, { ...bindings, ...restored }, live) : {};
  const byPage = previous ? matchingWindows(workspaces, { ...bindings, ...restored, ...reloaded }, live, previous) : {};
  const recovered = { ...restored, ...reloaded, ...byPage };
  if (Object.keys(recovered).length) {
    await chrome.storage.session.set({ [BINDINGS_KEY]: { ...bindings, ...recovered } });
  }
  for (const [id, windowId] of Object.entries(recovered)) {
    if (Object.hasOwn(reloaded, id)) {
      try {
        await restoreEmptyLabel(id, windowId);
      } catch (error) {
        console.warn("No se pudo reutilizar la pestaña nueva. Se comprobará el identificador.", { windowId, error });
      }
    }
    await maintainWorkspaceTab(windowId, id);
  }
}

async function bindWindow(workspaceId, windowId) {
  const bindings = await getBindings();
  bindings[workspaceId] = windowId;
  await chrome.storage.session.set({ [BINDINGS_KEY]: bindings });
}

async function releaseWindow(windowId) {
  const bindings = await getBindings();
  const workspaceId = Object.keys(bindings).find((id) => bindings[id] === windowId);
  if (!workspaceId) return;
  delete bindings[workspaceId];
  await chrome.storage.session.set({ [BINDINGS_KEY]: bindings });
  // Al salir de Chrome se cierran todas las ventanas. Conservá la sesión si ya no quedan ventanas normales.
  const remaining = await chrome.windows.getAll({ windowTypes: [NORMAL_WINDOW] });
  if (remaining.some((window) => !window.incognito && !closingWindows.has(window.id))) {
    await forgetWindow(workspaceId);
  } else {
    // En sistemas donde Chrome sigue activo sin ventanas, el cierre sí fue individual.
    setTimeout(() => track(async () => {
      if (!Object.hasOwn(await getBindings(), workspaceId)) await forgetWindow(workspaceId);
    }, windowId), STARTUP_GRACE_MS);
  }
}

async function getNormalWindow(windowId, { populate = false } = {}) {
  if (windowId === undefined) return;
  const windows = await chrome.windows.getAll({ populate, windowTypes: [NORMAL_WINDOW] });
  return windows.find((window) => window.id === windowId && !window.incognito);
}

async function maintainWorkspaceTab(windowId, workspaceId, tabs, attempt = 0) {
  if (closingWindows.has(windowId)) return;
  try {
    const current = tabs ?? await chrome.tabs.query({ windowId });
    await ensureWorkspaceTab(windowId, workspaceId, current);
    await rememberWindow(workspaceId, windowId, current).catch((error) =>
      console.error("No se pudo guardar la referencia para la próxima recarga", { windowId, error }));
  } catch (error) {
    // Chrome puede impedir cambios mientras el usuario sostiene la pestaña.
    // Esperar fuera de la cola permite procesar el cierre o un cambio de vínculo.
    if (attempt < DRAG_RETRY_DELAYS.length) {
      setTimeout(() => track(async () => {
        if ((await getBindings())[workspaceId] !== windowId || !await getNormalWindow(windowId)) return;
        await maintainWorkspaceTab(windowId, workspaceId, undefined, attempt + 1);
      }, windowId), DRAG_RETRY_DELAYS[attempt]);
      return;
    }
    console.error("No se pudo mantener la pestaña del espacio", { windowId, workspaceId, error });
  }
}

async function snapshotWindow(windowId, workspaceId) {
  const [tabs, groups] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId }),
  ]);
  if (workspaceId) await maintainWorkspaceTab(windowId, workspaceId, tabs);
  return captureSnapshot(tabs, groups);
}

/**
 * Whole-window teardown produces ordinary tab/group updates. Keep the last
 * usable snapshot when the window is closing. A live window can save zero tabs.
 */
async function persistWindow(windowId) {
  if (closingWindows.has(windowId)) return;
  const bindings = await getBindings();
  const workspaceId = Object.keys(bindings).find((id) => bindings[id] === windowId);
  if (!workspaceId || !await getNormalWindow(windowId)) return;

  const snapshot = await snapshotWindow(windowId, workspaceId);
  if (closingWindows.has(windowId)) return;

  const workspaces = await getWorkspaces();
  const workspace = workspaces.find((item) => item.id === workspaceId);
  if (!workspace || signature(workspace.snapshot) === signature(snapshot)) return;

  workspace.snapshot = snapshot;
  await saveLocalWorkspaces(workspaces);
}

async function restoreGroups(windowId, snapshot, openedTabs) {
  for (const [groupIndex, group] of snapshot.groups.entries()) {
    const tabIds = openedTabs.filter((tab, tabIndex) => snapshot.tabs[tabIndex]?.groupIndex === groupIndex)
      .map((tab) => tab.id);
    if (tabIds.length === 0) continue;
    const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
    await chrome.tabGroups.update(groupId, group);
  }
}

async function focusWindow(window) {
  const focus = window.state === "minimized" ? { state: "normal", focused: true } : { focused: true };
  await chrome.windows.update(window.id, focus);
}

async function getRecentWorkspaces() {
  return (await chrome.storage.local.get(RECENT_WORKSPACES_KEY))[RECENT_WORKSPACES_KEY] ?? [];
}

async function recordRecentWorkspace(id) {
  const [recent, catalog] = await Promise.all([getRecentWorkspaces(), getCatalog()]);
  catalog.activity[id] = { ...catalog.activity[id], openedAt: Date.now() };
  await chrome.storage.local.set({
    [WORKSPACE_CATALOG_KEY]: catalog,
    [RECENT_WORKSPACES_KEY]: [id, ...recent.filter((workspaceId) => workspaceId !== id)].slice(0, RECENT_LIMIT),
  });
}

async function openWorkspace(workspace, { focused = true, openCopy = false, ignoredWindowId } = {}) {
  assertWorkspaceAvailable(workspace.id);
  const bindings = await getBindings();
  const existingWindow = await getNormalWindow(bindings[workspace.id]);
  if (existingWindow) {
    await maintainWorkspaceTab(existingWindow.id, workspace.id);
    if (focused) {
      await focusWindow(existingWindow);
      await recordRecentWorkspace(workspace.id);
    }
    return { windowId: existingWindow.id };
  }

  if (!openCopy) {
    const matches = await findRestoredWindows(workspace, bindings, ignoredWindowId);
    if (matches.length) {
      return { recovery: { windowId: matches.length === 1 ? matches[0].id : null } };
    }
  }

  const { snapshot } = workspace;
  const urls = snapshot.tabs.map((tab) => tab.url);
  const window = await chrome.windows.create({
    url: urls.length ? urls : workspaceTabUrl(workspace.id), type: NORMAL_WINDOW, focused,
  });
  await bindWindow(workspace.id, window.id);
  if (focused) await recordRecentWorkspace(workspace.id);

  // Chrome opens the URLs together, then applies metadata to the existing tabs.
  // If metadata fails, focus the same live window on retry instead of reopening URLs.
  try {
    const openedTabs = (await chrome.tabs.query({ windowId: window.id }))
      .sort((firstTab, secondTab) => firstTab.index - secondTab.index);
    if (urls.length && openedTabs.length !== urls.length) {
      return { windowId: window.id, warning: "Chrome abrió una cantidad inesperada de pestañas. Revisá la ventana del espacio." };
    }
    for (const [index, tab] of snapshot.tabs.entries()) {
      if (tab.pinned) await chrome.tabs.update(openedTabs[index].id, { pinned: true });
    }
    await restoreGroups(window.id, snapshot, openedTabs);
    const activeTab = openedTabs[snapshot.activeIndex];
    if (activeTab && activeTab.active === false) await chrome.tabs.update(activeTab.id, { active: true });
    return { windowId: window.id };
  } catch {
    return { windowId: window.id, warning: "Las páginas se abrieron. Chrome no pudo recuperar todo el orden, los grupos o las pestañas fijadas." };
  } finally {
    await maintainWorkspaceTab(window.id, workspace.id);
  }
}

async function workspaceCreationName(workspaces, name) {
  const stored = (await chrome.storage.local.get(DEFAULT_WORKSPACE_NUMBER_KEY))[DEFAULT_WORKSPACE_NUMBER_KEY];
  let latest = Number.isSafeInteger(stored) ? stored : 0;
  for (const workspace of workspaces) {
    const match = DEFAULT_WORKSPACE_NAME.exec(workspace.name);
    const number = match ? Number(match[1]) : 0;
    if (Number.isSafeInteger(number) && number < Number.MAX_SAFE_INTEGER) latest = Math.max(latest, number);
  }
  const number = latest + 1;
  return {
    name: typeof name === "string" ? workspaceName(name) : `Espacio ${number}`,
    state: { [DEFAULT_WORKSPACE_NUMBER_KEY]: number },
  };
}

async function createWorkspace(message, workspaces, bindings) {
  const { name, state } = await workspaceCreationName(workspaces, message.name);
  if (message.suggestedName !== undefined && message.suggestedName !== name) {
    throw new WorkspaceError(`Cambió el nombre sugerido. Podés usar «${name}» o ingresar otro.`);
  }
  const workspace = { id: crypto.randomUUID(), name, snapshot: EMPTY_SNAPSHOT };
  const creationState = {
    ...state,
    [WORKSPACE_CATALOG_KEY]: catalogForCreation(await getCatalog(), workspace.id, message.sectionId),
  };
  if (message.capture === true) {
    const window = await getNormalWindow(message.windowId);
    if (!window) throw new WorkspaceError("Abrí el panel desde una ventana normal de Chrome.");
    if (Object.values(bindings).includes(window.id)) {
      throw new WorkspaceError("Esta ventana ya pertenece a un espacio.");
    }
    workspace.snapshot = await snapshotWindow(window.id);
    await saveLocalWorkspaces([...workspaces, workspace], creationState);
    await bindWindow(workspace.id, window.id);
    await recordRecentWorkspace(workspace.id);
    await persistWindow(window.id);
    return { id: workspace.id };
  }

  await saveLocalWorkspaces([...workspaces, workspace], creationState);
  return { id: workspace.id };
}

function countTabs(count) {
  return count === 1 ? "1 pestaña" : `${count} pestañas`;
}

/**
 * Reúne las pestañas web pedidas, en el orden de la ventana.
 * Sin `tabIds` usa la selección de Chrome, que siempre incluye la pestaña activa.
 */
async function getMovableTabs(windowId, tabIds) {
  const window = await getNormalWindow(windowId);
  if (!window) throw new WorkspaceError("Abrí el panel desde una ventana normal de Chrome.");

  const windowTabs = await chrome.tabs.query({ windowId });
  const requested = windowTabs.filter((tab) => tabIds ? tabIds.includes(tab.id) : tab.highlighted);
  const tabs = requested.filter((tab) => {
    const url = restorableUrl(tab.pendingUrl || tab.url);
    return url && url !== NEW_TAB;
  });
  if (!tabs.length) {
    throw new WorkspaceError("Elegí una pestaña web que siga abierta en esta ventana.");
  }

  return { tabs, requestedCount: tabIds?.length ?? requested.length, emptiesWindow: tabs.length === windowTabs.length };
}

/** Traslada en orden y se detiene en la primera pestaña que Chrome no puede mover. */
async function moveLiveTabs(tabs, windowId) {
  const result = { moved: 0 };
  for (const tab of tabs) {
    try {
      result.warning = await moveLiveTab(tab, windowId) ?? result.warning;
    } catch (error) {
      console.error("No se pudo mover una pestaña", { tabId: tab.id, windowId, error });
      result.interrupted = true;
      break;
    }
    result.moved += 1;
  }
  return result;
}

async function moveTabsToWorkspace({ windowId: sourceWindowId, tabIds, openCopy }, workspace) {
  const { tabs, requestedCount, emptiesWindow } = await getMovableTabs(sourceWindowId, tabIds);
  const destination = await openWorkspace(workspace, { focused: false, openCopy, ignoredWindowId: sourceWindowId });
  if (destination.recovery) return { recovery: { ...destination.recovery, tabIds: tabs.map((tab) => tab.id) } };
  if (destination.windowId === sourceWindowId) {
    throw new WorkspaceError(tabs.length === 1 ? "La pestaña ya está en ese espacio." : "Las pestañas ya están en ese espacio.");
  }

  let placeholder;
  if (emptiesWindow) {
    placeholder = await chrome.tabs.create({ windowId: sourceWindowId, active: false });
  }

  const { moved, interrupted, warning: moveWarning } = await moveLiveTabs(tabs, destination.windowId);
  if (interrupted && placeholder) {
    const current = await chrome.tabs.get(placeholder.id).catch(() => null);
    if (current && (current.pendingUrl || current.url) === NEW_TAB) await chrome.tabs.remove(current.id).catch(() => {});
  }
  if (!moved) {
    throw new WorkspaceError("Chrome no pudo mover la pestaña. Revisá la ventana de destino y volvé a intentar.");
  }

  let warning = moveWarning ?? destination.warning;
  if (interrupted) {
    warning = `Se movieron ${moved} de ${countTabs(tabs.length)}. Las demás siguen en esta ventana.`;
  } else if (moved < requestedCount) {
    warning = `Se movieron ${moved} de ${countTabs(requestedCount)}. Las demás no son páginas web o ya no están en esta ventana.`;
  }
  try {
    await persistWindow(destination.windowId);
    await persistWindow(sourceWindowId);
  } catch {
    return { moved, warning: `${moved === 1 ? "La pestaña se movió" : `Se movieron ${moved} pestañas`}. La próxima modificación de cada ventana volverá a intentar guardar el espacio.` };
  }
  return { windowId: destination.windowId, moved, warning };
}

async function linkWindow(workspace, windowId, workspaces, bindings, { focused = true } = {}) {
  const window = await getNormalWindow(windowId);
  if (!window || Object.values(bindings).includes(window.id)) {
    throw new WorkspaceError("Usá una ventana normal que no pertenezca a otro espacio.");
  }
  if (await getNormalWindow(bindings[workspace.id])) {
    throw new WorkspaceError("Ese espacio ya tiene una ventana abierta.");
  }

  workspace.snapshot = await snapshotWindow(window.id);
  await saveLocalWorkspaces(workspaces);
  await bindWindow(workspace.id, window.id);
  await persistWindow(window.id);
  if (focused) {
    await focusWindow(window);
    await recordRecentWorkspace(workspace.id);
  }
  return {};
}

/**
 * Alternates between the two most recently focused spaces. When Chrome already
 * restored an unbound match, the shortcut focuses it without adopting it.
 */
async function switchRecentWorkspace(tabWindowId) {
  const [recent, workspaces, bindings] = await Promise.all([getRecentWorkspaces(), getWorkspaces(), getBindings()]);
  const entries = recent.map((id) => workspaces.find((workspace) => workspace.id === id)).filter(Boolean);
  if (entries.length < RECENT_LIMIT) return;

  const sourceWindowId = tabWindowId ?? (await chrome.windows.getLastFocused({ windowTypes: [NORMAL_WINDOW] })).id;
  let currentId = Object.keys(bindings).find((id) => bindings[id] === sourceWindowId);
  if (!currentId) {
    for (const entry of entries) {
      if (bindings[entry.id] !== undefined) continue;
      const matches = await findRestoredWindows(entry, bindings);
      if (matches.length === 1 && matches[0].id === sourceWindowId) {
        currentId = entry.id;
        break;
      }
    }
  }

  const target = entries.find((entry) => entry.id !== currentId);
  if (!target) return;
  const result = await openWorkspace(target);
  if (result.recovery?.windowId != null) {
    const window = await getNormalWindow(result.recovery.windowId);
    if (window) {
      await focusWindow(window);
      await recordRecentWorkspace(target.id);
    }
  }
}

function assertWorkspaceAvailable(id) {
  if (removingWorkspaces.has(id)) throw new WorkspaceError("Este espacio está esperando que Chrome cierre su ventana.");
}

async function forgetWorkspaces(ids) {
  const [workspaces, recent] = await Promise.all([getWorkspaces(), getRecentWorkspaces()]);
  await saveLocalWorkspaces(workspaces.filter((item) => !ids.includes(item.id)), {
    [RECENT_WORKSPACES_KEY]: recent.filter((workspaceId) => !ids.includes(workspaceId)),
  });
  for (const id of ids) await forgetWindow(id);
  return {};
}

async function prepareWorkspaceRemoval(message) {
  const [workspaces, bindings] = await Promise.all([getWorkspaces(), getBindings()]);
  if (!workspaces.some((workspace) => workspace.id === message.id)) {
    throw new WorkspaceError("Ese espacio ya no está disponible. Actualizá la lista.");
  }
  assertWorkspaceAvailable(message.id);
  const window = await getNormalWindow(bindings[message.id], { populate: true });
  const expected = removalConfirmation(message.id, window);
  if (!authorizesRemoval(expected, message.confirmation)) return { confirmation: expected };
  if (!window) return forgetWorkspaces([message.id]);

  removingWorkspaces.add(message.id);
  // Start the native close after checking the tabs, but don't keep the global
  // queue locked while Chrome waits for a page's confirmation.
  const closing = closeWorkspaceWindow(window.id).then(() => null, (error) => error);
  return { closing };
}

async function removeWorkspace(message) {
  const removal = await enqueue(() => prepareWorkspaceRemoval(message));
  if (!removal.closing) return removal;

  try {
    const error = await removal.closing;
    if (error instanceof WorkspaceError) throw error;
    if (error) throw new WorkspaceError("No se pudo cerrar la ventana. El espacio sigue guardado.", { cause: error });

    return await enqueue(() => forgetWorkspaces([message.id]));
  } finally {
    removingWorkspaces.delete(message.id);
  }
}

/** Consulta las ventanas de cada espacio sin eliminar nada. */
async function removalConfirmations(ids) {
  const [workspaces, bindings] = await Promise.all([getWorkspaces(), getBindings()]);
  const confirmations = {};
  for (const id of ids) {
    if (!workspaces.some((workspace) => workspace.id === id)) continue;
    confirmations[id] = removalConfirmation(id, await getNormalWindow(bindings[id], { populate: true }));
  }
  return confirmations;
}

/**
 * Elimina varios espacios después de confirmar. Los guardados salen en una sola escritura.
 * Los que cambiaron desde la confirmación o cuya ventana no se cierra se conservan.
 */
async function removeWorkspaces({ ids, confirmations }) {
  if (!Array.isArray(ids) || !ids.length) throw new WorkspaceError("Elegí al menos un espacio.");
  if (!confirmations) return { confirmations: await enqueue(() => removalConfirmations(ids)) };

  const kept = [];
  let open = [];
  let removed = await enqueue(async () => {
    const current = await removalConfirmations(ids);
    const existing = Object.keys(current);
    const authorized = existing.filter((id) => !removingWorkspaces.has(id) && authorizesRemoval(current[id], confirmations[id]));
    kept.push(...existing.filter((id) => !authorized.includes(id)));
    open = authorized.filter((id) => current[id].kind !== "saved");
    const saved = authorized.filter((id) => !open.includes(id));
    if (saved.length) await forgetWorkspaces(saved);
    return saved.length;
  });
  for (const id of open) {
    try {
      const { confirmation } = await removeWorkspace({ id, confirmation: confirmations[id] });
      if (confirmation) kept.push(id);
      else removed += 1;
    } catch (error) {
      if (!(error instanceof WorkspaceError)) console.error("Bulk removal failed for a workspace", { workspaceId: id, error });
      kept.push(id);
    }
  }
  return { removed, kept };
}

function savedDomains(tabs) {
  const domains = new Set();
  for (const { url } of tabs) {
    if (url === NEW_TAB) continue;
    try {
      const { hostname } = new URL(url);
      if (hostname) domains.add(hostname);
    } catch {
      // An older snapshot can contain a URL this browser can no longer parse.
    }
  }
  return [...domains];
}

/** Los títulos y los identificadores de Chrome solo se consultan al abrir el detalle. */
async function listWorkspaceTabs(workspace, windowId) {
  const window = await getNormalWindow(windowId, { populate: true });
  const groups = window ? await chrome.tabGroups.query({ windowId }) : workspace.snapshot.groups;
  const titles = new Map(groups.map((group, index) => [window ? group.id : index, group.title]));
  const tabs = [];
  for (const tab of window?.tabs ?? workspace.snapshot.tabs) {
    const url = restorableUrl(tab.pendingUrl || tab.url);
    if (!url || url === NEW_TAB) continue;
    tabs.push({
      url, pinned: tab.pinned, group: titles.get(window ? tab.groupId : tab.groupIndex),
      ...(window && { id: tab.id, title: tab.pendingUrl ? undefined : tab.title, active: tab.active }),
    });
  }
  return tabs;
}

async function dispatch(message) {
  if (message.type === MESSAGE.CATALOG) {
    // El panel puede actualizarse antes que el proceso de fondo. Las acciones son
    // propias de este proceso, independientes de la antigüedad del catálogo guardado.
    return { ...await getCatalog(), supportedActions: Object.values(CATALOG_ACTION) };
  }
  if (message.type === MESSAGE.UPDATE_CATALOG) {
    const command = message.command ?? {};
    // Plegar una sección solo requiere el catálogo, sin leer pestañas ni vínculos de ventanas.
    const members = command.action === CATALOG_ACTION.SET_EXPANDED ? [] : await getWorkspaces();
    const updated = updateCatalog(await getCatalog(), command, members);
    await chrome.storage.local.set({ [WORKSPACE_CATALOG_KEY]: updated });
    if (!LOCAL_CATALOG_ACTIONS.has(command.action)) queueDriveSync();
    return {};
  }

  const workspaces = await getWorkspaces();
  const bindings = await getBindings();

  switch (message.type) {
    case MESSAGE.LIST: {
      const windows = await chrome.windows.getAll({ windowTypes: [NORMAL_WINDOW] });
      const windowIds = new Set(windows.filter((window) => !window.incognito).map((window) => window.id));
      return workspaces.map(({ id, name, snapshot }) => ({
        id, name, tabCount: snapshot.tabs.filter((tab) => tab.url !== NEW_TAB).length,
        domains: savedDomains(snapshot.tabs),
        open: windowIds.has(bindings[id]), current: bindings[id] === message.windowId,
      }));
    }
    case MESSAGE.TAKE_MOVE_REQUEST:
      return takeMoveRequest(message.windowId);
    case MESSAGE.NEXT_WORKSPACE_NAME:
      return { name: (await workspaceCreationName(workspaces)).name };
    case MESSAGE.CREATE:
      return createWorkspace(message, workspaces, bindings);
    case MESSAGE.EXPORT:
      return { version: BACKUP_VERSION, workspaces: workspaces.map(({ id, ...workspace }) => workspace) };
    case MESSAGE.IMPORT: {
      if (typeof message.content !== "string" || new Blob([message.content]).size > BACKUP_FILE_LIMIT) {
        throw new WorkspaceError("Elegí una copia de hasta 5 MB.");
      }
      const imported = readBackup(message.content);
      await saveLocalWorkspaces([...workspaces, ...imported]);
      return { count: imported.length };
    }
  }

  const workspace = workspaces.find((item) => item.id === message.id);
  if (!workspace) throw new WorkspaceError("Ese espacio ya no está disponible. Actualizá la lista.");
  assertWorkspaceAvailable(workspace.id);

  switch (message.type) {
    case MESSAGE.LIST_TABS:
      return listWorkspaceTabs(workspace, bindings[workspace.id]);
    case MESSAGE.FOCUS_TAB: {
      const window = await getNormalWindow(bindings[workspace.id], { populate: true });
      const tab = window?.tabs.find((candidate) => candidate.id === message.tabId);
      const url = restorableUrl(tab?.pendingUrl || tab?.url);
      if (!tab || !url || url === NEW_TAB || url !== message.url) {
        throw new WorkspaceError("La pestaña cambió de lugar o de página. Volvé a consultar las pestañas.");
      }
      await chrome.tabs.update(tab.id, { active: true });
      await focusWindow(window);
      await recordRecentWorkspace(workspace.id);
      return {};
    }
    case MESSAGE.OPEN: {
      if (message.focusLinked) {
        const window = await getNormalWindow(bindings[workspace.id]);
        if (!window) throw new WorkspaceError("La ventana vinculada se cerró. Volvé a abrir el espacio.");
        await focusWindow(window);
        await recordRecentWorkspace(workspace.id);
        return {};
      }
      if (!message.openCopy) {
        const plan = await planWindowMerge(workspace.id, bindings, message.windowId);
        if (message.mergeToken !== undefined) {
          if (!plan || plan.confirmation.token !== message.mergeToken) {
            throw new WorkspaceError("Las ventanas cambiaron. Cerrá este aviso y volvé a abrir el espacio para revisarlas.");
          }
          await mergeWorkspaceWindows(plan);
          await bindWindow(workspace.id, plan.target.windowId);
          await persistWindow(plan.target.windowId);
          return openWorkspace(workspace);
        }
        if (plan) return { recovery: { windowId: null, merge: plan.confirmation } };
      }
      return openWorkspace(workspace, { openCopy: message.openCopy === true });
    }
    case MESSAGE.LINK:
      return linkWindow(workspace, message.windowId, workspaces, bindings);
    case MESSAGE.RECOVER: {
      const sourceWindowId = message.tabIds === undefined ? undefined : message.windowId;
      if (sourceWindowId !== undefined) await getMovableTabs(sourceWindowId, message.tabIds);
      const matches = await findRestoredWindows(workspace, bindings, sourceWindowId);
      if (matches.length !== 1 || matches[0].id !== message.recoveryWindowId) {
        throw new WorkspaceError("La ventana cambió. Volvé a elegir el espacio para comprobar la coincidencia.");
      }
      await linkWindow(workspace, matches[0].id, workspaces, bindings, { focused: message.tabIds === undefined });
      if (message.tabIds === undefined) return {};
      try {
        return await moveTabsToWorkspace(message, workspace);
      } catch (error) {
        if (!(error instanceof WorkspaceError)) console.error("Move failed after workspace recovery", { workspaceId: workspace.id });
        return { warning: "La ventana quedó vinculada. Volvé a elegir las pestañas y el destino para completar el traslado." };
      }
    }
    case MESSAGE.RENAME:
      workspace.name = workspaceName(message.name);
      await saveLocalWorkspaces(workspaces);
      return {};
    case MESSAGE.MOVE:
      return moveTabsToWorkspace({ ...message, openCopy: message.openCopy === true }, workspace);
    default:
      throw new WorkspaceError("La acción no está disponible.");
  }
}

function track(operation, windowId) {
  void enqueue(operation).catch(() => console.error("Workspace snapshot update failed", { windowId }));
}

function trackWindow(windowId) {
  track(() => persistWindow(windowId), windowId);
}

const driveSync = installDriveSync({
  transact: enqueue,
  getOpenWorkspaceIds: async () => {
    const [bindings, windows] = await Promise.all([getBindings(), chrome.windows.getAll({ windowTypes: [NORMAL_WINDOW] })]);
    const open = new Set(windows.filter((window) => !window.incognito).map((window) => window.id));
    return new Set(Object.entries(bindings).filter(([, windowId]) => open.has(windowId)).map(([id]) => id));
  },
});

const driveActions = new Map([
  [MESSAGE.DRIVE_STATUS, driveSync.status],
  [MESSAGE.DRIVE_CONNECT, driveSync.connect],
  [MESSAGE.DRIVE_SYNC, driveSync.sync],
  [MESSAGE.DRIVE_DISCONNECT, driveSync.disconnect],
]);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || !Object.values(MESSAGE).includes(message.type)) return false;

  const driveAction = driveActions.get(message.type);
  const operation = message.type === MESSAGE.REMOVE ? removeWorkspace(message)
    : message.type === MESSAGE.REMOVE_MANY ? removeWorkspaces(message)
    : driveAction ? driveAction() : enqueue(() => dispatch(message));
  void operation.then(
    (result) => sendResponse({ result }),
    (error) => {
      if (!(error instanceof WorkspaceError)) console.error("Workspace action failed", { action: message.type });
      sendResponse({
        error: error instanceof WorkspaceError ? error.message :
          "Chrome no pudo completar la acción. Revisá el espacio y volvé a intentar.",
      });
    },
  );
  return true;
});

/** Da prioridad a las ventanas restauradas y no abre copias ante coincidencias ambiguas. */
async function recoverStartup(reopen) {
  const previous = new Set(await previousWorkspaceIds());
  if (!previous.size) return;
  await restoreWindowBindings({ previous });
  const bindings = await getBindings();
  for (const workspace of await getWorkspaces()) {
    if (!previous.has(workspace.id) || Object.hasOwn(bindings, workspace.id)) continue;
    if (reopen) {
      try {
        const result = await openWorkspace(workspace, { focused: false });
        if (result.windowId !== undefined) {
          if (!result.warning) await markAutomaticWindow(workspace.id, result.windowId);
          continue;
        }
      } catch (error) {
        console.error("No se pudo reabrir el espacio al iniciar Chrome", { workspaceId: workspace.id, error });
        continue;
      }
    }
    await forgetWindow(workspace.id);
  }
}

/** Reinicia la espera mientras Chrome siga restaurando ventanas normales. */
function scheduleStartupRecovery(reopen) {
  reopenAtStartup ||= reopen;
  clearTimeout(startupTimer);
  startupTimer = setTimeout(() => {
    const shouldReopen = reopenAtStartup;
    startupTimer = undefined;
    reopenAtStartup = false;
    track(() => recoverStartup(shouldReopen));
  }, STARTUP_GRACE_MS);
}

track(restoreWindowBindings);
chrome.runtime.onStartup.addListener(() => scheduleStartupRecovery(true));
chrome.windows.onCreated.addListener((window) => {
  if (startupTimer && window.type === NORMAL_WINDOW && !window.incognito) scheduleStartupRecovery(false);
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  // Solo una recarga o actualización de la extensión puede reutilizar los IDs de Chrome.
  track(() => restoreWindowBindings({ reload: reason === "update" }));
  // Chrome también comunica una instalación al arrancar con --load-extension.
  scheduleStartupRecovery(reason === "install");
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
    console.error("Workspace panel was not configured for the toolbar button");
  });
});

installMoveMenu({
  enqueue,
  moveTabs: (request) => dispatch({ ...request, type: MESSAGE.MOVE }),
  getWindowId: async (id) => (await getBindings())[id],
});
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === SWITCH_RECENT_COMMAND) track(() => switchRecentWorkspace(tab?.windowId), tab?.windowId);
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  keepWindow(windowId);
  track(async () => {
    // Read the current focus after prior operations, so a delayed event cannot
    // overwrite a more recent switch that the worker already completed.
    const window = await getNormalWindow(windowId);
    if (!window?.focused) return;
    const bindings = await getBindings();
    const id = Object.keys(bindings).find((workspaceId) => bindings[workspaceId] === windowId);
    if (id) await recordRecentWorkspace(id);
  }, windowId);
});

chrome.storage.onChanged.addListener((changes, area) => {
  const change = area === "local" && changes[STORAGE_KEY];
  if (!change) return;
  const at = Date.now();
  track(async () => {
    const catalog = await getCatalog();
    const updated = catalogAfterWorkspaceChange(catalog, change.oldValue ?? [], change.newValue ?? [], at);
    await chrome.storage.local.set({ [WORKSPACE_CATALOG_KEY]: updated });
  });
});

function trackLabel(tab) {
  const id = workspaceIdFromTab(tab);
  if (!id) return;
  track(async () => {
    const bindings = await getBindings();
    if (await preferLateWindow(id, tab.windowId, bindings)) {
      await bindWindow(id, tab.windowId);
      await persistWindow(tab.windowId);
    } else if (!Object.hasOwn(bindings, id)) {
      await restoreWindowBindings();
    }
  }, tab.windowId);
}

chrome.tabs.onCreated.addListener((tab) => {
  trackLabel(tab);
  trackWindow(tab.windowId);
});
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  if (changes.url || changes.status === "complete") trackLabel(tab);
  trackWindow(tab.windowId);
});
chrome.tabs.onActivated.addListener(({ windowId }) => trackWindow(windowId));
chrome.tabs.onMoved.addListener((tabId, { windowId }) => trackWindow(windowId));

/** Revisa el origen al soltar y retira el identificador solo si sigue en el destino. */
function reconcileAttachedTab(tabId, newWindowId, attempt = 0) {
  track(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const id = tab?.windowId === newWindowId && workspaceIdFromTab(tab);
    if (id) {
      const originalWindowId = (await getBindings())[id];
      if (originalWindowId !== undefined && originalWindowId !== newWindowId) {
        if (!attempt && await getNormalWindow(originalWindowId)) {
          await maintainWorkspaceTab(originalWindowId, id);
        }
        try {
          await discardWorkspaceTab(newWindowId, id);
        } catch (error) {
          if (attempt < DRAG_RETRY_DELAYS.length) {
            setTimeout(() => reconcileAttachedTab(tabId, newWindowId, attempt + 1), DRAG_RETRY_DELAYS[attempt]);
            return;
          }
          console.error("No se pudo retirar la pestaña trasladada", { tabId, originalWindowId, newWindowId, error });
        }
      }
    }
    await persistWindow(newWindowId);
  }, newWindowId);
}

chrome.tabs.onAttached.addListener((tabId, { newWindowId }) => reconcileAttachedTab(tabId, newWindowId));
chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => trackWindow(oldWindowId));
chrome.tabs.onRemoved.addListener((tabId, { windowId, isWindowClosing }) => {
  if (isWindowClosing) closingWindows.add(windowId);
  else trackWindow(windowId);
});
chrome.windows.onRemoved.addListener((windowId) => {
  keepWindow(windowId);
  closingWindows.add(windowId);
  track(async () => {
    try {
      await releaseWindow(windowId);
      await takeMoveRequest(windowId);
    } finally {
      closingWindows.delete(windowId);
    }
  }, windowId);
});
chrome.tabGroups.onCreated.addListener((group) => trackWindow(group.windowId));
chrome.tabGroups.onUpdated.addListener((group) => {
  keepWindow(group.windowId);
  trackWindow(group.windowId);
});
chrome.tabGroups.onRemoved.addListener((group) => trackWindow(group.windowId));
