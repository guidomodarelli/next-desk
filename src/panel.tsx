import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ArrowDownToLine, ArrowUpRight, Ellipsis, FolderOpen, Plus } from "lucide-react";
import "./arc/foundation.css";
import "./panel.css";
import { Accordion } from "./arc/accordion/accordion";
import { Alert } from "./arc/alert/alert";
import { Badge } from "./arc/badge/badge";
import { Button } from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Dialog, DialogClose, DialogContent } from "./arc/dialog/dialog";
import { DropdownMenu } from "./arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "./arc/empty-state/empty-state";
import { FileDropzone } from "./arc/file-dropzone/file-dropzone";
import type { FileDropzoneUpload } from "./arc/file-dropzone/file-dropzone";
import { Input } from "./arc/input/input";
import { Skeleton } from "./arc/skeleton/skeleton";
import { ToastStack, ToastStackProvider, useToastStack } from "./arc/toast-stack/toast-stack";
import { DriveSyncControls } from "./drive-sync-controls";
import { useWorkspaces } from "./use-workspaces";
import type { Workspace } from "./use-workspaces";
import { BACKUP_FILE_LIMIT, MESSAGE, MOVE_REQUEST_KEY, NAME_LIMIT } from "../extension/workspace-model.js";

type EditorState =
  | { type: "create" }
  | { type: "rename" | "link" | "remove"; workspace: Workspace };

interface Recovery {
  windowId: number | null;
  tabId?: number;
}

type DialogState = EditorState
  | { type: "move"; tabId: number }
  | { type: "recover"; recovery: Recovery; workspace: Workspace };

interface WorkspaceActionResult {
  recovery?: Recovery;
  warning?: string;
}

const DIALOG_TITLE = {
  create: "Nuevo espacio",
  rename: "Renombrar espacio",
  link: "Vincular esta ventana",
  remove: "Eliminar espacio",
};

const SUBMIT_LABEL = { ...DIALOG_TITLE, create: "Crear espacio", rename: "Guardar nombre" };

