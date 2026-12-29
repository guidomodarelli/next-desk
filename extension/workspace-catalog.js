import { NAME_LIMIT, WorkspaceError } from "./workspace-model.js";

export const WORKSPACE_CATALOG_KEY = "workspaceCatalog";
export const GENERAL_SECTION = "general";
export const INACTIVE_SECTION = "inactive";
export const INACTIVITY_DAYS = 30;
export const CATALOG_SORT = Object.freeze({
  MANUAL: "manual", OPENED: "opened", UPDATED: "updated", STATUS: "status", NAME: "name",
});
/** Operaciones que comparten el panel y el proceso de fondo para organizar esta instalación. */
export const CATALOG_ACTION = Object.freeze({
  ADD_SECTION: "add-section", RENAME_SECTION: "rename-section", REMOVE_SECTION: "remove-section",
  MOVE_SECTION: "move-section-including-general", SET_EXPANDED: "set-expanded", SORT: "sort",
  ASSIGN: "assign", ASSIGN_MANY: "assign-many", MOVE_WORKSPACE: "move-workspace", ORDER: "order",
});

/** Preferencias de vista que no se envían a otros equipos. */
export const LOCAL_CATALOG_ACTIONS = new Set([CATALOG_ACTION.SET_EXPANDED, CATALOG_ACTION.SORT, CATALOG_ACTION.ORDER]);

/** General participa del orden sin convertirla en una sección editable o eliminable. */
export function orderedSections(sections, generalIndex = 0) {
  const ordered = [...sections];
  ordered.splice(generalIndex, 0, { id: GENERAL_SECTION, name: "General" });
  return ordered;
}

export function emptyCatalog() {
  return { sections: [], placements: {}, orders: {}, sorts: {}, activity: {}, expanded: {} };
}

/** Applies the saved order and appends new members in their original order. */
export function manualOrder(memberIds, savedIds = []) {
  const pending = new Set(memberIds);
  return [...savedIds.filter((id) => pending.delete(id)), ...pending];
}

function insertNear(values, id, targetId, edge) {
  const next = values.filter((value) => value !== id);
  const anchor = next.indexOf(targetId);
  next.splice(anchor < 0 ? next.length : anchor + (edge === "after" ? 1 : 0), 0, id);
  return next;
}

function sectionName(value) {
  const name = String(value ?? "").trim();
  if (!name || name.length > NAME_LIMIT) {
    throw new WorkspaceError(`Ingresá un nombre de sección de entre 1 y ${NAME_LIMIT} caracteres.`);
  }
  return name;
}

function hasSection(catalog, sectionId) {
  return sectionId === GENERAL_SECTION || sectionId === INACTIVE_SECTION ||
    catalog.sections.some((section) => section.id === sectionId);
}

/**
 * Asigna el espacio en la misma escritura que lo crea. Los borradores no modifican el catálogo.
 * @param {object} catalog Organización local vigente al confirmar el alta.
 * @param {string} id Identificador del nuevo espacio.
 * @param {string} [sectionId] Destino del alta, por defecto General.
 * @returns {object} Catálogo con la sección de destino abierta y el nuevo espacio al final.
 * @throws {WorkspaceError} Si la sección se disolvió o no admite espacios.
 */
export function catalogForCreation(catalog, id, sectionId = GENERAL_SECTION) {
  if (sectionId === INACTIVE_SECTION || !hasSection(catalog, sectionId)) {
    throw new WorkspaceError("La sección de destino ya no está disponible. Elegí otra para crear el espacio.");
  }
  return {
    ...catalog,
    placements: sectionId === GENERAL_SECTION ? catalog.placements : { ...catalog.placements, [id]: sectionId },
    expanded: { ...catalog.expanded, [sectionId]: true },
    activity: { ...catalog.activity, [id]: { createdAt: Date.now() } },
  };
}

