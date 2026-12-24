import { NEW_TAB } from "./workspace-model.js";

const MOVE_TO_END = -1;
export const WORKSPACE_TAB_PAGE = "workspace-tab.html";

export function workspaceTabUrl(workspaceId) {
  return chrome.runtime.getURL(`${WORKSPACE_TAB_PAGE}#${encodeURIComponent(workspaceId)}`);
}

/** Identifies only pages belonging to this extension, including a pending load. */
export function workspaceIdFromTabUrl(url) {
  const prefix = chrome.runtime.getURL(`${WORKSPACE_TAB_PAGE}#`);
  if (!url?.startsWith(prefix)) return null;
  try {
    return decodeURIComponent(url.slice(prefix.length)) || null;
  } catch {
    return null;
  }
}

export function workspaceIdFromTab(tab) {
  return workspaceIdFromTabUrl(tab.pendingUrl || tab.url);
}

export function isWorkspaceTab(tab, workspaceId) {
  return workspaceIdFromTab(tab) === workspaceId;
}

async function currentWorkspaceTab(tab, windowId, workspaceId) {
  const liveTab = await chrome.tabs.get(tab.id).catch(() => null);
  return liveTab?.windowId === windowId && isWorkspaceTab(liveTab, workspaceId) ? liveTab : null;
}

async function removeWorkspaceTabs(tabs, windowId) {
  for (const tab of tabs) {
    const id = workspaceIdFromTab(tab);
    if (!id) continue;
    const liveTab = await currentWorkspaceTab(tab, windowId, id);
    if (liveTab) await chrome.tabs.remove(liveTab.id);
  }
}

export function firstUnpinnedTabIndex(tabs) {
  return tabs.filter((tab) => tab.pinned).length;
}

/** Keeps the label visible as the first unpinned tab, outside any tab group. */
export async function ensureWorkspaceTab(windowId, workspaceId, tabs) {
  const anchors = tabs.filter((tab) => isWorkspaceTab(tab, workspaceId));
  const existing = anchors.find((tab) => tab.active) ?? anchors[0];
  const index = firstUnpinnedTabIndex(tabs.filter((tab) => tab.id !== existing?.id));
  const anchor = existing ?? await chrome.tabs.create({
    windowId, url: workspaceTabUrl(workspaceId), index, active: false,
  });

  let label = anchor.pinned ? await chrome.tabs.update(anchor.id, { pinned: false }) : anchor;
  if (label && label.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
    await chrome.tabs.ungroup(label.id);
    label = await chrome.tabs.get(label.id);
  }
  if (label && label.index !== index) {
    await chrome.tabs.move(label.id, { index });
  }

  const others = tabs.filter((tab) => tab.id !== anchor.id && workspaceIdFromTab(tab));
  if (others.length && await currentWorkspaceTab(anchor, windowId, workspaceId)) {
    await removeWorkspaceTabs(others, windowId);
  }
}

/** Removes only this workspace's tabs, leaving an empty browser window open. */
export async function discardWorkspaceTab(windowId, workspaceId) {
  const tabs = await chrome.tabs.query({ windowId });
  const anchors = tabs.filter((tab) => isWorkspaceTab(tab, workspaceId));
  if (!anchors.length) return;

  if (anchors.length === tabs.length) {
    const keep = anchors.find((tab) => tab.active) ?? anchors[0];
    const liveTab = await currentWorkspaceTab(keep, windowId, workspaceId);
    if (liveTab) {
      await chrome.tabs.update(liveTab.id, { url: NEW_TAB, pinned: false });
      await removeWorkspaceTabs(anchors.filter((tab) => tab.id !== keep.id), windowId);
      return;
    }
  }

  await removeWorkspaceTabs(anchors, windowId);
}

/** Traslada una pestaña al final de su bloque y recupera el fijado que Chrome puede quitar. */
export async function moveLiveTab(tab, windowId) {
  const index = tab.pinned ? (await chrome.tabs.query({ windowId, pinned: true })).length : MOVE_TO_END;
  const moved = await chrome.tabs.move(tab.id, { windowId, index });
  if (moved?.windowId !== windowId) throw new Error("La pestaña no llegó a la ventana de destino.");
  if (tab.pinned && !moved.pinned) {
    try {
      await chrome.tabs.update(tab.id, { pinned: true });
    } catch (error) {
      console.error("No se pudo fijar la pestaña trasladada", { tabId: tab.id, windowId, error });
      return "La pestaña se movió. Chrome no pudo fijarla en el destino.";
    }
  }
}
