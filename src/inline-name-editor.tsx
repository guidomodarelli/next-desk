import { useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Check, X } from "lucide-react";
import { Button } from "./reui/button/button";
import { Input } from "./reui/input/input";
import { Tooltip } from "./reui/tooltip/tooltip";
import { NAME_LIMIT } from "../extension/workspace-model.js";

interface InlineNameEditorProps {
  label: string;
  initialName: string;
  cancelLabel?: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}

/** Keeps the draft while a save is pending and lets the caller decide how to cancel. */
export function InlineNameEditor({ label, initialName, cancelLabel = "Cancelar edición", onSave, onClose }: InlineNameEditorProps) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const running = useRef(false);

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Ingresá un nombre.");
      field.current?.focus();
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      await onSave(trimmed);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "No se pudo guardar el nombre.");
      field.current?.focus();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <form className="inline-name-editor" onSubmit={(event) => void save(event)} aria-busy={busy}
    onKeyDown={(event) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }}>
    <Input ref={field} label={label} hideLabel value={name} readOnly={busy} maxLength={NAME_LIMIT} autoComplete="off"
      error={error || undefined} onChange={(event) => { setName(event.target.value); setError(""); }} />
    <Tooltip content="Guardar nombre">
      <Button size="icon" type="submit" loading={busy} aria-label="Guardar nombre">
        <Check size={15} aria-hidden="true" />
      </Button>
    </Tooltip>
    <Tooltip content={cancelLabel}>
      <Button size="icon" type="button" variant="ghost" disabled={busy} onClick={onClose}
        aria-label={cancelLabel}>
        <X size={15} aria-hidden="true" />
      </Button>
    </Tooltip>
  </form>;
}
