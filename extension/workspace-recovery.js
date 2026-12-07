import { NEW_TAB, captureSnapshot } from "./workspace-model.js";
import { firstUnpinnedTabIndex, isWorkspaceTab, workspaceIdFromTab } from "./workspace-tab.js";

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
