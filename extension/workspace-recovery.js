import { NEW_TAB, captureSnapshot } from "./workspace-model.js";
import { firstUnpinnedTabIndex, isWorkspaceTab, workspaceIdFromTab } from "./workspace-tab.js";

/** Recupera solo vínculos inequívocos, sin deducir la identidad a partir de páginas web. */
export function restoredBindings(workspaces, bindings, windows) {
  const known = new Set(workspaces.map(({ id }) => id));
  const assigned = new Set(Object.values(bindings));
  const candidates = new Map();
  for (const window of windows) {
    if (window.incognito || assigned.has(window.id)) continue;
    const tabs = window.tabs ?? [];
    const labels = tabs.filter(workspaceIdFromTab);
    for (const label of labels) {
      const id = workspaceIdFromTab(label);
      if (!known.has(id) || Object.hasOwn(bindings, id)) continue;
      const expectedIndex = label.pinned ? 0 : firstUnpinnedTabIndex(tabs);
      // Una segunda aparición invalida la primera, aunque esté fuera de posición.
      const unique = labels.length === 1 && !candidates.has(id) && label.index === expectedIndex;
      candidates.set(id, unique ? window.id : null);
    }
  }
  return Object.fromEntries([...candidates].filter(([, windowId]) => windowId !== null));
}

/** Solo acepta una correspondencia uno a uno con páginas web, en el mismo orden y con el mismo fijado. */
export function matchingWindows(workspaces, bindings, windows, previous) {
  const assigned = new Set(Object.values(bindings));
  const named = new Set(windows.flatMap((window) => window.tabs.map(workspaceIdFromTab)));
  const saved = new Map();
  const live = new Map();
  for (const workspace of workspaces) {
    if (!previous.has(workspace.id) || Object.hasOwn(bindings, workspace.id) || named.has(workspace.id)) continue;
    const key = fingerprint(workspace.snapshot.tabs);
    if (key) saved.set(key, saved.has(key) ? null : workspace.id);
  }
  for (const window of windows) {
    if (assigned.has(window.id) || window.tabs.some(workspaceIdFromTab)) continue;
    const key = fingerprint(captureSnapshot(window.tabs, []).tabs);
    if (key) live.set(key, live.has(key) ? null : window.id);
  }
  const matches = {};
  for (const [key, id] of saved) {
    const windowId = live.get(key);
    if (windowId == null || !id) continue;
    matches[id] = windowId;
  }
  return matches;
}

/**
 * Prefers the workspace's own tab when Chrome restored it, including empty
 * spaces. Older windows can still be matched by their URLs and pinned tabs.
 */
export async function findRestoredWindows(workspace, bindings, ignoredWindowId) {
  const assigned = new Set(Object.values(bindings));
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
  const candidates = windows.filter((window) =>
    !window.incognito && !assigned.has(window.id) && window.id !== ignoredWindowId);
  const named = candidates.filter((window) => {
    const tabs = window.tabs ?? [];
    const firstUnpinned = firstUnpinnedTabIndex(tabs);
    // Existing windows may still have the original pinned label.
    return tabs.some((tab) => isWorkspaceTab(tab, workspace.id) &&
      tab.index === (tab.pinned ? 0 : firstUnpinned));
  });
  if (named.length) return named;

  const expected = fingerprint(workspace.snapshot.tabs);
  if (!expected) return [];

  return candidates.filter((window) => {
    const tabs = window.tabs ?? [];
    if (tabs.some(workspaceIdFromTab)) return false;
    const live = fingerprint(captureSnapshot(tabs, []).tabs);
    return live === expected;
  });
}

function fingerprint(tabs) {
  const pages = tabs.filter((tab) => tab.url !== NEW_TAB).map((tab) => [tab.url, tab.pinned]);
  return pages.length ? JSON.stringify(pages) : null;
}

// Solo se pueden retirar copias que Next Desk acaba de crear en segundo plano.
// Perder este registro al suspender el worker conserva ambas ventanas para la fusión manual.
const automaticWindows = new Map();
const LATE_RESTORE_MS = 60_000;

function tabLayout(tabs) {
  return JSON.stringify(tabs.map((tab) => [tab.pendingUrl || tab.url, tab.pinned]));
}

function tabIdentity(tabs) {
  return JSON.stringify(tabs.map((tab) => [tab.id, tab.groupId, tab.active]));
}

/** Identifica una copia automática por sus pestañas concretas, no solo por las páginas que muestra. */
export async function markAutomaticWindow(id, windowId) {
  const window = await chrome.windows.get(windowId, { populate: true });
  if (window.focused) return;
  const entry = { id, layout: tabLayout(window.tabs), identity: tabIdentity(window.tabs), deadline: Date.now() + LATE_RESTORE_MS };
  automaticWindows.set(windowId, entry);
  setTimeout(() => {
    if (automaticWindows.get(windowId) === entry) keepWindow(windowId);
  }, LATE_RESTORE_MS);
}

export function keepWindow(windowId) {
  automaticWindows.delete(windowId);
}

/** Conserva cualquier ventana usada o modificada. Solo retira las pestañas creadas por la reapertura automática. */
export async function preferLateWindow(id, windowId, bindings) {
  const copyId = bindings[id];
  const saved = automaticWindows.get(copyId);
  if (!saved || saved.id !== id || windowId === copyId || Object.values(bindings).includes(windowId)) return false;
  if (Date.now() > saved.deadline) {
    keepWindow(copyId);
    return false;
  }
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
  const matches = windows.filter((window) => !window.incognito && window.tabs.some((tab) => isWorkspaceTab(tab, id)));
  const restored = matches.find((window) => window.id === windowId);
  const copy = matches.find((window) => window.id === copyId);
  if (matches.length !== 2 || !restored || !copy || copy.focused || automaticWindows.get(copyId) !== saved) return false;
  if (tabLayout(restored.tabs) !== saved.layout || tabLayout(copy.tabs) !== saved.layout ||
      tabIdentity(copy.tabs) !== saved.identity || copy.tabs.some((tab) => tab.audible)) return false;
  keepWindow(copyId);
  await chrome.tabs.remove(copy.tabs.map((tab) => tab.id));
  return true;
}
