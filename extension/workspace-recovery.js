import { NEW_TAB, captureSnapshot } from "./workspace-model.js";

/**
 * Finds normal, unbound windows with the same ordered URLs and pinned tabs.
 * A new-tab page is incidental and an empty space is never a recovery match.
 */
export async function findRestoredWindows(workspace, bindings, ignoredWindowId) {
  const expected = fingerprint(workspace.snapshot.tabs);
  if (expected.length === 0) return [];

  const assigned = new Set(Object.values(bindings));
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
  return windows.filter((window) => {
    if (window.incognito || assigned.has(window.id) || window.id === ignoredWindowId) return false;

    const live = fingerprint(captureSnapshot(window.tabs ?? [], []).tabs);
    return live.length === expected.length &&
      live.every((tab, index) => tab.url === expected[index].url && tab.pinned === expected[index].pinned);
  });
}

function fingerprint(tabs) {
  return tabs.filter((tab) => tab.url !== NEW_TAB);
}
