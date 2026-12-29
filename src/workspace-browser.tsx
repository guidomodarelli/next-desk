import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useOptimistic, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  ArrowDown, ArrowDownAZ, ArrowDownWideNarrow, ArrowUp, Check, ChevronRight, CircleDot, Clock, Ellipsis,
  FolderInput, FolderMinus, FolderOpen, FolderPlus, History, ListChecks, ListFilter, ListOrdered, PanelsTopLeft, Pencil, Plus, SearchX, X,
} from "lucide-react";
import { AccordionGroup, AccordionSection } from "./reui/accordion/accordion";
import { Button } from "./reui/button/button";
import type { DropdownItem } from "./reui/dropdown-menu/dropdown-menu";
import { DropdownMenu } from "./reui/dropdown-menu/dropdown-menu";
import { EmptyState } from "./reui/empty-state/empty-state";
import { SearchField } from "./reui/search-field/search-field";
import { Skeleton } from "./reui/skeleton/skeleton";
import { toast } from "./reui/sonner/sonner";
import { Tooltip } from "./reui/tooltip/tooltip";
import { NAME_LIMIT } from "../extension/workspace-model.js";
import { navigateResults } from "./result-navigation";
import { InlineNameEditor } from "./inline-name-editor";
import { NameButton } from "./name-button";
import { SelectableRow, SelectionToolbar, countSpaces } from "./workspace-selection";
import { DraggableSection, DraggableWorkspace, useWorkspaceDrag } from "./workspace-drag";
import { indexWorkspaces, searchWorkspaces, sortWorkspaceMatches, workspaceSection } from "./workspace-search";
import type { TextPart, WorkspaceFilter, WorkspaceMatch } from "./workspace-search";
import type { Catalog, Workspace } from "./use-workspaces";
import { CATALOG_ACTION, CATALOG_SORT, GENERAL_SECTION, INACTIVE_SECTION, INACTIVITY_DAYS, orderedSections } from "../extension/workspace-catalog.js";

const FILTERS = [
  { value: "all", label: "Todos" },
  { value: "open", label: "Abiertos" },
  { value: "saved", label: "Guardados" },
] as const;

const SORTS = [
  { value: CATALOG_SORT.MANUAL, label: "Manual", Icon: ListOrdered },
  { value: CATALOG_SORT.OPENED, label: "Última apertura", Icon: History },
  { value: CATALOG_SORT.UPDATED, label: "Última modificación", Icon: Clock },
  { value: CATALOG_SORT.STATUS, label: "Estado", Icon: CircleDot },
  { value: CATALOG_SORT.NAME, label: "Nombre", Icon: ArrowDownAZ },
] as const;

const MINUTE_MS = 60_000;
const SECTION_CONTROLS = {
  name: ".workspace-section-name",
  create: ".workspace-section-create",
  actions: ".workspace-section-actions [aria-haspopup=menu]",
};
const DATE = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", year: "numeric" });
const DATE_WITH_TIME = new Intl.DateTimeFormat("es-AR", { dateStyle: "long", timeStyle: "short" });

type Section = { id: string; name: string };
type Command = Record<string, unknown>;
interface WorkspaceBrowserProps {
  workspaces: Workspace[];
  catalog: Catalog;
  loading: boolean;
  listError: string;
  busy: boolean;
  editingId: string | null;
  workspaceDraft: { sectionId: string; renderEditor: (saveBlockedReason?: string) => ReactNode } | null;
  createInSection: (sectionId: string, capture: boolean) => void;
  canCapture: boolean;
  searchReset: number;
  createFromSearch: (name: string) => void;
  openWorkspace: (workspace: Workspace) => void;
  changeCatalog: (command: Command) => Promise<void>;
  organize: (command: Command, message?: string) => void;
  removeSelected: (workspaces: Workspace[], trigger: HTMLButtonElement) => void;
  renderRow: (match: WorkspaceMatch, actions: DropdownItem[]) => ReactNode;
}

export function Highlight({ parts }: { parts: TextPart[] }) {
  return parts.map((part, index) => part.match
    ? <mark key={index} className="workspace-match">{part.text}</mark>
    : part.text);
}

