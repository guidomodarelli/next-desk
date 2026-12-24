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
  if (expected.length === 0) return [];

  return candidates.filter((window) => {
    const tabs = window.tabs ?? [];
    if (tabs.some(workspaceIdFromTab)) return false;
    const live = fingerprint(captureSnapshot(tabs, []).tabs);
    return live.length === expected.length &&
      live.every((tab, index) => tab.url === expected[index].url && tab.pinned === expected[index].pinned);
  });
}

function fingerprint(tabs) {
  return tabs.filter((tab) => tab.url !== NEW_TAB);
}
