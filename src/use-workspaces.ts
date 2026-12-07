import { useCallback, useEffect, useRef, useState } from "react";
import { BINDINGS_KEY, MESSAGE, STORAGE_KEY } from "../extension/workspace-model.js";

export interface Workspace {
  id: string;
  name: string;
  tabCount: number;
  open: boolean;
  current: boolean;
}

type WorkerResponse<Result> = { result: Result; error?: never } | { error: string; result?: never };

/** Reads the window-scoped workspace list and discards stale responses when storage changes. */
export function useWorkspaces() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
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
      const next = await request<Workspace[]>(MESSAGE.LIST);
      if (version !== requestVersion.current) return;
      setWorkspaces(next);
      setListError("");
    } catch {
      if (version === requestVersion.current) setListError("No se pudo actualizar la lista de espacios.");
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    const onChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes) => {
      if (changes[STORAGE_KEY] || changes[BINDINGS_KEY]) void refresh();
    };
    chrome.storage.onChanged.addListener(onChange);
    void refresh();
    return () => {
      requestVersion.current += 1;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, [refresh]);

  return { workspaces, loading, listError, refresh, request };
}
