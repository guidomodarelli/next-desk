import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ArrowDownToLine, ArrowLeft, CircleQuestionMark, Ellipsis, Info, Link2, PanelsTopLeft, Pencil, Plus, Settings, Trash2 } from "lucide-react";
import "./reui/theme.css";
import "./panel.css";
import { Accordion } from "./reui/accordion/accordion";
import { Alert } from "./reui/alert/alert";
import { Button } from "./reui/button/button";
import { Dialog, DialogClose, DialogContent } from "./reui/dialog/dialog";
import type { DropdownItem } from "./reui/dropdown-menu/dropdown-menu";
import { DropdownMenu } from "./reui/dropdown-menu/dropdown-menu";
import { EmptyState } from "./reui/empty-state/empty-state";
import { FileDropzone } from "./reui/file-dropzone/file-dropzone";
import { Kbd } from "./reui/kbd/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "./reui/popover/popover";
import { SplitButton } from "./reui/split-button/split-button";
import { Tooltip } from "./reui/tooltip/tooltip";
import { Notifications, toast } from "./reui/sonner/sonner";
import { DriveAvatar, DriveSyncControls } from "./drive-sync-controls";
import { InlineNameEditor } from "./inline-name-editor";
import { NameButton, RENAME_SHORTCUT_LABEL } from "./name-button";
import { WorkspaceDetails } from "./workspace-details";
import { Highlight, WorkspaceBrowser, sectionButton } from "./workspace-browser";
import { countSpaces } from "./workspace-selection";
import { WorkspaceStatus, describeStatus } from "./workspace-status";
import { SearchField } from "./reui/search-field/search-field";
import { navigateResults } from "./result-navigation";
import { indexWorkspaces, searchWorkspaces } from "./workspace-search";
import type { WorkspaceMatch } from "./workspace-search";
import { useSelectedTabCount } from "./use-selected-tabs";
import { useWorkspaces } from "./use-workspaces";
import type { Workspace } from "./use-workspaces";
import { BACKUP_FILE_LIMIT, MESSAGE, MOVE_REQUEST_KEY } from "../extension/workspace-model.js";
import { GENERAL_SECTION } from "../extension/workspace-catalog.js";

type EditorState =
  | { type: "link"; workspace: Workspace }
  | { type: "remove"; workspace: Workspace; confirmation: RemovalConfirmation }
  | { type: "remove-many"; workspaces: Workspace[]; confirmations: Record<string, RemovalConfirmation> };

type RemovalConfirmation =
  | { kind: "saved" }
  | { kind: "window"; windowId: number; tabIds: number[] };

interface Recovery {
  merge?: { linked: boolean; token: string; moveCount: number; duplicateCount: number; current: boolean };
  windowId: number | null;
  tabIds?: number[];
}

type DialogState = EditorState
  | { type: "shortcuts" }
  | { type: "details"; workspace: Workspace }
  | { type: "move"; tabIds: number[] }
  | { type: "recover"; recovery: Recovery; workspace: Workspace };

interface WorkspaceActionResult {
  recovery?: Recovery;
  moved?: number;
  warning?: string;
}

interface WorkspaceDraft {
  name: string;
  capture: boolean;
  suggested: boolean;
  sectionId: string;
}

const DIALOG_TITLE = {
  link: "Vincular esta ventana",
  remove: "Eliminar espacio",
  "remove-many": "Eliminar espacios",
};

const DIALOG_SUCCESS = {
  link: "Ventana vinculada.",
  remove: "Espacio eliminado.",
};

const BACKUP_LIMIT_MB = BACKUP_FILE_LIMIT / (1024 * 1024);
const DOWNLOAD_URL_LIFETIME_MS = 1000;
const TOAST_DURATION_MS = 4000;

