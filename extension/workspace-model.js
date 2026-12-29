export const STORAGE_KEY = "workspaces";
export const BINDINGS_KEY = "workspaceWindows";
export const RECENT_WORKSPACES_KEY = "recentWorkspaces";
export const MOVE_REQUEST_KEY = "moveTabRequest";
export const SWITCH_RECENT_COMMAND = "switch-recent-workspace";
export const BACKUP_VERSION = 1;
export const NAME_LIMIT = 80;
export const BACKUP_FILE_LIMIT = 5 * 1024 * 1024;
export const NEW_TAB = "chrome://newtab/";
export const MESSAGE = Object.freeze({
  LIST: "list",
  LIST_TABS: "list-tabs",
  FOCUS_TAB: "focus-tab",
  CATALOG: "catalog",
  UPDATE_CATALOG: "update-catalog",
  NEXT_WORKSPACE_NAME: "next-workspace-name",
  CREATE: "create",
  OPEN: "open",
  RENAME: "rename",
  LINK: "link",
  REMOVE: "remove",
  REMOVE_MANY: "remove-many",
  MOVE: "move",
  TAKE_MOVE_REQUEST: "take-move-request",
  RECOVER: "recover",
  DRIVE_STATUS: "drive-status",
  DRIVE_CONNECT: "drive-connect",
  DRIVE_SYNC: "drive-sync",
  DRIVE_DISCONNECT: "drive-disconnect",
  EXPORT: "export",
  IMPORT: "import",
});

/**
 * Serializa sin depender del orden de los campos. Chrome los devuelve ordenados
 * alfabéticamente, por lo que JSON.stringify distingue valores que son iguales.
 */
export function signature(value) {
  return JSON.stringify(value, (key, entry) => entry && typeof entry === "object" && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([first], [second]) => first < second ? -1 : 1)) : entry);
}

const WEB_PROTOCOLS = new Set(["https:", "http:"]);
const GROUP_COLORS = new Set(["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"]);

export class WorkspaceError extends Error {}

export function workspaceName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > NAME_LIMIT) {
    throw new WorkspaceError(`Ingresá un nombre de entre 1 y ${NAME_LIMIT} caracteres.`);
  }
  return name;
}

export function restorableUrl(value) {
  if (typeof value !== "string") return null;
  if (value === NEW_TAB) return value;
  try {
    const url = new URL(value);
    return WEB_PROTOCOLS.has(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Converts a live browser window to a portable snapshot. Group IDs are local to
 * the snapshot, so the browser may assign new IDs when restoring the groups.
 */
export function captureSnapshot(tabs, groups) {
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const capturedGroups = [];
  const groupIndexes = new Map();
  const capturedTabs = [];
  let activeIndex = 0;

  for (const tab of [...tabs].sort((firstTab, secondTab) => firstTab.index - secondTab.index)) {
    const url = restorableUrl(tab.pendingUrl || tab.url);
    if (!url) continue;

    const group = groupsById.get(tab.groupId);
    if (group && !groupIndexes.has(group.id)) {
      groupIndexes.set(group.id, capturedGroups.length);
      capturedGroups.push({ title: group.title ?? "", color: group.color, collapsed: group.collapsed });
    }
    if (tab.active) activeIndex = capturedTabs.length;
    capturedTabs.push({ url, pinned: tab.pinned, groupIndex: groupIndexes.get(tab.groupId) ?? null });
  }

  return { tabs: capturedTabs, groups: capturedGroups, activeIndex };
}

const invalidBackup = () => new WorkspaceError("El archivo no tiene el formato de copia de Next Desk.");

/**
 * Validates the complete backup before returning any entries for import.
 */
export function readBackup(content) {
  let backup;
  try {
    backup = JSON.parse(content);
  } catch {
    throw invalidBackup();
  }
  if (backup?.version !== BACKUP_VERSION || !Array.isArray(backup.workspaces)) {
    throw invalidBackup();
  }

  return backup.workspaces.map((workspace) => readWorkspace(workspace, crypto.randomUUID()));
}

/** Normalizes a workspace payload from a backup or a Google Drive document. */
export function readWorkspace(workspace, id) {
  const snapshot = workspace?.snapshot;
  if (!Array.isArray(snapshot?.tabs) || !Array.isArray(snapshot.groups) ||
      !Number.isInteger(snapshot.activeIndex) || snapshot.activeIndex < 0 ||
      snapshot.activeIndex >= Math.max(1, snapshot.tabs.length)) {
    throw invalidBackup();
  }

  const groups = snapshot.groups.map((group) => {
    if (typeof group?.title !== "string" || !GROUP_COLORS.has(group.color) || typeof group.collapsed !== "boolean") {
      throw invalidBackup();
    }
    return { title: group.title, color: group.color, collapsed: group.collapsed };
  });

  const tabs = snapshot.tabs.map((tab) => {
    const url = restorableUrl(tab?.url);
    const groupIndex = tab?.groupIndex;
    if (!url || typeof tab.pinned !== "boolean" ||
        (groupIndex !== null && (!Number.isInteger(groupIndex) || groupIndex < 0 || groupIndex >= groups.length || tab.pinned))) {
      throw invalidBackup();
    }
    return { url, pinned: tab.pinned, groupIndex };
  });

  return {
    id,
    name: workspaceName(workspace.name),
    snapshot: { tabs, groups, activeIndex: snapshot.activeIndex },
  };
}
