import { useCallback, useEffect, useRef, useState } from "react";
import { CATALOG_ACTION, emptyCatalog, WORKSPACE_CATALOG_KEY } from "../extension/workspace-catalog.js";
import { BINDINGS_KEY, MESSAGE, STORAGE_KEY } from "../extension/workspace-model.js";

export interface Workspace {
  id: string;
  name: string;
  tabCount: number;
  domains: string[];
  open: boolean;
  current: boolean;
}

export interface WorkspaceActivity {
  createdAt?: number;
  openedAt?: number;
  updatedAt?: number;
}

export interface Catalog {
  generalIndex?: number;
  sections: { id: string; name: string }[];
  /** Las instalaciones anteriores no registraban el estado de los encabezados. */
  expanded?: Record<string, boolean>;
  placements: Record<string, string>;
  orders: Record<string, string[]>;
  sorts: Record<string, string>;
  activity: Record<string, WorkspaceActivity>;
}

type WorkerResponse<Result> = { result: Result; error?: never } | { error: string; result?: never };
type CatalogResponse = Catalog & { supportedActions?: string[] };
const requiredCatalogActions = Object.values(CATALOG_ACTION);

/** Reads the window-scoped workspace list and discards stale responses when storage changes. */
export function useWorkspaces() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog);
  const [loading, setLoading] = useState(true);
  const [requiresReload, setRequiresReload] = useState(false);
  const [listError, setListError] = useState("");
  const requestVersion = useRef(0);
  const catalogVersion = useRef(0);
  const panelWindow = useRef<Promise<number | undefined> | null>(null);

  const request = useCallback(async <Result,>(type: string, payload: Record<string, unknown> = {}) => {
    panelWindow.current ??= chrome.windows.getCurrent().then((window) => window.id).catch((error) => {
      panelWindow.current = null;
      throw error;
    });
    const windowId = await panelWindow.current;
    const response: WorkerResponse<Result> | undefined = await chrome.runtime.sendMessage({ ...payload, type, windowId });
    if (!response) throw new Error("El panel perdió la conexión con la extensión. Volvé a abrirlo.");
    if (response.error !== undefined) throw new Error(response.error);
    return response.result;
  }, []);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const catalogAtStart = catalogVersion.current;
    try {
      const [next, { supportedActions, ...nextCatalog }] = await Promise.all([
        request<Workspace[]>(MESSAGE.LIST),
        request<CatalogResponse>(MESSAGE.CATALOG),
      ]);
      if (version !== requestVersion.current) return;
      setRequiresReload(!requiredCatalogActions.every((action) => supportedActions?.includes(action)));
      setWorkspaces(next);
      if (catalogAtStart === catalogVersion.current) setCatalog(nextCatalog);
      setListError("");
    } catch {
      if (version === requestVersion.current) setListError("No se pudo actualizar la lista de espacios.");
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    const onChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      // Plegar una sección ya entrega el catálogo completo. Evitá volver a leer todas las
      // ventanas y descartar la nueva preferencia si había una lectura anterior en curso.
      if (area === "local" && changes[WORKSPACE_CATALOG_KEY]) {
        catalogVersion.current += 1;
        const updated = changes[WORKSPACE_CATALOG_KEY].newValue as Catalog | undefined;
        setCatalog(updated ?? emptyCatalog());
      }
      if (changes[STORAGE_KEY] || changes[BINDINGS_KEY]) void refresh();
    };
    chrome.storage.onChanged.addListener(onChange);
    void refresh();
    return () => {
      requestVersion.current += 1;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, [refresh]);

  return { workspaces, catalog, loading, requiresReload, listError, refresh, request };
}