function saveBackup(backup: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "next-desk.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

function WorkspaceRow({ match, organization, editing, canRename, hasCurrent, selectedTabCount, busy, onSaveName, onStopEditing, onOpen, onMove, onEdit, onTabs }: {
  match: WorkspaceMatch;
  organization: DropdownItem[];
  editing: boolean;
  canRename: boolean;
  hasCurrent: boolean;
  selectedTabCount: number;
  busy: boolean;
  onSaveName: (name: string) => Promise<void>;
  onStopEditing: (restoreFocus: boolean) => void;
  onOpen: () => void;
  onMove: () => void;
  onTabs: (trigger: HTMLButtonElement) => void;
  onEdit: (type: "rename" | "link" | "remove" | "details") => void;
}) {
  const { workspace } = match;
  const tabCount = workspace.tabCount === 1 ? "1 pestaña" : `${workspace.tabCount} pestañas`;
  const items = [
    ...(!workspace.current ? [{ label: selectedTabCount > 1 ? `Mover ${selectedTabCount} pestañas aquí` : "Mover pestaña actual aquí", icon: <PanelsTopLeft size={14} />, onSelect: onMove, disabled: busy }] : []),
    ...(!workspace.open && !hasCurrent ? [{ label: "Vincular esta ventana", icon: <Link2 size={14} />, onSelect: () => onEdit("link"), disabled: busy }] : []),
    { label: "Renombrar", icon: <Pencil size={14} />, onSelect: () => onEdit("rename"), disabled: busy || !canRename },
    ...organization,
    { label: "Más detalles", icon: <Info size={14} />, onSelect: () => onEdit("details"), disabled: busy },
    { label: "Eliminar espacio", icon: <Trash2 size={14} />, onSelect: () => onEdit("remove"), destructive: true, separatorBefore: true, disabled: busy },
  ];

  return <div className="workspace-row">
    {editing ? <InlineNameEditor label="Nombre del espacio" initialName={workspace.name} onSave={onSaveName} onClose={onStopEditing} /> :
      <NameButton data-result className="workspace-open" variant="ghost" fluidLabel disabled={busy}
        onClick={onOpen} onRename={canRename ? () => onEdit("rename") : undefined}
        aria-label={`Abrir ${workspace.name}, ${describeStatus(workspace)}, ${tabCount}`} aria-current={workspace.current ? "true" : undefined}>
        <span className="workspace-copy">
          <strong className="workspace-name" data-workspace-name title={`${workspace.name} · Doble clic para renombrar`}>
            <Highlight parts={match.name} />
          </strong>
          {match.domains.length > 0 && <span className="workspace-domains">
            {match.domains.map((parts) => <span key={parts.map((part) => part.text).join("")}><Highlight parts={parts} /></span>)}
          </span>}
        </span>
        <WorkspaceStatus workspace={workspace} />
      </NameButton>}
    {!editing && <Tooltip content="Ver pestañas" side="left">
      <Button className="workspace-meta" variant="ghost" size="sm" disabled={busy}
        aria-label={`Ver pestañas de ${workspace.name}, ${tabCount}`} aria-haspopup="dialog"
        onClick={(event) => onTabs(event.currentTarget)}>
        <PanelsTopLeft size={13} aria-hidden="true" /> {workspace.tabCount}
      </Button>
    </Tooltip>}
    <DropdownMenu label="Acciones" accessibleLabel={`Acciones para ${workspace.name}`} iconOnly variant="ghost" tooltipSide="left"
      icon={<Ellipsis size={16} />} items={items} onCloseAutoFocus={(event) => {
        if (document.querySelector('[role="dialog"][data-state="open"]')) event.preventDefault();
      }} />
  </div>;
}

function removalDescription(name: string, confirmation: RemovalConfirmation) {
  if (confirmation.kind === "saved") return `Vas a eliminar la copia guardada de «${name}».`;
  const count = confirmation.tabIds.length;
  const tabs = count === 1 ? "1 pestaña abierta" : `${count} pestañas abiertas`;
  return `Tenés ${tabs} en «${name}». Si eliminás el espacio, se cerrarán junto con la ventana. ¿Querés continuar?`;
}

function bulkRemovalDescription(confirmations: Record<string, RemovalConfirmation>) {
  const windows = Object.values(confirmations).filter((confirmation) => confirmation.kind === "window");
  const tabs = windows.reduce((total, { tabIds }) => total + tabIds.length, 0);
  const summary = `Vas a eliminar ${countSpaces(Object.keys(confirmations).length)}.`;
  if (!windows.length) return summary;
  const closing = windows.length === 1 ? "Hay 1 abierto: se cerrará su ventana" : `Hay ${windows.length} abiertos: se cerrarán sus ventanas`;
  return `${summary} ${closing} con ${tabs === 1 ? "1 pestaña" : `${tabs} pestañas`}.`;
}

function WorkspaceDialog({ selection, open, busy, message, onDismiss, onSubmit, restoreFocus }: {
  selection: EditorState;
  open: boolean;
  busy: boolean;
  message: string;
  onDismiss: () => void;
  onSubmit: () => Promise<void>;
  restoreFocus: (event: Event) => void;
}) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  const removing = selection.type !== "link";
  const closesWindow = selection.type === "remove" && selection.confirmation.kind === "window";
  const description = selection.type === "remove-many" ? bulkRemovalDescription(selection.confirmations) : selection.type === "link"
    ? `Las pestañas de esta ventana reemplazarán la copia guardada de «${selection.workspace.name}».`
    : removalDescription(selection.workspace.name, selection.confirmation);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) void onSubmit();
  }

  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onDismiss(); }}>
    <DialogContent title={DIALOG_TITLE[selection.type]} description={description} closeLabel="Cerrar diálogo"
      className="workspace-dialog" onCloseAutoFocus={restoreFocus}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        cancelButton.current?.focus();
      }}>
      <form className="dialog-form" onSubmit={submit} aria-busy={busy}>
        {message && <Alert tone="danger" title={message} />}
        {selection.type === "remove-many" && <ul className="removal-list" aria-label="Espacios que se van a eliminar" tabIndex={0}>
          {selection.workspaces.map((workspace) => <li key={workspace.id}>{workspace.name}</li>)}
        </ul>}
        <div className="dialog-actions">
          <DialogClose asChild><Button ref={cancelButton} type="button" variant="secondary" disabled={busy}>Cancelar</Button></DialogClose>
          <Button type="submit" variant={removing ? "danger" : "primary"} loading={busy}>
            {closesWindow ? "Eliminar y cerrar ventana" : DIALOG_TITLE[selection.type]}
          </Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function MovePicker({ open, busy, tabCount, destinations, error, onDismiss, onSelect, restoreFocus }: {
  open: boolean;
  busy: boolean;
  tabCount: number;
  destinations: Workspace[];
  error: string;
  onDismiss: () => void;
  onSelect: (workspace: Workspace) => void;
  restoreFocus: (event: Event) => void;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const matches = searchWorkspaces(indexWorkspaces(destinations), query, "all")
    .sort((first, second) => first.rank - second.rank);

  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onDismiss(); }}>
    <DialogContent title={tabCount === 1 ? "Mover pestaña a Next Desk" : `Mover ${tabCount} pestañas a Next Desk`} description="Elegí un espacio de destino."
      closeLabel="Cerrar diálogo" className="workspace-dialog" onCloseAutoFocus={restoreFocus}
      onKeyDown={(event) => navigateResults(event, search.current, list.current)}
      onEscapeKeyDown={(event) => {
        if (query) {
          event.preventDefault();
          setQuery("");
          search.current?.focus();
        }
      }}>
      {error && <Alert tone="danger" title={error} />}
      {destinations.length ? <>
        <SearchField ref={search} label="Buscar destino" placeholder="Nombre o dominio" value={query}
          clearLabel="Limpiar búsqueda" onValueChange={setQuery} autoComplete="off" spellCheck={false}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1 && !busy) {
              event.preventDefault();
              onSelect(matches[0].workspace);
            }
          }} />
        <ul ref={list} className="workspace-list move-list">
          {matches.map(({ workspace, name, domains }) => <li key={workspace.id}>
            <Button data-result variant="ghost" className="move-destination" fluidLabel disabled={busy} onClick={() => onSelect(workspace)}>
              <span className="workspace-copy">
                <span><Highlight parts={name} /></span>
                {domains.map((parts, index) => <span className="workspace-domains" key={index}><Highlight parts={parts} /></span>)}
              </span>
            </Button>
          </li>)}
        </ul>
        {!matches.length && <p role="status" className="workspace-search-note">No hay destinos que coincidan.</p>}
      </> : <EmptyState title="No hay destinos disponibles" description={`Creá otro espacio para mover ${tabCount === 1 ? "la pestaña" : "las pestañas"}.`} />}
      <div className="dialog-actions">
        <DialogClose asChild><Button variant="secondary" disabled={busy}>Cancelar</Button></DialogClose>
      </div>
    </DialogContent>
  </Dialog>;
}