/** Updates the panel's local organization without changing a workspace snapshot. */
export function updateCatalog(catalog, command, workspaces) {
  const { action, id, sectionId, name, sort, orderedIds, targetId, edge } = command;
  if (action === CATALOG_ACTION.ADD_SECTION) {
    return { ...catalog, sections: [...catalog.sections, { id: crypto.randomUUID(), name: sectionName(name) }] };
  }
  if (action === CATALOG_ACTION.RENAME_SECTION || action === CATALOG_ACTION.REMOVE_SECTION) {
    if (!catalog.sections.some((section) => section.id === sectionId)) {
      throw new WorkspaceError("Esa sección ya no está disponible.");
    }
    if (action === CATALOG_ACTION.RENAME_SECTION) {
      return { ...catalog, sections: catalog.sections.map((section) =>
        section.id === sectionId ? { ...section, name: sectionName(name) } : section) };
    }
    const placements = Object.fromEntries(Object.entries(catalog.placements).filter(([, value]) => value !== sectionId));
    const orders = { ...catalog.orders };
    const sorts = { ...catalog.sorts };
    const expanded = { ...catalog.expanded };
    delete orders[sectionId];
    delete sorts[sectionId];
    delete expanded[sectionId];
    const previousIndex = catalog.generalIndex ?? 0;
    const generalIndex = catalog.sections.findIndex((section) => section.id === sectionId) < previousIndex
      ? previousIndex - 1 : previousIndex;
    return { ...catalog, generalIndex, sections: catalog.sections.filter((section) => section.id !== sectionId), placements, orders, sorts, expanded };
  }

  if (action === CATALOG_ACTION.MOVE_SECTION) {
    const byId = new Map(orderedSections(catalog.sections, catalog.generalIndex).map((section) => [section.id, section]));
    if (!byId.has(id) || !byId.has(targetId) || id === targetId || !["before", "after"].includes(edge)) {
      throw new WorkspaceError("No se pudo cambiar el orden de las secciones.");
    }
    const ordered = insertNear([...byId.keys()], id, targetId, edge);
    return { ...catalog, generalIndex: ordered.indexOf(GENERAL_SECTION),
      sections: ordered.filter((key) => key !== GENERAL_SECTION).map((key) => byId.get(key)) };
  }
  if (!hasSection(catalog, sectionId)) throw new WorkspaceError("Esa sección ya no está disponible.");
  if (action === CATALOG_ACTION.SET_EXPANDED && typeof command.expanded === "boolean") {
    return { ...catalog, expanded: { ...catalog.expanded, [sectionId]: command.expanded } };
  }
  if (action === CATALOG_ACTION.SORT && Object.values(CATALOG_SORT).includes(sort)) {
    return { ...catalog, sorts: { ...catalog.sorts, [sectionId]: sort } };
  }

  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
  if ((action === CATALOG_ACTION.ASSIGN || action === CATALOG_ACTION.MOVE_WORKSPACE) &&
    workspaceIds.has(id) && sectionId !== INACTIVE_SECTION) {
    const placements = { ...catalog.placements };
    if (sectionId === GENERAL_SECTION) delete placements[id];
    else placements[id] = sectionId;
    const orders = Object.fromEntries(Object.entries(catalog.orders).map(([key, ids]) =>
      [key, ids.filter((member) => member !== id)]));
    const members = workspaces.map((workspace) => workspace.id)
      .filter((member) => (placements[member] ?? GENERAL_SECTION) === sectionId && member !== id);
    const ordered = manualOrder(members, orders[sectionId]);
    orders[sectionId] = insertNear(ordered, id, targetId, edge);
    return { ...catalog, placements, orders, activity: {
      ...catalog.activity, [id]: { ...catalog.activity[id], updatedAt: Date.now() },
    } };
  }

  if (action === CATALOG_ACTION.ASSIGN_MANY && Array.isArray(command.ids) && command.ids.length) {
    return command.ids.reduce((current, workspaceId) =>
      updateCatalog(current, { action: CATALOG_ACTION.ASSIGN, id: workspaceId, sectionId }, workspaces), catalog);
  }

  if (action === CATALOG_ACTION.ORDER && Array.isArray(orderedIds) && orderedIds.length > 1 &&
    new Set(orderedIds).size === orderedIds.length && orderedIds.every((member) => workspaceIds.has(member))) {
    const previous = catalog.orders[sectionId] ?? [];
    const reordered = new Set(orderedIds);
    return { ...catalog, orders: { ...catalog.orders, [sectionId]: [
      ...orderedIds, ...previous.filter((member) => !reordered.has(member)),
    ] } };
  }
  throw new WorkspaceError("No se pudo organizar el espacio con esa opción.");
}

/** Tracks only the observation time on this installation; keeps legacy dates unknown. */
export function catalogAfterWorkspaceChange(catalog, previous, current, now) {
  const previousById = new Map(previous.map((workspace) => [workspace.id, workspace]));
  const ids = new Set(current.map((workspace) => workspace.id));
  const activity = {};
  const placements = {};
  for (const workspace of current) {
    const before = previousById.get(workspace.id);
    const existing = catalog.activity[workspace.id];
    if (!before || before.name !== workspace.name || JSON.stringify(before.snapshot) !== JSON.stringify(workspace.snapshot)) {
      activity[workspace.id] = { ...existing, updatedAt: now };
    } else if (existing) {
      activity[workspace.id] = existing;
    }
    const assigned = catalog.placements[workspace.id];
    if (assigned) placements[workspace.id] = assigned;
  }
  const orders = Object.fromEntries(Object.entries(catalog.orders).map(([key, order]) =>
    [key, order.filter((id) => ids.has(id))]));
  return { ...catalog, activity, placements, orders };
}
