import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "./reui/avatar/avatar";
import { CircleUserRound, Cloud } from "lucide-react";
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
  photoLink?: string;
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

interface StoredAccount {
  enabled: boolean;
  account?: { email: string; photoLink?: string } | null;
}

function accountChanged(change: chrome.storage.StorageChange) {
  const previous = change.oldValue as StoredAccount | undefined;
  const current = change.newValue as StoredAccount | undefined;
  return current?.enabled !== previous?.enabled || current?.account?.email !== previous?.account?.email ||
    current?.account?.photoLink !== previous?.account?.photoLink;
}

function useDriveStatus(request: Request, accountOnly = false) {
  const [status, setStatus] = useState<DriveStatus>();
  const [readError, setReadError] = useState("");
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
      const state = changes[DRIVE_SYNC_STATE];
      if (accountOnly) {
        if (state && accountChanged(state)) void refresh();
      } else if (state || changes[DRIVE_SYNC_STATUS]) void refresh();
    }
    chrome.storage.onChanged.addListener(onStorageChange);
    void refresh();
    return () => {
      refreshVersion.current += 1;
      chrome.storage.onChanged.removeListener(onStorageChange);
    };
  }, [refresh, accountOnly]);

  return { status, readError, refresh };
}

export function DriveAvatar({ request }: { request: Request }) {
  const { status } = useDriveStatus(request, true);
  if (!status?.enabled || !status.configured) return <CircleUserRound size={20} aria-hidden="true" />;
  const src = status.photoLink?.startsWith("https://") ? status.photoLink : undefined;
  return <Avatar key={src} src={src} fallback={status.account.slice(0, 1).toUpperCase() || <CircleUserRound size={18} />} />;
}

export function DriveSyncControls({ request }: { request: Request }) {
  const { status, readError, refresh } = useDriveStatus(request);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [action, setAction] = useState("");
  const [actionError, setActionError] = useState("");
  const pending = useRef(false);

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
        <p>Sincronizá los nombres de tus espacios, sus secciones y las URLs de sus pestañas con tu cuenta de Google. Tus cambios también se guardan en este equipo.</p>}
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
        </> : <Button size="sm" loading={action === MESSAGE.DRIVE_CONNECT} disabled={status.busy && !action}
          onClick={() => void run(MESSAGE.DRIVE_CONNECT)}><Cloud size={14} aria-hidden="true" /> Conectar Google Drive</Button>}
      </div>
    </>}
  </div>;
}
