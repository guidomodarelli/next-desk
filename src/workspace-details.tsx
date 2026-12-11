import { useEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { MESSAGE } from "../extension/workspace-model.js";
import { Alert } from "./reui/alert/alert";
import { Button } from "./reui/button/button";
import { Dialog, DialogContent } from "./reui/dialog/dialog";
import { SearchField } from "./reui/search-field/search-field";
import { Skeleton } from "./reui/skeleton/skeleton";
import { Tooltip } from "./reui/tooltip/tooltip";
import { navigateResults } from "./result-navigation";
import type { Workspace, WorkspaceActivity, useWorkspaces } from "./use-workspaces";
import { ActivityDate } from "./workspace-browser";
import { fold } from "./workspace-search";

interface WorkspaceTab {
  id?: number;
  url: string;
  title?: string;
  group?: string;
  pinned: boolean;
  active?: boolean;
}

interface DetailsProps {
  workspace: Workspace;
  timestamps?: WorkspaceActivity;
  request: ReturnType<typeof useWorkspaces>["request"];
  open: boolean;
  onDismiss: () => void;
  restoreFocus: (event: Event) => void;
}

/** La consulta excluye los parámetros y fragmentos que pueden contener datos privados. */
function describeTab(tab: WorkspaceTab) {
  const { host, pathname } = new URL(tab.url);
  const path = pathname === "/" ? host : host + pathname;
  const title = tab.title && tab.title !== tab.url ? tab.title : path;
  const note = [tab.pinned && "Fijada", tab.group, tab.active && "Activa", title !== path && path]
    .filter(Boolean).join(" · ");
  return { tab, title, note, text: fold(`${title} ${note}`) };
}

/** Muestra las pestañas sin restaurar espacios cerrados ni guardar títulos en el catálogo. */
export function WorkspaceDetails({ workspace, timestamps, request, open, onDismiss, restoreFocus }: DetailsProps) {
  const [tabs, setTabs] = useState<ReturnType<typeof describeTab>[]>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const hasActivity = timestamps?.createdAt || timestamps?.openedAt || timestamps?.updatedAt;

  useEffect(() => {
    if (!open) return;
    let current = true;
    request<WorkspaceTab[]>(MESSAGE.LIST_TABS, { id: workspace.id }).then((items) => {
      if (current) setTabs(items.map(describeTab));
    }).catch((error) => {
      if (current) setError(error instanceof Error ? error.message : "No se pudieron consultar las pestañas.");
    });
    return () => { current = false; };
  }, [open, request, workspace.id, revision]);

  useEffect(() => {
    if (open && tabs?.length) search.current?.focus();
  }, [open, tabs]);

  const terms = fold(query).trim().split(/\s+/);
  const matches = tabs?.filter(({ text }) => terms.every((term) => text.includes(term))) ?? [];

  async function focusTab(tab: WorkspaceTab) {
    if (busy || tab.id === undefined) return;
    setBusy(true);
    try {
      await request(MESSAGE.FOCUS_TAB, { id: workspace.id, tabId: tab.id, url: tab.url });
      onDismiss();
    } catch (error) {
      setError(error instanceof Error ? error.message : "No se pudo activar la pestaña.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLinks(items: WorkspaceTab[]) {
    try {
      await navigator.clipboard.writeText(items.map((tab) => tab.url).join("\n"));
      setNotice(items.length === 1 ? "Enlace copiado." : `${items.length} enlaces copiados.`);
    } catch (error) {
      console.error("WorkspaceDetails:copyLinks failed", { workspaceId: workspace.id, error });
      setNotice("Chrome no permitió copiar los enlaces.");
    }
  }

  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onDismiss(); }}>
    <DialogContent title="Detalles del espacio" description={workspace.name} closeLabel="Cerrar detalles"
      className="workspace-dialog" onCloseAutoFocus={restoreFocus}
      onKeyDown={(event) => navigateResults(event, search.current, list.current)}
      onEscapeKeyDown={(event) => {
        if (query) {
          event.preventDefault();
          setQuery("");
          search.current?.focus();
        }
      }}>
      {error ? <Alert tone="danger" title={error}>
        <Button variant="ghost" size="sm" onClick={() => {
          setTabs(undefined);
          setError("");
          setRevision((value) => value + 1);
        }}>Actualizar pestañas</Button>
      </Alert> : !tabs ? <Skeleton label="Cargando pestañas" lines={2} /> :
        !tabs.length ? <p className="workspace-search-note">Este espacio todavía no tiene pestañas web.</p> : <>
          <SearchField label="Buscar pestañas" ref={search} value={query} clearLabel="Limpiar búsqueda"
            placeholder="Título, sitio o grupo" autoComplete="off" spellCheck={false}
            onValueChange={(value) => { setQuery(value); setNotice(""); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) void focusTab(matches[0].tab);
            }} />
          {matches.length > 0 ? <ul className="workspace-list tab-list" ref={list}>
            {matches.map(({ tab, title, note }, index) => {
              const label = <span className="workspace-copy">
                <strong className="workspace-name">{title}</strong>
                {note && <span className="workspace-search-note">{note}</span>}
              </span>;
              return <li key={tab.id ?? index}>
                {tab.id !== undefined ? <Button data-result variant="ghost" disabled={busy}
                  aria-label={`Ir a ${title}`} title={title} onClick={() => void focusTab(tab)}>{label}</Button> : label}
                <Tooltip content="Copiar enlace" side="left">
                  <Button size="icon" variant="ghost" aria-label={`Copiar enlace de ${title}`} onClick={() => void copyLinks([tab])}>
                    <Copy size={14} aria-hidden="true" />
                  </Button>
                </Tooltip>
              </li>;
            })}
          </ul> : <p className="workspace-search-note" role="status">No hay pestañas que coincidan.</p>}
          {(matches.length > 1 || notice) && <div className="search-summary">
            {matches.length > 1 && <Button variant="ghost" size="sm" onClick={() => void copyLinks(matches.map(({ tab }) => tab))}>
              <Copy size={14} aria-hidden="true" /> Copiar {matches.length} enlaces
            </Button>}
            <span className="workspace-search-note" role="status">{notice}</span>
          </div>}
        </>}
      {hasActivity && <dl className="workspace-activity">
        {timestamps?.createdAt && <ActivityDate label="Creación" value={timestamps.createdAt} />}
        {timestamps?.openedAt && <ActivityDate label="Última apertura" value={timestamps.openedAt} />}
        {timestamps?.updatedAt && <ActivityDate label="Último cambio" value={timestamps.updatedAt} />}
      </dl>}
    </DialogContent>
  </Dialog>;
}
