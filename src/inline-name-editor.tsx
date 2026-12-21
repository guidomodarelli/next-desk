import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "./reui/button/button";
import { Input } from "./reui/input/input";
import { Tooltip } from "./reui/tooltip/tooltip";
import { NAME_LIMIT } from "../extension/workspace-model.js";

interface InlineNameEditorProps {
  label: string;
  initialName: string;
  creating?: boolean;
  saveBlockedReason?: string;
  onSave: (name: string) => Promise<void>;
  onClose: (restoreFocus: boolean) => void;
}

/** Solo una confirmación explícita puede crear un espacio o una sección. */
export function InlineNameEditor({
  label, initialName, creating = false, saveBlockedReason, onSave, onClose,
}: InlineNameEditorProps) {
  const cancelLabel = creating ? "Cancelar creación" : "Cancelar edición";
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(initialName);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const running = useRef(false);

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  async function save(restoreFocus: boolean) {
    if (running.current) return;
    const trimmed = name.trim();
    if ((!restoreFocus && (creating || !trimmed)) || (!creating && trimmed === initialName)) {
      onClose(restoreFocus);
      return;
    }
    if (saveBlockedReason) return;
    if (!trimmed) {
      setError("Ingresá un nombre.");
      field.current?.focus();
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      await onSave(trimmed);
      onClose(restoreFocus);
    } catch (error) {
      setError(error instanceof Error ? error.message : "No se pudo guardar el nombre.");
      if (restoreFocus) field.current?.focus();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const finishOutside = useEffectEvent((event: MouseEvent) => {
    if (!(event.target instanceof Element) || form.current?.contains(event.target)) return;
    if (event.button === 0) void save(false);
  });

  useEffect(() => {
    const outside = (event: MouseEvent) => finishOutside(event);
    // En pointerdown el menú se desplazaría bajo el cursor antes de soltar el botón.
    document.addEventListener("click", outside, true);
    return () => {
      document.removeEventListener("click", outside, true);
    };
  }, []);

  return <form ref={form} className="inline-name-editor" onSubmit={(event) => { event.preventDefault(); void save(true); }} aria-busy={busy}
    onKeyDown={(event) => {
      if (event.key === "Escape" && !busy && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }
    }}>
    <Input ref={field} label={label} hideLabel value={name} readOnly={busy} maxLength={NAME_LIMIT} autoComplete="off"
      error={saveBlockedReason || error || undefined} onChange={(event) => { setName(event.target.value); setError(""); }} />
    <Tooltip content="Guardar nombre">
      <Button size="icon" type="submit" loading={busy} disabled={Boolean(saveBlockedReason)} aria-label="Guardar nombre">
        <Check size={15} aria-hidden="true" />
      </Button>
    </Tooltip>
    <Tooltip content={cancelLabel}>
      <Button size="icon" type="button" variant="ghost" disabled={busy} onClick={() => onClose(true)}
        aria-label={cancelLabel}>
        <X size={15} aria-hidden="true" />
      </Button>
    </Tooltip>
  </form>;
}