export function ActivityDate({ label, value }: { label: string; value: number }) {
  return <>
    <dt>{label}</dt>
    <dd><time dateTime={new Date(value).toISOString()} title={DATE_WITH_TIME.format(value)}>{DATE.format(value)}</time></dd>
  </>;
}

/**
 * Busca el control al cerrar el editor, incluso si se reordenó la sección mientras estaba abierto.
 * @param id - Identificador estable de la sección.
 * @param control - Acción desde la que se inició la edición.
 * @returns El botón de origen si la sección sigue disponible.
 */
export function sectionButton(id: string, control: keyof typeof SECTION_CONTROLS) {
  return document.getElementById(`section-${id}`)?.querySelector<HTMLButtonElement>(SECTION_CONTROLS[control]);
}

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLElement &&
    Boolean(target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])"));
}

/** Al anticipar un plegado se reutilizan las filas y los menús de las demás secciones. */
const WorkspaceSectionRows = memo(function WorkspaceSectionRows({
  members, sectionId, groups, catalog, searching, filtering, draggingEnabled, busy, organize, renderRow, selection, toggleSelected,
}: Pick<WorkspaceBrowserProps, "catalog" | "busy" | "organize" | "renderRow"> & {
  members: WorkspaceMatch[];
  sectionId: string;
  groups: Section[];
  searching: boolean;
  filtering: boolean;
  draggingEnabled: boolean;
  selection: ReadonlySet<string> | null;
  toggleSelected: (id: string) => void;
}) {
  const entries = sortWorkspaceMatches(members, catalog, sectionId, searching);
  const sort = catalog.sorts[sectionId] ?? CATALOG_SORT.MANUAL;
  const ids = entries.map((entry) => entry.workspace.id);
  if (selection) return entries.map(({ workspace, name, domains }) => <li key={workspace.id} id={workspace.id}>
    <SelectableRow workspace={workspace} checked={selection.has(workspace.id)} disabled={busy} onToggle={() => toggleSelected(workspace.id)}>
      <span className="workspace-copy">
        <strong className="workspace-name" title={workspace.name}><Highlight parts={name} /></strong>
        {domains.length > 0 && <span className="workspace-domains">
          {domains.map((parts) => <span key={parts.map((part) => part.text).join("")}><Highlight parts={parts} /></span>)}
        </span>}
      </span>
    </SelectableRow>
  </li>);
  return entries.map((match, index) => {
    const assigned = catalog.placements[match.workspace.id] ?? GENERAL_SECTION;
    const rowActions: DropdownItem[] = [];
    const destinations = groups.filter((group) => group.id !== INACTIVE_SECTION && group.id !== assigned);
    if (destinations.length) rowActions.push({
      label: "Mover a", icon: <FolderInput size={14} aria-hidden="true" />, disabled: busy,
      level: {
        searchLabel: "Buscar sección",
        items: destinations.map((target) => ({ label: target.name, value: target.id, disabled: busy })),
        onValueChange: (sectionId) => organize({ action: CATALOG_ACTION.ASSIGN, id: match.workspace.id, sectionId }),
      },
    });

    if (!filtering && sort === CATALOG_SORT.MANUAL) {
      const reorder = (offset: number) => {
        const orderedIds = [...ids];
        [orderedIds[index], orderedIds[index + offset]] = [orderedIds[index + offset], orderedIds[index]];
        organize({ action: CATALOG_ACTION.ORDER, sectionId, orderedIds });
      };
      if (index > 0) rowActions.push({ label: "Mover arriba", icon: <ArrowUp size={14} />, onSelect: () => reorder(-1), disabled: busy });
      if (index < entries.length - 1) rowActions.push({ label: "Mover abajo", icon: <ArrowDown size={14} />, onSelect: () => reorder(1), disabled: busy });
    }

    return <DraggableWorkspace key={match.workspace.id} id={match.workspace.id} sectionId={sectionId}
      enabled={draggingEnabled} acceptsDrops={sectionId !== INACTIVE_SECTION && sort === CATALOG_SORT.MANUAL}>
      {renderRow(match, rowActions)}
    </DraggableWorkspace>;
  });
});