const DIALOG_SUCCESS = {
  create: "Espacio creado.",
  rename: "Nombre guardado.",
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

function WorkspaceRow({ workspace, hasCurrent, busy, onOpen, onMove, onEdit }: {
  workspace: Workspace;
  hasCurrent: boolean;
  busy: boolean;
  onOpen: () => void;
  onMove: () => void;
  onEdit: (type: "rename" | "link" | "remove") => void;
}) {
  const state = workspace.current ? "Esta ventana" : workspace.open ? "Abierto" : "Guardado";
  const tabCount = workspace.tabCount === 1 ? "1 pestaña" : `${workspace.tabCount} pestañas`;
  const items = [
    ...(!workspace.current ? [{ label: "Mover pestaña actual aquí", onSelect: onMove, disabled: busy }] : []),
    ...(!workspace.open && !hasCurrent ? [{ label: "Vincular esta ventana", onSelect: () => onEdit("link"), disabled: busy }] : []),
    { label: "Renombrar", onSelect: () => onEdit("rename"), disabled: busy },
    { label: "Eliminar espacio", onSelect: () => onEdit("remove"), destructive: true, separatorBefore: true, disabled: busy },
  ];

  return <div className="workspace-row">
    <Button className="workspace-open" variant="ghost" fluidLabel disabled={busy} onClick={onOpen}
      aria-label={`Abrir ${workspace.name}, ${state}, ${tabCount}`} aria-current={workspace.current ? "true" : undefined}>
      <span className="workspace-copy">
        <strong className="workspace-name">{workspace.name}</strong>
        <span className="workspace-meta">
          <Badge size="sm" tone={workspace.current ? "success" : workspace.open ? "info" : "neutral"}>{state}</Badge>
          <span>{tabCount}</span>
        </span>
      </span>
      <ArrowUpRight className="workspace-arrow" size={12} strokeWidth={1.5} aria-hidden="true" />
    </Button>
    <DropdownMenu label="Acciones" accessibleLabel={`Acciones para ${workspace.name}`} iconOnly
      icon={<Ellipsis size={16} />} items={items} />
  </div>;
}

function WorkspaceDialog({ selection, open, busy, canCapture, message, onDismiss, onSubmit, restoreFocus }: {
  selection: EditorState;
  open: boolean;
  busy: boolean;
  canCapture: boolean;
  message: string;
  onDismiss: () => void;
  onSubmit: (name: string, capture: boolean) => Promise<void>;
  restoreFocus: (event: Event) => void;
}) {
  const [name, setName] = useState(selection.type === "rename" ? selection.workspace.name : "");
  const [capture, setCapture] = useState(false);
  const [nameError, setNameError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const editing = selection.type === "create" || selection.type === "rename";
  const description = selection.type === "link"
    ? `Las pestañas de esta ventana reemplazarán la copia guardada de «${selection.workspace.name}».`
    : selection.type === "remove"
      ? `Se eliminará «${selection.workspace.name}» de la lista. Sus pestañas abiertas seguirán en Chrome.`
      : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const cleanedName = name.trim();
    if (editing && !cleanedName) {
      setNameError("Ingresá un nombre para el espacio.");
      nameInput.current?.focus();
      return;
    }
    await onSubmit(cleanedName, capture);
  }

  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onDismiss(); }}>
    <DialogContent title={DIALOG_TITLE[selection.type]} description={description} closeLabel="Cerrar diálogo"
      {...(!description && { "aria-describedby": undefined })}
      className="workspace-dialog" onCloseAutoFocus={restoreFocus}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (editing ? nameInput.current : cancelButton.current)?.focus();
      }}>
      <form className="dialog-form" onSubmit={(event) => void submit(event)} aria-busy={busy}>
        {editing && <Input ref={nameInput} label="Nombre" name="name" required autoComplete="off" maxLength={NAME_LIMIT}
          value={name} error={nameError || undefined} onChange={(event) => { setName(event.target.value); setNameError(""); }} />}
        {selection.type === "create" && canCapture && <Checkbox checked={capture} disabled={busy}
          onCheckedChange={(value) => setCapture(value === true)} label="Usar las pestañas de esta ventana" />}
        {message && <Alert tone="danger" title={message} />}
        <div className="dialog-actions">
          <DialogClose asChild><Button ref={cancelButton} type="button" variant="secondary" disabled={busy}>Cancelar</Button></DialogClose>
          <Button type="submit" variant={selection.type === "remove" ? "danger" : "primary"} loading={busy}>
            {SUBMIT_LABEL[selection.type]}
          </Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function MovePicker({ open, busy, destinations, error, onDismiss, onSelect, restoreFocus }: {
  open: boolean;
  busy: boolean;
  destinations: Workspace[];
  error: string;
  onDismiss: () => void;
  onSelect: (workspace: Workspace) => void;
  restoreFocus: (event: Event) => void;
}) {
  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onDismiss(); }}>
    <DialogContent title="Mover pestaña a Next Desk" description="Elegí un espacio de destino."
      closeLabel="Cerrar diálogo" className="workspace-dialog" onCloseAutoFocus={restoreFocus}>
      {error && <Alert tone="danger" title={error} />}
      {destinations.length ? <ul className="workspace-list move-list">
        {destinations.map((workspace) => <li key={workspace.id}>
          <Button variant="ghost" className="move-destination" fluidLabel disabled={busy} onClick={() => onSelect(workspace)}>
            {workspace.name}
          </Button>
        </li>)}
      </ul> : <EmptyState title="No hay destinos disponibles" description="Creá otro espacio para mover la pestaña." />}
      <div className="dialog-actions">
        <DialogClose asChild><Button variant="secondary" disabled={busy}>Cancelar</Button></DialogClose>
      </div>
    </DialogContent>
  </Dialog>;
}

