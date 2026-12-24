import { NEW_TAB, WorkspaceError, restorableUrl } from "./workspace-model.js";
import { WORKSPACE_TAB_PAGE, moveLiveTab, isWorkspaceTab, workspaceIdFromTab } from "./workspace-tab.js";

function pageUrl(tab) {
  const url = restorableUrl(tab.pendingUrl || tab.url);
  return url === NEW_TAB ? null : url;
}

/** Solo ofrece fusionar dos ventanas del mismo espacio, nunca por coincidencia de páginas. */
export async function planWindowMerge(id, bindings, panelWindowId) {
  const labels = (await chrome.tabs.query({ url: chrome.runtime.getURL(`${WORKSPACE_TAB_PAGE}*`), windowType: "normal" }))
    .filter((tab) => !tab.incognito && isWorkspaceTab(tab, id));
  if (labels.length !== 2 || labels[0].windowId === labels[1].windowId) return;
  const assigned = new Set(Object.values(bindings));
  if (labels.some((tab) => assigned.has(tab.windowId) && tab.windowId !== bindings[id])) return;
  if (bindings[id] !== undefined && !labels.some((tab) => tab.windowId === bindings[id])) return;

  const preferred = bindings[id] ?? panelWindowId;
  const target = labels.find((tab) => tab.windowId === preferred) ?? labels.sort((first, second) => first.windowId - second.windowId)[0];
  const source = labels.find((tab) => tab !== target);
  const [kept, incoming] = await Promise.all([target, source].map((label) =>
    chrome.tabs.query({ windowId: label.windowId })));
  if (![kept, incoming].every((tabs, index) => {
    const markers = tabs.filter(workspaceIdFromTab);
    return markers.length === 1 && markers[0].id === [target, source][index].id && isWorkspaceTab(markers[0], id);
  })) return;

  const existing = new Map(kept.filter(pageUrl).map((tab) => [pageUrl(tab), tab]));
  const moves = [];
  const duplicates = [];
  for (const tab of incoming) {
    if (tab.id === source.id) continue;
    const original = existing.get(pageUrl(tab));
    if (original) duplicates.push({ tab, original });
    else moves.push(tab);
  }
  // La confirmación cubre también navegaciones que conservan el ID de pestaña.
  const state = [kept, incoming].map((tabs) => tabs.map((tab) =>
    [tab.windowId, tab.id, tab.pendingUrl || tab.url, tab.pinned, tab.groupId]));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(state)));
  const confirmation = {
    token: btoa(String.fromCharCode(...new Uint8Array(digest))),
    linked: bindings[id] !== undefined, moveCount: moves.length, duplicateCount: duplicates.length, current: target.windowId === panelWindowId,
  };
  return { target, source, moves, duplicates, confirmation };
}

/** Conserva el grupo de destino si una página repetida ya está agrupada o fijada. */
async function restoreMergedGroups(groups, { moves, duplicates, target }) {
  if (!groups.length) return;
  const live = await chrome.tabs.query({ windowId: target.windowId });
  const available = new Set(live.filter((tab) => !tab.pinned &&
    tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE).map((tab) => tab.id));
  for (const { id, title, color, collapsed } of groups) {
    const tabIds = moves.filter((tab) => tab.groupId === id).map((tab) => tab.id);
    if (!tabIds.every((tabId) => available.has(tabId))) {
      throw new WorkspaceError("Cambió el destino de las pestañas agrupadas.");
    }
    for (const { tab, original } of duplicates) {
      if (tab.groupId === id && available.delete(original.id)) tabIds.push(original.id);
    }
    if (!tabIds.length) continue;
    const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId: target.windowId } });
    await chrome.tabGroups.update(groupId, { title: title ?? "", color, collapsed });
  }
}

/** Chrome elimina los grupos vacíos. Recupera solo los miembros trasladados, incluso si falla otro traslado. */
async function transferTabs({ source, target, moves, duplicates }) {
  const groups = await chrome.tabGroups.query({ windowId: source.windowId });
  const completed = { target, moves: [], duplicates: [] };
  try {
    for (const tab of moves) {
      const live = await chrome.tabs.get(tab.id);
      if (live.windowId !== source.windowId || (live.pendingUrl || live.url) !== (tab.pendingUrl || tab.url)) {
        throw new WorkspaceError("Cambió una pestaña durante el traslado.");
      }
      const warning = await moveLiveTab(tab, target.windowId);
      completed.moves.push(tab);
      if (warning) throw new WorkspaceError(warning);
    }
    for (const { tab, original } of duplicates) {
      const [copy, kept] = await Promise.all([chrome.tabs.get(tab.id), chrome.tabs.get(original.id)]);
      if (copy.windowId !== source.windowId || kept.windowId !== target.windowId ||
          pageUrl(copy) !== pageUrl(tab) || pageUrl(kept) !== pageUrl(tab)) {
        throw new WorkspaceError("Cambió una de las páginas repetidas.");
      }
      if (copy.pinned && !kept.pinned) await chrome.tabs.update(kept.id, { pinned: true });
      await chrome.tabs.remove(tab.id);
      completed.duplicates.push({ tab, original });
    }
  } catch (error) {
    try {
      await restoreMergedGroups(groups, completed);
    } catch (groupError) {
      throw new AggregateError([error, groupError], "Fallaron el traslado y la recuperación de grupos.");
    }
    throw error;
  }
  await restoreMergedGroups(groups, completed);
}

/** Conserva pestañas vivas. Retira el identificador al final para poder reanudar si Chrome interrumpe el traslado. */
export async function mergeWorkspaceWindows(plan) {
  const { source, target } = plan;
  try {
    await transferTabs(plan);
    const remaining = await chrome.tabs.query({ windowId: source.windowId });
    if (remaining.length !== 1 || remaining[0].id !== source.id ||
        workspaceIdFromTab(remaining[0]) !== workspaceIdFromTab(source)) {
      throw new WorkspaceError("Cambió la ventana de origen.");
    }
    const retained = await chrome.tabs.get(target.id);
    if (retained.windowId !== target.windowId || workspaceIdFromTab(retained) !== workspaceIdFromTab(target)) {
      throw new WorkspaceError("Cambió la ventana de destino.");
    }
    await chrome.tabs.remove(source.id);
  } catch (error) {
    console.error("No se completó la fusión de ventanas", { sourceId: source.windowId, targetId: target.windowId, error });
    throw new WorkspaceError("La fusión se interrumpió. Las pestañas ya movidas siguen en destino. Revisá las ventanas y volvé a abrir el espacio.", { cause: error });
  }
}