export function WorkspaceBrowser({
  workspaces, catalog, loading, listError, busy, editingId, workspaceDraft, searchReset,
  createFromSearch, createInSection, canCapture, openWorkspace, changeCatalog, organize, removeSelected, renderRow,
}: WorkspaceBrowserProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<WorkspaceFilter>("all");
  const [sectionEditor, setSectionEditor] = useState<Section | "new" | null>(null);
  const [expansion, previewExpansion] = useOptimistic(catalog.expanded ?? {},
    (current: Record<string, boolean>, change: { id: string; open: boolean }) => ({ ...current, [change.id]: change.open }));
  const [now, setNow] = useState(Date.now);
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const headingActions = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const newSectionButton = useRef<HTMLButtonElement>(null);
  const sectionFocus = useRef<{ id: string; fromName: boolean } | "new" | null>(null);

  useLayoutEffect(() => {
    if (sectionEditor || !sectionFocus.current) return;
    const origin = sectionFocus.current;
    sectionFocus.current = null;
    const target = origin === "new" ? newSectionButton.current :
      sectionButton(origin.id, origin.fromName ? "name" : "actions");
    (target ?? search.current ?? newSectionButton.current)?.focus();
  }, [sectionEditor]);

  useEffect(() => {
    setQuery("");
    setFilter("all");
  }, [searchReset]);

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), MINUTE_MS);
    const onShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
        isEditableTarget(event.target) || document.querySelector('[role="dialog"][data-state="open"]') || !search.current || search.current.closest("[hidden]")) return;
      event.preventDefault();
      search.current.focus();
      search.current.select();
    };
    document.addEventListener("keydown", onShortcut);
    return () => {
      document.removeEventListener("keydown", onShortcut);
      clearInterval(clock);
    };
  }, []);

  const index = useMemo(() => indexWorkspaces(workspaces), [workspaces]);
  const matches = useMemo(() => searchWorkspaces(index, query, filter), [index, query, filter]);
  const searching = query.trim().length > 0;
  const filtering = searching || filter !== "all";
  const draggingEnabled = !filtering && !busy && !loading && !editingId && !workspaceDraft && !sectionEditor && !selection;
  useWorkspaceDrag(draggingEnabled, organize);
  const groups = useMemo(() => [
    ...orderedSections(catalog.sections, catalog.generalIndex),
    { id: INACTIVE_SECTION, name: "Sin actividad" },
  ], [catalog.sections, catalog.generalIndex]);
  // Mantené montado el editor si otra ventana disuelve su destino. Nunca reasignes el borrador en silencio.
  const missingTarget = workspaceDraft && !groups.some((section) => section.id === workspaceDraft.sectionId)
    ? { id: workspaceDraft.sectionId, name: "Sección eliminada" } : null;
  const sections = missingTarget ? [...groups, missingTarget] : groups;
  const memberSection = useMemo(() => new Map(workspaces.map((workspace) =>
    [workspace.id, workspaceSection(workspace, catalog, now)])), [workspaces, catalog, now]);
  const editingGroup = editingId && memberSection.get(editingId);
  const reveal = (id: string) => filtering || id === workspaceDraft?.sectionId || id === editingGroup;
  const expanded = sections.filter(({ id }) => reveal(id) || (expansion[id] ?? id !== INACTIVE_SECTION))
    .map(({ id }) => id);
  const expandedIds = new Set(expanded);

  function setExpanded(id: string, open: boolean, confirmed?: Promise<boolean>) {
    if (reveal(id)) return;
    startTransition(async () => {
      previewExpansion({ id, open });
      // El doble clic edita la sección y descarta la vista previa sin escribir el catálogo.
      if (confirmed && !await confirmed) return;
      try {
        await changeCatalog({ action: CATALOG_ACTION.SET_EXPANDED, sectionId: id, expanded: open });
      } catch {
        toast.error("No se pudo guardar el estado de la sección. Volvé a intentarlo.");
      }
    });
  }

  const editing = editingId && workspaces.find((workspace) => workspace.id === editingId);
  const grouped = useMemo(() => {
    const visible = editing && !matches.some(({ workspace }) => workspace.id === editing.id)
      ? [{ workspace: editing, name: [{ text: editing.name, match: false }], domains: [], rank: 0 }, ...matches]
      : matches;
    const bySection = new Map<string, WorkspaceMatch[]>();
    for (const match of visible) {
      const group = memberSection.get(match.workspace.id) ?? GENERAL_SECTION;
      const entries = bySection.get(group) ?? [];
      entries.push(match);
      bySection.set(group, entries);
    }
    return bySection;
  }, [matches, editing, memberSection]);

  const selected = selection ? workspaces.filter(({ id }) => selection.has(id)) : [];
  const visibleIds = matches.map(({ workspace }) => workspace.id);
  const visibleSelected = visibleIds.filter((id) => selection?.has(id)).length;
  const visibleChecked = visibleSelected === 0 ? false : visibleSelected === visibleIds.length || "indeterminate";
  const toggleSelected = useCallback((id: string) => setSelection((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);

  function toggleVisible() {
    const next = new Set(selection);
    for (const id of visibleIds) {
      if (visibleChecked === true) next.delete(id);
      else next.add(id);
    }
    setSelection(next);
  }

  function closeSelection() {
    setSelection(null);
    requestAnimationFrame(() => headingActions.current?.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")?.focus());
  }

  // Al eliminar todos los elegidos no queda nada por hacer en este modo.
  const selectionGone = Boolean(selection?.size) && !selected.length;
  useEffect(() => {
    if (selectionGone) setSelection(null);
  }, [selectionGone]);

  function searchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    } else if (event.key === "Escape" && filter !== "all") {
      event.preventDefault();
      setFilter("all");
    } else if (event.key === "Enter" && matches.length === 1 && !busy) {
      event.preventDefault();
      openWorkspace(matches[0].workspace);
    }
  }

  function closeSectionEditor(restoreFocus: boolean) {
    if (!restoreFocus) sectionFocus.current = null;
    setSectionEditor(null);
  }

  function startSectionEdit(section: Section, fromName = false) {
    if (editingId || workspaceDraft) return;
    sectionFocus.current = { id: section.id, fromName };
    setSectionEditor(section);
  }

  function renderSection(section: Section) {
    const members = grouped.get(section.id) ?? [];
    const open = expandedIds.has(section.id);
    const custom = section.id !== GENERAL_SECTION && section.id !== INACTIVE_SECTION;
    const editingSection = sectionEditor && sectionEditor !== "new" && sectionEditor.id === section.id;
    const showDraft = section.id === workspaceDraft?.sectionId;
    if (!members.length && !editingSection && !showDraft && (filtering || section.id === INACTIVE_SECTION)) return null;
    const canCreate = !busy && !editingId && !workspaceDraft && !sectionEditor && !selection;
    const inactive = section.id === INACTIVE_SECTION;
    const label = inactive ? `Sin actividad. Sin cambios en ${INACTIVITY_DAYS} días` : section.name;

    const sort = catalog.sorts[section.id] ?? CATALOG_SORT.MANUAL;
    const sortOptions = SORTS.map((candidate) => ({
      label: candidate.label,
      icon: candidate.value === sort ? <Check size={14} /> : <candidate.Icon size={14} />,
      onSelect: () => organize({ action: CATALOG_ACTION.SORT, sectionId: section.id, sort: candidate.value }),
      disabled: busy || candidate.value === sort,
    }));
    const actions: DropdownItem[] = [];
    if (custom) {
      if (canCapture) actions.push({
        label: "Crear con esta ventana", icon: <PanelsTopLeft size={14} />,
        onSelect: () => createInSection(section.id, true), disabled: !canCreate,
      });
      actions.push({
        label: "Renombrar sección", icon: <Pencil size={14} />,
        onSelect: () => startSectionEdit(section),
        disabled: busy || Boolean(editingId || workspaceDraft),
      });
      const position = groups.findIndex((item) => item.id === section.id);
      for (const [offset, label, edge] of [[-1, "Mover sección arriba", "before"], [1, "Mover sección abajo", "after"]] as const) {
        const neighbor = groups[position + offset];
        if (neighbor && neighbor.id !== INACTIVE_SECTION) actions.push({
          label, disabled: busy, icon: offset < 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />,
          onSelect: () => organize({ action: CATALOG_ACTION.MOVE_SECTION, id: section.id, targetId: neighbor.id, edge }),
        });
      }
      actions.push({
        label: "Disolver sección", icon: <FolderMinus size={14} />,
        destructive: true, separatorBefore: true, disabled: busy || showDraft || editingGroup === section.id,
        onSelect: () => organize({ action: CATALOG_ACTION.REMOVE_SECTION, sectionId: section.id }, "Los espacios volvieron a General."),
      });
    }

    const list = members.length || showDraft ? <ul className="workspace-list">
      {showDraft && <li className="workspace-draft">{workspaceDraft.renderEditor(
        missingTarget ? "Se disolvió la sección. Copiá el nombre y cancelá para elegir otro destino." : undefined,
      )}</li>}
      {open && members.length > 0 && <WorkspaceSectionRows sectionId={section.id} members={members}
        selection={selection} toggleSelected={toggleSelected}
        catalog={catalog} groups={groups} searching={searching} filtering={filtering} draggingEnabled={draggingEnabled}
        busy={busy} organize={organize} renderRow={renderRow} />}
    </ul> : <p className="workspace-search-note">Creá un espacio o arrastrá uno acá.</p>;

    return <DraggableSection key={section.id} id={section.id} name={section.name}
      enabled={draggingEnabled} custom={custom} acceptsWorkspaces={section.id !== INACTIVE_SECTION}
      manual={sort === CATALOG_SORT.MANUAL}>
      <AccordionSection id={section.id} title={section.name}
        editor={editingSection && <InlineNameEditor label="Nombre de la sección" initialName={section.name}
          onSave={(name) => changeCatalog({ action: CATALOG_ACTION.RENAME_SECTION, sectionId: section.id, name })}
          onClose={closeSectionEditor} />}
        trigger={<NameButton variant="ghost" size="sm" className="workspace-section-name"
          aria-label={label} aria-description={members.length === 1 ? "1 espacio" : `${members.length} espacios`}
          disabled={busy || Boolean(editingSection) || reveal(section.id)}
          onNamePress={(confirmed) => setExpanded(section.id, !open, confirmed)}
          onRename={custom && canCreate ? () => startSectionEdit(section, true) : undefined}>
          <ChevronRight size={15} aria-hidden="true" />
          <span data-section-name title={custom ? `${section.name} · Doble clic para renombrar` : undefined}>
            {section.name}
          </span>
          <span className="workspace-section-count" aria-hidden="true">{members.length}</span>
        </NameButton>}
        actions={section !== missingTarget && <div className="workspace-section-toolbar">
            {custom && <Tooltip content="Nuevo espacio">
              <Button size="icon-sm" variant="ghost" className="workspace-section-create"
                disabled={!canCreate} aria-label={`Nuevo espacio en ${section.name}`}
                onClick={() => createInSection(section.id, false)}>
                <Plus size={16} aria-hidden="true" />
              </Button>
            </Tooltip>}
            <DropdownMenu label="Ordenar" variant="ghost" iconOnly icon={<ArrowDownWideNarrow size={16} />}
              accessibleLabel={`Ordenar espacios de ${section.name}`} items={sortOptions} />
            {custom && <div className="workspace-section-actions">
              <DropdownMenu label="Acciones de sección" accessibleLabel={`Acciones de sección ${section.name}`}
                iconOnly icon={<Ellipsis size={16} />} items={actions} />
            </div>}
          </div>}>
        {inactive && <p className="workspace-search-note">Sin cambios en {INACTIVITY_DAYS} días</p>}
        {list}
      </AccordionSection>
    </DraggableSection>;
  }

  const activeFilter = FILTERS.find((option) => option.value === filter)?.label;
  const countMessage = matches.length === 1 ? "1 espacio encontrado" : `${matches.length} espacios encontrados`;

  return <section className="workspace-section" aria-labelledby="workspaces-heading"
    onKeyDown={(event) => {
      if (selection && event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing &&
        event.currentTarget.contains(event.target as Node)) {
        event.preventDefault();
        closeSelection();
      } else navigateResults(event, search.current, results.current);
    }}>
    <div className="workspace-group-heading">
      <h1 id="workspaces-heading">Tus espacios</h1>
      <div className="workspace-heading-actions" ref={headingActions}>
      <Tooltip content="Nueva sección" side="left">
        <Button ref={newSectionButton} size="icon" variant="ghost" disabled={busy || Boolean(editingId || workspaceDraft || selection)}
          type="button" aria-label="Nueva sección" onClick={() => {
            sectionFocus.current = "new";
            setQuery("");
            setFilter("all");
            setSectionEditor("new");
          }}>
          <FolderPlus size={17} aria-hidden="true" />
        </Button>
      </Tooltip>
      {workspaces.length > 0 && !selection && <DropdownMenu label="Más acciones" accessibleLabel="Más acciones para tus espacios"
        iconOnly icon={<Ellipsis size={16} />} disabled={busy || Boolean(editingId || workspaceDraft || sectionEditor)}
        items={[{ label: "Seleccionar espacios", icon: <ListChecks size={14} />, onSelect: () => setSelection(new Set()) }]}
        onCloseAutoFocus={(event) => {
          const first = document.querySelector<HTMLElement>(".workspace-selection button");
          if (first) { event.preventDefault(); first.focus(); }
        }} />}
      </div>
    </div>
    {sectionEditor === "new" && <InlineNameEditor creating label="Nombre de la sección" initialName=""
      onSave={(name) => changeCatalog({ action: CATALOG_ACTION.ADD_SECTION, name })} onClose={closeSectionEditor} />}
    {(workspaces.length > 0 || filtering) && <>
      <SearchField ref={search} label="Buscar espacios" placeholder="Nombre o dominio" value={query}
        clearLabel="Limpiar búsqueda" onValueChange={setQuery} onKeyDown={searchKey}
        aria-keyshortcuts="/" autoComplete="off" spellCheck={false}
        endAction={<DropdownMenu label="Filtrar por estado"
          accessibleLabel={`Filtrar por estado. ${activeFilter}`}
          iconOnly variant="ghost" triggerClassName={filter === "all" ? undefined : "workspace-filter-active"}
          icon={<ListFilter size={16} />} items={FILTERS.map((option) => ({
            label: option.label, checked: option.value === filter, onSelect: () => setFilter(option.value),
          }))} />} />
      <div className={filtering && (matches.length || filter !== "all") ? "search-summary" : "workspace-search-announcement"}>
        <span role="status" className="workspace-search-note">{filtering ? countMessage : ""}</span>
        {filter !== "all" && <Button size="sm" variant="ghost" aria-label={`Quitar filtro: ${activeFilter}`}
          onClick={() => { setFilter("all"); search.current?.focus(); }}>
          {activeFilter} <X size={14} aria-hidden="true" />
        </Button>}
      </div>
    </>}
    {selection && <SelectionToolbar count={selected.length} visibleChecked={visibleChecked} disabled={busy}
      destinations={groups.filter(({ id }) => id !== INACTIVE_SECTION)} onToggleVisible={toggleVisible} onClose={closeSelection}
      onRemove={(trigger) => removeSelected(selected, trigger)}
      onMove={(sectionId) => {
        const target = groups.find(({ id }) => id === sectionId)?.name;
        organize({ action: CATALOG_ACTION.ASSIGN_MANY, ids: selected.map(({ id }) => id), sectionId },
          `${countSpaces(selected.length)} en ${target}.`);
      }} />}
    {loading ? <Skeleton label="Cargando espacios" lines={2} />
      : workspaces.length === 0 && !listError && !catalog.sections.length && !filtering && !workspaceDraft
        ? <EmptyState title="Todavía no hay espacios" description="Creá un espacio para volver a tus pestañas desde este panel."
          icon={<FolderOpen aria-hidden="true" />} />
        : filtering && matches.length === 0 && !editing && !workspaceDraft ? <EmptyState title="No hay coincidencias"
          description="Probá con otro nombre, otro dominio o cambiá el filtro."
          icon={<SearchX aria-hidden="true" />}
          action={<>
          {searching && filter === "all" && query.trim().length <= NAME_LIMIT && <Button
            className="create-from-search" disabled={busy} onClick={() => createFromSearch(query.trim())}>
            Crear «{query.trim()}»
          </Button>}
          <Button variant="ghost" onClick={() => { setQuery(""); setFilter("all"); search.current?.focus(); }}>
            Ver todos los espacios
          </Button></>} />
          : <AccordionGroup expanded={expanded} onChange={setExpanded}>
            <div className="workspace-groups" ref={results}>{sections.map(renderSection)}</div>
          </AccordionGroup>}
  </section>;
}
