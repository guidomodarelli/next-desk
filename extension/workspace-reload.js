import { NEW_TAB } from "./workspace-model.js";
import { workspaceIdFromTab, workspaceTabUrl } from "./workspace-tab.js";

const RELOAD_KEY = "workspaceReloadWindows";
let references;

async function loadReferences() {
  references ??= (await chrome.storage.local.get(RELOAD_KEY))[RELOAD_KEY] ?? {};
}

/** Actualiza solo los identificadores locales. Las navegaciones no requieren otra escritura. */
async function saveReferences(next) {
  await chrome.storage.local.set({ [RELOAD_KEY]: next });
  references = next;
}

/** Recuerda las pestañas de una ventana vinculada, incluso si la única es el identificador. */
export async function rememberWindow(id, windowId, tabs) {
  await loadReferences();
  const tabIds = tabs.map((tab) => tab.id);
  const labelId = tabs.find((tab) => workspaceIdFromTab(tab) === id)?.id;
  const reference = { windowId, tabIds, labelId };
  if (JSON.stringify(references[id]) === JSON.stringify(reference)) return;
  await saveReferences({ ...references, [id]: reference });
}

export async function forgetWindow(id) {
  await loadReferences();
  if (!Object.hasOwn(references, id)) return;
  const next = { ...references };
  delete next[id];
  await saveReferences(next);
}

/** Solo devuelve espacios que seguían abiertos al terminar el navegador. */
export async function previousWorkspaceIds() {
  await loadReferences();
  return Object.keys(references);
}

/** La recarga borra storage.session y las páginas de la extensión. Un ID de ventana solo no basta. */
export async function recoverReloadedWindows(workspaces, bindings, windows) {
  await loadReferences();
  const assigned = new Set(Object.values(bindings));
  const named = new Set(windows.flatMap((window) => window.tabs.map(workspaceIdFromTab)));
  const recovered = {};

  for (const { id } of workspaces) {
    const reference = references[id];
    if (!reference) continue;

    if (Object.hasOwn(bindings, id) || assigned.has(reference.windowId) || named.has(id)) continue;
    const window = windows.find((candidate) => candidate.id === reference.windowId);
    if (!window || window.tabs.some(workspaceIdFromTab)) continue;
    const surviving = new Set(reference.tabIds);
    if (!window.tabs.some((tab) => surviving.has(tab.id))) continue;
    recovered[id] = window.id;
    assigned.add(window.id);
  }
  return recovered;
}

/** Chrome convierte el último identificador de una ventana vacía en una pestaña nueva al descargar la extensión. */
export async function restoreEmptyLabel(id, windowId) {
  const { labelId } = references[id];
  if (labelId === undefined) return;
  const tab = await chrome.tabs.get(labelId).catch(() => null);
  if (tab?.windowId === windowId && (tab.pendingUrl || tab.url) === NEW_TAB) {
    await chrome.tabs.update(labelId, { url: workspaceTabUrl(id) });
  }
}