function RecoveryDialog({ open, busy, name, recovery, error, onDismiss, onCopy, onRecover, restoreFocus }: {
  open: boolean;
  busy: boolean;
  name: string;
  recovery: Recovery;
  error: string;
  onDismiss: () => void;
  onCopy: () => void;
  onRecover: () => void;
  restoreFocus: (event: Event) => void;
}) {
  const candidates = recovery.windowId !== null;
  const description = candidates
    ? `Hay una ventana abierta con las mismas pestañas que «${name}». Podés vincularla y seguir ahí.`
    : `Hay varias ventanas con las mismas pestañas que «${name}». Para vincular una, abrí el panel desde esa ventana.`;
  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onDismiss(); }}>
    <DialogContent title={candidates ? "Encontramos una ventana" : "Encontramos varias ventanas"} description={description}
      closeLabel="Cerrar diálogo" className="workspace-dialog" onCloseAutoFocus={restoreFocus}>
      {error && <Alert tone="danger" title={error} />}
      <div className="dialog-actions">
        <DialogClose asChild><Button variant="ghost" disabled={busy}>Cancelar</Button></DialogClose>
        <Button variant={candidates ? "secondary" : "primary"} disabled={busy} onClick={onCopy}>Abrir copia</Button>
        {candidates && <Button loading={busy} onClick={onRecover}>Vincular ventana</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

function Panel() {
  const { workspaces, loading, listError, refresh, request } = useWorkspaces();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const { toast } = useToastStack();
  const [dialog, setDialog] = useState<{ selection: DialogState; version: number; open: boolean }>();
  const [dialogError, setDialogError] = useState("");
  const returnFocus = useRef<HTMLElement | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const hasCurrent = workspaces.some((workspace) => workspace.current);

  const closeDialog = () => setDialog((current) => current && { ...current, open: false });
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    // A recovery dialog can replace the move picker while focus is already
    // inside the new dialog. Return to the original control only on final close.
    if (document.querySelector('[role="dialog"][data-state="open"]')) return;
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
        const pending = await request<{ tabId: number } | null>(MESSAGE.TAKE_MOVE_REQUEST);
        if (active && pending) openDialog({ type: "move", tabId: pending.tabId }, null);
      } catch {
        if (active) toast({ type: "error", title: "No se pudo abrir el selector para mover la pestaña." });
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
  }, [openDialog, request, toast]);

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
      if (title) toast({ type: warning ? "warning" : "success", title });
      options.afterSuccess?.(result);
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo completar la acción.";
      if (options.inDialog) setDialogError(message);
      else if (options.file) throw error;
      else toast({ type: "error", title: message });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [refresh, toast]);

  const importBackup: FileDropzoneUpload = async (item, { signal }) => {
    const file = item.file;
    if (!file) throw new Error("Elegí una copia de Next Desk.");
    await perform(async () => {
      const content = await file.text();
      signal.throwIfAborted();
      return request<{ count: number }>(MESSAGE.IMPORT, { content });
    }, ({ count }) => count === 1 ? "Se importó 1 espacio." : `Se importaron ${count} espacios.`, { file: true });
  };

  async function submitDialog(name: string, capture: boolean) {
    if (!dialog) return;
    const { selection } = dialog;
    if (selection.type === "move" || selection.type === "recover") return;
    const id = selection.type === "create" ? undefined : selection.workspace.id;
    await perform(() => request(selection.type, { id, name, capture }), () => DIALOG_SUCCESS[selection.type],
      { inDialog: true, afterSuccess: closeDialog });
  }

  function workspaceAction(type: "open" | "move" | "recover", workspace: Workspace, payload: Record<string, unknown> = {}, inDialog = false) {
    const handleResult = (result: WorkspaceActionResult) => {
      if (result.recovery) {
        openDialog({ type: "recover", workspace, recovery: result.recovery });
      } else if (inDialog) {
        closeDialog();
      }
    };
    const successText = type === "move" || typeof payload.tabId === "number" ? "Pestaña movida."
      : type === "recover" ? "Ventana vinculada." : "Espacio abierto.";
    return perform(() => request<WorkspaceActionResult>(type, { id: workspace.id, ...payload }),
      (result) => result.recovery ? undefined : successText,
      { inDialog, afterSuccess: handleResult });
  }

  return <main className="panel">
    <Button ref={newButton} className="new-workspace" disabled={loading || busy}
      onClick={(event) => openDialog({ type: "create" }, event.currentTarget)}>
      <Plus aria-hidden="true" /> Nuevo espacio
    </Button>

    {listError && <Alert tone="danger" title={listError}>
      <Button size="sm" variant="secondary" onClick={() => void refresh()}>Actualizar lista</Button>
    </Alert>}

    <section className="workspace-section" aria-labelledby="workspaces-heading">
      <h1 id="workspaces-heading">Tus espacios</h1>
      {loading ? <Skeleton label="Cargando espacios" lines={2} /> :
        workspaces.length ? <ul className="workspace-list">
          {workspaces.map((workspace) => <li key={workspace.id} id={workspace.id}>
            <WorkspaceRow workspace={workspace} hasCurrent={hasCurrent} busy={busy}
              onOpen={() => {
                returnFocus.current = document.getElementById(workspace.id)?.querySelector<HTMLButtonElement>(".workspace-open") ?? null;
                void workspaceAction("open", workspace);
              }}
              onMove={() => {
                returnFocus.current = document.getElementById(workspace.id)?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') ?? null;
                void workspaceAction("move", workspace);
              }}
              onEdit={(type) => openDialog({ type, workspace },
                document.getElementById(workspace.id)?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') ?? null)} />
          </li>)}
        </ul> : !listError && <EmptyState title="Todavía no hay espacios"
          description="Creá un espacio para volver a tus pestañas desde este panel."
          icon={<FolderOpen aria-hidden="true" />} />}
    </section>

    <Accordion defaultOpen={-1} endBorder={false} items={[{ title: "Copia de seguridad", content: <div className="backup-actions">
      <Button variant="secondary" disabled={busy} onClick={() => void perform(async () => {
        saveBackup(await request(MESSAGE.EXPORT));
      }, () => "Copia preparada para descargar.")}>
        <ArrowDownToLine aria-hidden="true" /> Exportar
      </Button>
      <FileDropzone accept=".json,application/json" multiple={false} maxFiles={1} maxSize={BACKUP_FILE_LIMIT}
        disabled={busy} label="Importar copia" dropLabel="Soltá la copia"
        description="Los espacios de la copia se agregan a tu lista."
        note={`JSON de hasta ${BACKUP_LIMIT_MB} MB`} onUpload={importBackup} />
    </div> }, { title: "Sincronización con Google Drive", content: <DriveSyncControls request={request} /> }]} />

    {dialog?.selection.type === "move" &&
      <MovePicker key={dialog.version} open={dialog.open} busy={busy} onDismiss={closeDialog} restoreFocus={restoreFocus}
        error={dialogError} destinations={workspaces.filter((workspace) => !workspace.current)}
        onSelect={(workspace) => {
          if (dialog.selection.type === "move") {
            void workspaceAction("move", workspace, { tabId: dialog.selection.tabId }, true);
          }
        }} />}
    {dialog?.selection.type === "recover" &&
      <RecoveryDialog key={dialog.version} open={dialog.open} busy={busy} name={dialog.selection.workspace.name}
        recovery={dialog.selection.recovery} error={dialogError} onDismiss={closeDialog} restoreFocus={restoreFocus}
        onCopy={() => {
          if (dialog.selection.type !== "recover") return;
          const { workspace, recovery } = dialog.selection;
          const type = recovery.tabId === undefined ? "open" : "move";
          void workspaceAction(type, workspace, { openCopy: true, tabId: recovery.tabId }, true);
        }}
        onRecover={() => {
          if (dialog.selection.type !== "recover") return;
          const { workspace, recovery } = dialog.selection;
          void workspaceAction("recover", workspace, { recoveryWindowId: recovery.windowId, tabId: recovery.tabId }, true);
        }} />}
    {dialog && dialog.selection.type !== "move" && dialog.selection.type !== "recover" &&
      <WorkspaceDialog key={dialog.version} selection={dialog.selection} open={dialog.open} busy={busy}
        canCapture={!hasCurrent} message={dialogError} onDismiss={closeDialog} restoreFocus={restoreFocus}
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
  <ToastStackProvider duration={TOAST_DURATION_MS} limit={1}>
    <Panel />
    <ToastStack label="Notificaciones" position="bottom-center" visibleToasts={1} hotkey={false} />
  </ToastStackProvider>,
);
