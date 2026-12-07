import { NEW_TAB } from "./workspace-model.js";

const WORKSPACE_TAB_PAGE = "workspace-tab.html";
const FIRST_TAB_INDEX = 0;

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

/** Keeps exactly one extension tab first and pinned, without replacing any site. */
export async function ensureWorkspaceTab(windowId, workspaceId, tabs) {
  const anchors = tabs.filter((tab) => isWorkspaceTab(tab, workspaceId));
  const anchor = anchors.find((tab) => tab.active) ?? anchors[0] ?? await chrome.tabs.create({
    windowId, url: workspaceTabUrl(workspaceId), index: FIRST_TAB_INDEX, pinned: true, active: false,
  });

  const pinned = anchor.pinned ? anchor : await chrome.tabs.update(anchor.id, { pinned: true });
  if (pinned && pinned.index !== FIRST_TAB_INDEX) {
    await chrome.tabs.move(pinned.id, { index: FIRST_TAB_INDEX });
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
