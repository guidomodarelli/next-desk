import { useCallback, useEffect, useRef, useState } from "react";
import { Cloud } from "lucide-react";
import { Alert } from "./reui/alert/alert";
import { Button } from "./reui/button/button";
import { Skeleton } from "./reui/skeleton/skeleton";
import { toast } from "./reui/sonner/sonner";
import { DRIVE_SYNC_STATE, DRIVE_SYNC_STATUS } from "../extension/drive-sync/model.js";
import { MESSAGE } from "../extension/workspace-model.js";

interface DriveStatus {
  configured: boolean;
  enabled: boolean;
  account: string;
  lastSyncedAt: number | null;
  deferredCount: number;
  busy: boolean;
  message: string;
}

interface SyncResult {
  conflictCount?: number;
}

type Request = <Result>(type: string, payload?: Record<string, unknown>) => Promise<Result>;

const SKELETON_DELAY_MS = 200;
const DATE_FORMAT = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" });

export function DriveSyncControls({ request }: { request: Request }) {
  const [status, setStatus] = useState<DriveStatus>();
  const [readError, setReadError] = useState("");
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [action, setAction] = useState("");
  const [actionError, setActionError] = useState("");
  const pending = useRef(false);
  const refreshVersion = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    try {
      const next = await request<DriveStatus>(MESSAGE.DRIVE_STATUS);
      if (version === refreshVersion.current) {
        setStatus(next);
        setReadError("");
      }
    } catch {
      if (version === refreshVersion.current) setReadError("No se pudo consultar el estado de Google Drive.");
    }
  }, [request]);

  useEffect(() => {
    function onStorageChange(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes[DRIVE_SYNC_STATE] || changes[DRIVE_SYNC_STATUS]) void refresh();
    }
    chrome.storage.onChanged.addListener(onStorageChange);
    void refresh();
    return () => {
      refreshVersion.current += 1;
      chrome.storage.onChanged.removeListener(onStorageChange);
    };
  }, [refresh]);

  async function run(type: string) {
    if (pending.current) return;
    pending.current = true;
    setAction(type);
    setActionError("");
    try {
      const result = await request<SyncResult | undefined>(type);
      const title = type === MESSAGE.DRIVE_DISCONNECT ? "Desconectaste Google Drive."
        : result?.conflictCount ? "Espacios sincronizados. Conservamos copias de los cambios simultáneos."
          : "Espacios sincronizados.";
      toast.success(title);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "No se pudo completar la acción de Google Drive.");
    } finally {
      pending.current = false;
      setAction("");
      await refresh();
    }
  }

  const loading = !status && !readError;
  useEffect(() => {
    if (!loading) return;
    const timeout = window.setTimeout(() => setShowSkeleton(true), SKELETON_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [loading]);

  if (loading) return showSkeleton ? <Skeleton lines={2} label="Consultando Google Drive" /> : null;

  const busy = Boolean(action || status?.busy);
  const error = status?.message || actionError;
  return <div className="drive-sync">
    {readError && <Alert tone="danger" title={readError}>
      <Button variant="secondary" size="sm" onClick={() => void refresh()}>Actualizar estado</Button>
    </Alert>}
    {status?.configured === false && <p>Para sincronizar con Google Drive, cargá una versión de Next Desk con un cliente OAuth configurado.</p>}
    {status?.configured && <>
      {status.enabled ? <p>{status.account || "Cuenta de Google conectada"}</p> :
        <p>Sincronizá los nombres de tus espacios y las URLs de sus pestañas con tu cuenta de Google. Tus cambios también se guardan en este equipo.</p>}
      <p className="drive-sync-note"><a href="https://guidomodarelli.github.io/next-desk/privacidad/"
        target="_blank" rel="noopener noreferrer">Política de privacidad</a></p>
      {status.enabled && status.lastSyncedAt && <p className="drive-sync-note">
        Última sincronización {DATE_FORMAT.format(status.lastSyncedAt)}
      </p>}
      {status.deferredCount > 0 && <p className="drive-sync-note">Hay cambios de otro equipo que se aplicarán cuando cierres sus ventanas.</p>}
      {error && <Alert tone="danger" title={error} />}
      <div className="drive-actions">
        {status.enabled ? <>
          <Button variant="secondary" size="sm" loading={action === MESSAGE.DRIVE_SYNC} disabled={status.busy && !action}
            onClick={() => void run(MESSAGE.DRIVE_SYNC)}>Sincronizar ahora</Button>
          {status.message && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(MESSAGE.DRIVE_CONNECT)}>Volver a conectar</Button>}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(MESSAGE.DRIVE_DISCONNECT)}>Desconectar</Button>
        </> : <Button variant="secondary" size="sm" loading={action === MESSAGE.DRIVE_CONNECT} disabled={status.busy && !action}
          onClick={() => void run(MESSAGE.DRIVE_CONNECT)}><Cloud size={14} aria-hidden="true" /> Conectar Google Drive</Button>}
      </div>
    </>}
  </div>;
}
