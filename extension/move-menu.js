import { GENERAL_SECTION, WORKSPACE_CATALOG_KEY, emptyCatalog, manualOrder, orderedSections } from "./workspace-catalog.js";
import { MOVE_REQUEST_KEY, STORAGE_KEY } from "./workspace-model.js";

const MENU_ID = "move-tab-to-next-desk";
const SEARCH_ID = `${MENU_ID}:search`;
const WORKSPACE_PREFIX = `${MENU_ID}:workspace:`;
const SEPARATOR_PREFIX = `${MENU_ID}:separator:`;
const PAGE_CONTEXT = "page";
const SIGNATURE_KEY = "moveMenuSignature";
const ACTION_TITLE = "Next Desk";
const ATTENTION_TITLE = "Next Desk · Abrí el panel para terminar de mover las pestañas";
let pendingUpdate = Promise.resolve();

/** Evita que Chrome interprete «&» como atajo de teclado y «%s» como el texto seleccionado. */
function menuTitle(name) {
  return name.replaceAll("&", "&&").replaceAll("%s", "%\u200bs");
}

/** Lista los espacios en el orden de las secciones, con un separador entre una y otra. */
export function moveMenuItems(workspaces, catalog) {
  const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  const sections = orderedSections(catalog.sections, catalog.generalIndex);
  const known = new Set(sections.map(({ id }) => id));
  const items = [];
  for (const { id: sectionId } of sections) {
    const members = workspaces.map(({ id }) => id).filter((id) => {
      const assigned = catalog.placements[id];
      return (known.has(assigned) ? assigned : GENERAL_SECTION) === sectionId;
    });
    if (!members.length) continue;
    if (items.length) items.push({ id: SEPARATOR_PREFIX + sectionId, type: "separator" });
    const visible = new Set(members);
    for (const id of manualOrder(members, (catalog.orders[sectionId] ?? []).filter((member) => visible.has(member)))) {
      items.push({ id: WORKSPACE_PREFIX + id, title: menuTitle(byId.get(id).name) });
    }
  }
  if (items.length) items.push({ id: SEPARATOR_PREFIX + "search", type: "separator" });
  return [...items, { id: SEARCH_ID, title: "Buscar destino…" }];
}

function createMenuItem(properties) {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create(properties, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

async function rebuildMenu() {
  const stored = await chrome.storage.local.get([STORAGE_KEY, WORKSPACE_CATALOG_KEY]);
  const items = moveMenuItems(stored[STORAGE_KEY] ?? [], stored[WORKSPACE_CATALOG_KEY] ?? emptyCatalog());
  // Los espacios se guardan con cada navegación. El menú solo cambia con los nombres o el orden.
  const signature = JSON.stringify(items);
  if ((await chrome.storage.session.get(SIGNATURE_KEY))[SIGNATURE_KEY] === signature) return;

  await chrome.storage.session.remove(SIGNATURE_KEY);
  await chrome.contextMenus.removeAll();
  const tabContext = chrome.contextMenus.ContextType?.TAB;
  const contexts = tabContext ? [tabContext, PAGE_CONTEXT] : [PAGE_CONTEXT];
  await createMenuItem({ id: MENU_ID, title: "Mover a Next Desk", contexts });
  for (const item of items) await createMenuItem({ ...item, parentId: MENU_ID, contexts });
  await chrome.storage.session.set({ [SIGNATURE_KEY]: signature });
}

function updateMenu() {
  pendingUpdate = pendingUpdate.then(rebuildMenu)
    .catch((error) => console.error("Workspace context menu could not be configured", { error }));
}

function requestKey(windowId) {
  return `${MOVE_REQUEST_KEY}:${windowId}`;
}

/** Entrega una sola vez el traslado que quedó esperando al panel de esa ventana. */
export async function takeMoveRequest(windowId) {
  const key = requestKey(windowId);
  const request = (await chrome.storage.session.get(key))[key];
  if (!request) return null;
  await chrome.storage.session.remove(key);
  if (request.workspaceId) {
    await chrome.action.setBadgeText({ text: "" });
    await chrome.action.setTitle({ title: ACTION_TITLE });
  }
  return request;
}

/** Chrome solo permite abrir el panel durante el clic, por eso un traslado pendiente se señala en el icono. */
async function leaveForPanel(windowId, request) {
  await chrome.action.setBadgeText({ text: "!" });
  await chrome.action.setTitle({ title: ATTENTION_TITLE });
  await chrome.storage.session.set({ [requestKey(windowId)]: request });
}

/**
 * Agrega «Mover a Next Desk» al menú de las pestañas y de la página.
 * @param {object} worker Operaciones del servicio.
 * @param {Function} worker.enqueue Serializa el traslado con las demás escrituras.
 * @param {Function} worker.moveTabs Traslada las pestañas y puede pedir una decisión con `recovery`.
 * @param {Function} worker.getWindowId Ventana vinculada al espacio, si tiene una.
 */
export function installMoveMenu({ enqueue, moveTabs, getWindowId }) {
  chrome.runtime.onInstalled.addListener(updateMenu);
  chrome.runtime.onStartup.addListener(updateMenu);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes[STORAGE_KEY] || changes[WORKSPACE_CATALOG_KEY])) updateMenu();
  });

  chrome.contextMenus.onClicked.addListener(({ menuItemId }, tab) => {
    if (tab?.id === undefined || tab.incognito) return;
    const workspaceId = String(menuItemId).startsWith(WORKSPACE_PREFIX) ? menuItemId.slice(WORKSPACE_PREFIX.length) : null;
    if (!workspaceId && menuItemId !== SEARCH_ID) return;

    const { windowId } = tab;
    // Invoke the side-panel API in the click handler to retain Chrome's user gesture.
    const opened = workspaceId ? Promise.resolve() : chrome.sidePanel.open({ windowId });
    const selection = chrome.tabs.query({ windowId, highlighted: true });
    void Promise.all([selection, opened]).then(([selected]) => enqueue(async () => {
      const selectedIds = selected.map(({ id }) => id);
      // Como en Chrome, el clic sobre una pestaña fuera de la selección actúa solo sobre ella.
      const tabIds = selectedIds.includes(tab.id) ? selectedIds : [tab.id];
      if (!workspaceId) {
        await chrome.storage.session.set({ [requestKey(windowId)]: { tabIds } });
        return;
      }
      if (await getWindowId(workspaceId) === windowId) return;
      const result = await moveTabs({ id: workspaceId, windowId, tabIds }).catch((error) => {
        console.error("Tabs could not be moved from the context menu", { workspaceId, error });
        return null;
      });
      if (!result || result.recovery) await leaveForPanel(windowId, { tabIds, workspaceId });
    })).catch((error) => console.error("Workspace move could not start", { windowId, error }));
  });
}
