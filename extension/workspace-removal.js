import { WorkspaceError } from "./workspace-model.js";
import { isWorkspaceTab } from "./workspace-tab.js";

const NORMAL_WINDOW = "normal";
const WINDOW_CLOSE_TIMEOUT_MS = 15_000;

/** Uses the live tabs because a snapshot omits internal and unsupported pages. */
export function removalConfirmation(workspaceId, window) {
  if (!window) return { kind: "saved" };
  const tabIds = (window.tabs ?? [])
    .filter((tab) => !isWorkspaceTab(tab, workspaceId))
    .map((tab) => tab.id)
    .sort((first, second) => first - second);
  return { kind: "window", windowId: window.id, tabIds };
}

export function authorizesRemoval(expected, confirmation) {
  if (expected.kind === "saved") return confirmation?.kind === expected.kind;
  if (expected.tabIds.length === 0) return true;
  return confirmation?.kind === expected.kind && confirmation.windowId === expected.windowId &&
    Array.isArray(confirmation.tabIds) && confirmation.tabIds.length === expected.tabIds.length &&
    expected.tabIds.every((id, index) => id === confirmation.tabIds[index]);
}

/** Waits for the native event, since Chrome can resolve remove() before a page allows the window to close. */
export async function closeWorkspaceWindow(windowId) {
  let timer;
  let onRemoved;
  const closed = new Promise((resolve) => {
    onRemoved = (removedId) => {
      if (removedId === windowId) resolve(true);
    };
    chrome.windows.onRemoved.addListener(onRemoved);
    timer = setTimeout(() => resolve(false), WINDOW_CLOSE_TIMEOUT_MS);
  });

  try {
    await chrome.windows.remove(windowId);
    const windows = await chrome.windows.getAll({ windowTypes: [NORMAL_WINDOW] });
    if (!windows.some((window) => window.id === windowId) || await closed) return;
    throw new WorkspaceError("Chrome no confirmó el cierre. El espacio sigue guardado.");
  } finally {
    clearTimeout(timer);
    chrome.windows.onRemoved.removeListener(onRemoved);
  }
}