function mergeDescription(name: string, merge: NonNullable<Recovery["merge"]>) {
  const { moveCount, duplicateCount, current } = merge;
  const destination = current ? "esta ventana" : "la ventana principal";
  const transfer = moveCount === 1 ? "Se moverá 1 pestaña" : `Se moverán ${moveCount} pestañas`;
  const action = moveCount ? `${transfer} a ${destination}` : `Se conservará ${destination}`;
  const summary = `«${name}» está en dos ventanas. ${action} y se cerrará la otra.`;
  if (!duplicateCount) return summary;
  const copies = duplicateCount === 1 ? "Se cerrará 1 copia" : `Se cerrarán ${duplicateCount} copias`;
  return `${summary} ${copies} con la misma URL. Guardá los borradores antes de continuar.`;
}

function RecoveryDialog({ open, busy, name, recovery, error, onDismiss, onAlternative, onRecover, restoreFocus }: {
  open: boolean;
  busy: boolean;
  name: string;
  recovery: Recovery;
  error: string;
  onDismiss: () => void;
  onAlternative: () => void;
  onRecover: () => void;
  restoreFocus: (event: Event) => void;
}) {
  const { merge } = recovery;
  const candidates = recovery.windowId !== null;
  const title = merge ? "¿Fusionar las ventanas?" : candidates ? "Encontramos una ventana" : "Encontramos varias ventanas";
  const description = merge
    ? mergeDescription(name, merge)
    : candidates
      ? `Hay una ventana abierta que coincide con «${name}». Podés vincularla y seguir ahí.`
      : `Hay varias ventanas que coinciden con «${name}». Para vincular una, abrí el panel desde esa ventana.`;
  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onDismiss(); }}>
    <DialogContent title={title} description={description}
      closeLabel="Cerrar diálogo" className="workspace-dialog" onCloseAutoFocus={restoreFocus}>
      {error && <Alert tone="danger" title={error} />}
      <div className="dialog-actions">
        <DialogClose asChild><Button variant="ghost" disabled={busy}>Cancelar</Button></DialogClose>
        {merge?.linked && <Button variant="ghost" disabled={busy} onClick={onAlternative}>Ir a la ventana vinculada</Button>}
        {merge ? <Button loading={busy} onClick={onRecover}>Fusionar ventanas</Button>
          : <Button variant={candidates ? "ghost" : "primary"} disabled={busy} onClick={onAlternative}>Abrir copia</Button>}
        {candidates && <Button loading={busy} onClick={onRecover}>Vincular ventana</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

function Panel() {
  const { workspaces, catalog, loading, requiresReload, listError, refresh, request } = useWorkspaces();
  const selectedTabCount = useSelectedTabCount();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchReset, setSearchReset] = useState(0);
  const [workspaceDraft, setWorkspaceDraft] = useState<WorkspaceDraft | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const settingsTitle = useRef<HTMLHeadingElement>(null);

  function showSettings(open: boolean) {
    setSettingsOpen(open);
    requestAnimationFrame(() => (open ? settingsTitle.current : accountTrigger.current)?.focus());
  }
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [dialog, setDialog] = useState<{ selection: DialogState; version: number; open: boolean }>();
  const [dialogError, setDialogError] = useState("");
  const [pendingMove, setPendingMove] = useState<{ tabIds: number[]; workspaceId: string }>();
  const returnFocus = useRef<HTMLElement | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const workspaceFocus = useRef<{ workspaceId: string } | Pick<WorkspaceDraft, "sectionId" | "capture"> | null>(null);
  const hasCurrent = workspaces.some((workspace) => workspace.current);
  const editingWorkspace = Boolean(editingId || workspaceDraft);

  useLayoutEffect(() => {
    if (editingId || workspaceDraft || !workspaceFocus.current) return;
    const target = workspaceFocus.current;
    if (!("workspaceId" in target) && busy) return;
    workspaceFocus.current = null;
    if ("sectionId" in target) {
      const { sectionId, capture } = target;
      const origin = sectionId !== GENERAL_SECTION ? sectionButton(sectionId, capture ? "actions" : "create") :
        capture && document.querySelector<HTMLButtonElement>(".workspace-create-actions [aria-haspopup=menu]");
      (origin || newButton.current)?.focus();
      return;
    }
    const row = document.getElementById(target.workspaceId)?.querySelector<HTMLButtonElement>(".workspace-open");
    const search = document.querySelector<HTMLInputElement>('input[aria-keyshortcuts="/"]');
    (row ?? search ?? newButton.current)?.focus();
  }, [editingId, workspaceDraft, busy]);

  const closeDialog = () => setDialog((current) => current && { ...current, open: false });
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    // A dialog can finish its exit after the next dialog or inline editor has already taken focus.
    if (document.querySelector('[role="dialog"][data-state="open"]') ||
      document.activeElement?.closest(".inline-name-editor")) return;
    const target = returnFocus.current;
    (target?.isConnected ? target : newButton.current)?.focus();
  };

  const openDialog = useCallback((selection: DialogState, origin?: HTMLElement | null) => {
    if (origin !== undefined) returnFocus.current = origin;
    setDialogError("");
    setDialog((current) => ({ selection, version: (current?.version ?? 0) + 1, open: true }));
  }, []);

  useEffect(() => {
    let active = true;
    async function takeMoveRequest() {
      try {
        const pending = await request<{ tabIds: number[]; workspaceId?: string } | null>(MESSAGE.TAKE_MOVE_REQUEST);
        if (!active || !pending) return;
        const { tabIds, workspaceId } = pending;
        if (workspaceId) setPendingMove({ tabIds, workspaceId });
        else openDialog({ type: "move", tabIds }, null);
      } catch {
        if (active) toast.error("No se pudo abrir el selector para mover las pestañas.");
      }
    }

    const onChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      if (area === "session" && Object.entries(changes).some(([key, change]) =>
        key.startsWith(`${MOVE_REQUEST_KEY}:`) && change.newValue)) {
        void takeMoveRequest();
      }
    };
    chrome.storage.onChanged.addListener(onChange);
    void takeMoveRequest();
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, [openDialog, request]);

  /** Waits for the worker result before reporting success or dismissing a dialog. */
  const perform = useCallback(async <Result,>(
    operation: () => Promise<Result>,
    success: (result: Result) => string | undefined,
    options: { inDialog?: boolean; file?: boolean; afterSuccess?: (result: Result) => void } = {},
  ) => {
    if (running.current) {
      if (options.file) throw new Error("Esperá a que termine la acción en curso.");
      return;
    }

    running.current = true;
    setBusy(true);
    setDialogError("");
    try {
      const result = await operation();
      const warning = (result as { warning?: string } | undefined)?.warning;
      const title = warning ?? success(result);
      if (warning) toast.warning(warning);
      else if (title) toast.success(title);
      options.afterSuccess?.(result);
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo completar la acción.";
      if (options.inDialog) setDialogError(message);
      else if (options.file) throw error;
      else toast.error(message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [refresh]);

  async function importBackup(file: File, signal: AbortSignal) {
    await perform(async () => {
      const content = await file.text();
      signal.throwIfAborted();
      return request<{ count: number }>(MESSAGE.IMPORT, { content });
    }, ({ count }) => count === 1 ? "Se importó 1 espacio." : `Se importaron ${count} espacios.`, { file: true });
  }

  async function submitDialog() {
    const selection = dialog?.selection;
    if (selection?.type === "remove-many") {
      await removeWorkspaces(selection.workspaces, selection.confirmations);
      return;
    }
    if (selection?.type !== "remove" && selection?.type !== "link") return;
    if (selection.type === "remove") {
      await removeWorkspace(selection.workspace, selection.confirmation);
      return;
    }
    await perform(() => request(MESSAGE.LINK, { id: selection.workspace.id }), () => DIALOG_SUCCESS.link,
      { inDialog: true, afterSuccess: closeDialog });
  }

  function startWorkspaceDraft(capture: boolean, sectionId: string = GENERAL_SECTION) {
    return perform(() => request<{ name: string }>(MESSAGE.NEXT_WORKSPACE_NAME), () => undefined, {
      afterSuccess: ({ name }) => {
        setSearchReset((value) => value + 1);
        setEditingId(null);
        setWorkspaceDraft({ name, capture, suggested: true, sectionId });
      },
    });
  }

  async function saveWorkspaceDraft(name: string) {
    if (!workspaceDraft) return;
    const usesSuggestion = workspaceDraft.suggested && name === workspaceDraft.name;
    const { id } = await request<{ id: string }>(MESSAGE.CREATE, {
      capture: workspaceDraft.capture,
      sectionId: workspaceDraft.sectionId,
      name: usesSuggestion ? undefined : name,
      suggestedName: usesSuggestion ? workspaceDraft.name : undefined,
    });
    workspaceFocus.current = { workspaceId: id };
    setSearchReset((value) => value + 1);
    await refresh();
  }

  function closeWorkspaceDraft(restoreFocus: boolean) {
    if (restoreFocus && workspaceDraft) {
      const { sectionId, capture } = workspaceDraft;
      workspaceFocus.current ??= { sectionId, capture };
    }
    setWorkspaceDraft(null);
  }

  async function saveWorkspaceName(id: string, name: string) {
    await request(MESSAGE.RENAME, { id, name });
    await refresh();
  }

  function stopEditing(id: string, restoreFocus: boolean) {
    if (restoreFocus) workspaceFocus.current = { workspaceId: id };
    setEditingId(null);
  }

  async function changeCatalog(command: Record<string, unknown>) {
    await request(MESSAGE.UPDATE_CATALOG, { command });
  }

  function removeWorkspace(workspace: Workspace, confirmation?: RemovalConfirmation) {
    return perform(
      () => request<{ confirmation?: RemovalConfirmation }>(MESSAGE.REMOVE, { id: workspace.id, confirmation }),
      (result) => result.confirmation ? undefined : "Espacio eliminado.",
      {
        inDialog: Boolean(confirmation),
        afterSuccess: (result) => {
          if (result.confirmation) openDialog({ type: "remove", workspace, confirmation: result.confirmation });
          else if (confirmation) closeDialog();
        },
      },
    );
  }

  function removeWorkspaces(selected: Workspace[], confirmations?: Record<string, RemovalConfirmation>) {
    return perform(async () => {
      const result = await request<{ confirmations?: Record<string, RemovalConfirmation>; removed: number; kept: string[] }>(
        MESSAGE.REMOVE_MANY, { ids: selected.map(({ id }) => id), confirmations });
      const kept = result.kept?.length;
      return { ...result, warning: kept ? `Se eliminaron ${result.removed} de ${result.removed + kept}. ` +
        `${kept === 1 ? "El otro cambió o no se pudo cerrar" : "Los demás cambiaron o no se pudieron cerrar"}. Revisá la selección.` : undefined };
    }, (result) => result.confirmations ? undefined : result.removed === 1 ? "Se eliminó 1 espacio." : `Se eliminaron ${result.removed} espacios.`, {
      inDialog: Boolean(confirmations),
      afterSuccess: (result) => {
        if (!result.confirmations) closeDialog();
        else openDialog({ type: "remove-many", confirmations: result.confirmations,
          workspaces: selected.filter(({ id }) => result.confirmations && Object.hasOwn(result.confirmations, id)) });
      },
    });
  }

  function workspaceAction(type: "open" | "move" | "recover", workspace: Workspace, payload: Record<string, unknown> = {}, inDialog = false) {
    const handleResult = (result: WorkspaceActionResult) => {
      if (result.recovery) {
        openDialog({ type: "recover", workspace, recovery: result.recovery });
      } else if (inDialog) {
        closeDialog();
      }
    };
    const successText = payload.mergeToken ? "Ventanas fusionadas." : type === "recover" ? "Ventana vinculada." : "Espacio abierto.";
    return perform(() => request<WorkspaceActionResult>(type, { id: workspace.id, ...payload }),
      (result) => result.recovery ? undefined : !result.moved ? successText
        : result.moved === 1 ? "Pestaña movida." : `Se movieron ${result.moved} pestañas.`,
      { inDialog, afterSuccess: handleResult });
  }

  // El menú de Chrome no puede mostrar una decisión ni un error. El panel repite el traslado y los muestra.
  useEffect(() => {
    if (!pendingMove || loading || busy) return;
    setPendingMove(undefined);
    const workspace = workspaces.find(({ id }) => id === pendingMove.workspaceId);
    if (workspace) void workspaceAction("move", workspace, { tabIds: pendingMove.tabIds });
    else toast.error("Ese espacio ya no está disponible. Las pestañas siguen en esta ventana.");
  }, [pendingMove, loading, busy]);

  if (requiresReload) {
    return <main className="panel">
      <EmptyState titleAs="h1" title="Terminá de actualizar Next Desk"
        description="Recargá la extensión y volvé a abrir el panel. Tus espacios se conservan."
        action={<Button onClick={() => chrome.runtime.reload()}>Recargar extensión</Button>} />
    </main>;
  }

  return <main className="panel">
    <div className="panel-content" hidden={settingsOpen}>
      <header className="workspace-create-actions">
        {!hasCurrent && !loading ? <SplitButton actionRef={newButton} label="Nuevo espacio"
          menuLabel="Opciones de Nuevo espacio" disabled={busy || editingWorkspace} icon={<Plus size={16} />}
          onClick={() => void startWorkspaceDraft(false)}
          actions={[{ label: "Crear con esta ventana", icon: <PanelsTopLeft size={15} />,
            onSelect: () => void startWorkspaceDraft(true) }]} /> : <Button ref={newButton} className="new-workspace" disabled={loading || busy || editingWorkspace}
          onClick={() => void startWorkspaceDraft(false)}>
          <Plus size={16} aria-hidden="true" /> Nuevo espacio
        </Button>}
        <div className="panel-tools">
          <Tooltip content="Atajos de teclado" side="bottom" passThrough disabled={dialog?.open}>
            <Button size="icon" variant="ghost" aria-label="Atajos de teclado" aria-haspopup="dialog"
              onClick={(event) => openDialog({ type: "shortcuts" }, event.currentTarget)}>
              <CircleQuestionMark size={18} aria-hidden="true" />
            </Button>
          </Tooltip>
          <Popover open={accountOpen} onOpenChange={setAccountOpen}>
            <Tooltip content="Menú de usuario" side="bottom" passThrough disabled={accountOpen}>
              <PopoverTrigger asChild>
                <Button ref={accountTrigger} size="icon" variant="ghost" aria-label="Menú de usuario">
                  <DriveAvatar request={request} />
                </Button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent aria-label="Menú de usuario" className="account-menu"
              onCloseAutoFocus={(event) => { if (settingsOpen) event.preventDefault(); }}>
              <div className="account-sync">
                <h2>Google Drive</h2>
                <DriveSyncControls request={request} />
              </div>
              <Button variant="ghost" disabled={busy} onClick={() => {
                setAccountOpen(false);
                showSettings(true);
              }}>
                <Settings size={16} aria-hidden="true" /> Ajustes
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      </header>

    {listError && <Alert tone="danger" title={listError}>
      <Button size="sm" variant="secondary" onClick={() => void refresh()}>Actualizar lista</Button>
    </Alert>}

    <WorkspaceBrowser workspaces={workspaces} catalog={catalog} loading={loading} listError={listError} busy={busy}
      workspaceDraft={workspaceDraft && {
        sectionId: workspaceDraft.sectionId,
        renderEditor: (saveBlockedReason) => <InlineNameEditor label="Nombre del espacio" initialName={workspaceDraft.name}
          creating saveBlockedReason={saveBlockedReason} onSave={saveWorkspaceDraft} onClose={closeWorkspaceDraft} />,
      }}
      createFromSearch={(name) => setWorkspaceDraft({ name, capture: false, suggested: false, sectionId: GENERAL_SECTION })}
      createInSection={(sectionId, capture) => void startWorkspaceDraft(capture, sectionId)}
      canCapture={!hasCurrent}
      editingId={editingId} searchReset={searchReset} openWorkspace={(workspace) => void workspaceAction("open", workspace)}
      removeSelected={(selected, trigger) => {
        returnFocus.current = trigger;
        void removeWorkspaces(selected);
      }}
      changeCatalog={changeCatalog} organize={(command, message) => void perform(() => changeCatalog(command), () => message)}
      renderRow={(match, organization) => {
        const { workspace } = match;
        return <WorkspaceRow match={match} organization={organization}
          editing={editingId === workspace.id} canRename={!editingWorkspace} hasCurrent={hasCurrent} selectedTabCount={selectedTabCount} busy={busy}
          onSaveName={(name) => saveWorkspaceName(workspace.id, name)} onStopEditing={(restoreFocus) => stopEditing(workspace.id, restoreFocus)}
          onTabs={(trigger) => openDialog({ type: "details", workspace }, trigger)}
          onOpen={() => {
            returnFocus.current = document.getElementById(workspace.id)?.querySelector<HTMLButtonElement>(".workspace-open") ?? null;
            void workspaceAction("open", workspace);
          }}
          onMove={() => {
            returnFocus.current = document.getElementById(workspace.id)?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') ?? null;
            void workspaceAction("move", workspace);
          }}
          onEdit={(type) => {
            const trigger = document.getElementById(workspace.id)?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') ?? null;
            if (type === "rename") {
              setEditingId(workspace.id);
            } else if (type === "remove") {
              returnFocus.current = trigger;
              void removeWorkspace(workspace);
            } else {
              openDialog({ type, workspace }, trigger);
            }
          }} />;
      }} />

    </div>
    {settingsOpen && <section className="panel-content" aria-labelledby="settings-title"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) showSettings(false);
      }}>
      <header className="settings-heading">
        <Button className="settings-back" variant="ghost" size="sm" aria-label="Volver a los espacios" onClick={() => showSettings(false)}>
          <ArrowLeft size={14} aria-hidden="true" /> Volver
        </Button>
        <h1 id="settings-title" ref={settingsTitle} tabIndex={-1}>Ajustes</h1>
      </header>
    <Accordion defaultOpen={-1} endBorder={false} items={[{ id: "backup", title: "Copia de seguridad", content: <div className="backup-actions">
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void perform(async () => {
        saveBackup(await request(MESSAGE.EXPORT));
      }, () => "Copia preparada para descargar.")}>
        <ArrowDownToLine size={14} aria-hidden="true" /> Exportar
      </Button>
      <FileDropzone accept=".json,application/json" maxSize={BACKUP_FILE_LIMIT}
        disabled={busy} label="Importar copia" dropLabel="Soltá la copia"
        description="Los espacios de la copia se agregan a tu lista."
        note={`JSON de hasta ${BACKUP_LIMIT_MB} MB`} onUpload={importBackup} />
    </div> }]} />
    </section>}

    {dialog?.selection.type === "shortcuts" &&
      <Dialog key={dialog.version} open={dialog.open} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent title="Atajos de teclado"
          closeLabel="Cerrar diálogo" className="workspace-dialog" onCloseAutoFocus={restoreFocus}>
          <dl className="workspace-activity shortcut-list">
            <dt>Buscar</dt><dd><Kbd>/</Kbd></dd>
            <dt>Recorrer espacios</dt><dd><Kbd>↑</Kbd><Kbd>↓</Kbd></dd>
            <dt>Plegar o desplegar sección</dt><dd><Kbd>Espacio</Kbd></dd>
            <dt>Abrir o guardar</dt><dd><Kbd>Enter</Kbd></dd>
            <dt>Renombrar</dt><dd>{RENAME_SHORTCUT_LABEL.split(" ").map((key) => <Kbd key={key}>{key}</Kbd>)}</dd>
            <dt>Cancelar o volver</dt><dd><Kbd>Esc</Kbd></dd>
          </dl>
        </DialogContent>
      </Dialog>}
    {dialog?.selection.type === "move" &&
      <MovePicker key={dialog.version} open={dialog.open} busy={busy} onDismiss={closeDialog} restoreFocus={restoreFocus}
        tabCount={dialog.selection.tabIds.length} error={dialogError} destinations={workspaces.filter((workspace) => !workspace.current)}
        onSelect={(workspace) => {
          if (dialog.selection.type === "move") {
            void workspaceAction("move", workspace, { tabIds: dialog.selection.tabIds }, true);
          }
        }} />}
    {dialog?.selection.type === "recover" &&
      <RecoveryDialog key={dialog.version} open={dialog.open} busy={busy} name={dialog.selection.workspace.name}
        recovery={dialog.selection.recovery} error={dialogError} onDismiss={closeDialog} restoreFocus={restoreFocus}
        onAlternative={() => {
          if (dialog.selection.type !== "recover") return;
          const { workspace, recovery } = dialog.selection;
          if (recovery.merge?.linked) {
            void workspaceAction("open", workspace, { focusLinked: true }, true);
            return;
          }
          const type = recovery.tabIds === undefined ? "open" : "move";
          void workspaceAction(type, workspace, { openCopy: true, tabIds: recovery.tabIds }, true);
        }}
        onRecover={() => {
          if (dialog.selection.type !== "recover") return;
          const { workspace, recovery } = dialog.selection;
          if (recovery.merge) {
            void workspaceAction("open", workspace, { mergeToken: recovery.merge.token }, true);
            return;
          }
          void workspaceAction("recover", workspace, { recoveryWindowId: recovery.windowId, tabIds: recovery.tabIds }, true);
        }} />}
    {dialog?.selection.type === "details" &&
      <WorkspaceDetails key={dialog.version} workspace={dialog.selection.workspace} request={request}
        timestamps={catalog.activity[dialog.selection.workspace.id]} open={dialog.open}
        onDismiss={closeDialog} restoreFocus={restoreFocus} />}
    {dialog && (dialog.selection.type === "link" || dialog.selection.type === "remove" || dialog.selection.type === "remove-many") &&
      <WorkspaceDialog key={dialog.version} selection={dialog.selection} open={dialog.open} busy={busy}
        message={dialogError} onDismiss={closeDialog} restoreFocus={restoreFocus}
        onSubmit={submitDialog} />}
  </main>;
}

const scheme = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  document.documentElement.dataset.theme = scheme.matches ? "dark" : "light";
}
applyTheme();
scheme.addEventListener("change", applyTheme);
createRoot(document.getElementById("root")!).render(
  <>
    <Panel />
    <Notifications duration={TOAST_DURATION_MS} />
  </>,
);
