import { useCallback, useEffect, useRef, useState } from "react";
import { emptyCatalog, WORKSPACE_CATALOG_KEY } from "../extension/workspace-catalog.js";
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
  sections: { id: string; name: string }[];
  placements: Record<string, string>;
  orders: Record<string, string[]>;
  sorts: Record<string, string>;
  activity: Record<string, WorkspaceActivity>;
}

type WorkerResponse<Result> = { result: Result; error?: never } | { error: string; result?: never };

/** Reads the window-scoped workspace list and discards stale responses when storage changes. */
export function useWorkspaces() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const requestVersion = useRef(0);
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
    try {
      const [next, nextCatalog] = await Promise.all([
        request<Workspace[]>(MESSAGE.LIST),
        request<Catalog>(MESSAGE.CATALOG),
      ]);
      if (version !== requestVersion.current) return;
      setWorkspaces(next);
      setCatalog(nextCatalog);
      setListError("");
    } catch {
      if (version === requestVersion.current) setListError("No se pudo actualizar la lista de espacios.");
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    const onChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes) => {
      if (changes[STORAGE_KEY] || changes[BINDINGS_KEY] || changes[WORKSPACE_CATALOG_KEY]) void refresh();
    };
    chrome.storage.onChanged.addListener(onChange);
    void refresh();
    return () => {
      requestVersion.current += 1;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, [refresh]);

  return { workspaces, catalog, loading, listError, refresh, request };
}
