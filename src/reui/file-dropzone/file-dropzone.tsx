// ReUI File Upload: https://reui.io/docs/components/radix/file-upload
import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Alert } from "../alert/alert";
import { Button } from "../button/button";
import { useFileUpload } from "./use-file-upload";
import styles from "./file-dropzone.module.css";

interface FileDropzoneProps {
  accept: string;
  maxSize: number;
  disabled?: boolean;
  label: string;
  description: string;
  note: string;
  dropLabel: string;
  onUpload: (file: File, signal: AbortSignal) => Promise<void>;
}

export function FileDropzone({ accept, maxSize, disabled, label, description, note, dropLabel, onUpload }: FileDropzoneProps) {
  const active = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => () => active.current?.abort(), []);

  async function importFile(file: File) {
    if (disabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setUploading(true);
    try {
      await onUpload(file, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error instanceof Error ? error.message : "No se pudo importar la copia.");
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setUploading(false);
    }
  }

  const [{ isDragging }, actions] = useFileUpload({
    accept, maxSize, multiple: false,
    onError: (errors) => setError(errors.join(" ")),
    onFilesAdded: ([entry]) => {
      if (entry?.file instanceof File) void importFile(entry.file);
    },
  });

  return <div className={styles.stack}>
    <div className={styles.dropzone} data-dragging={isDragging || undefined}
      onDragEnter={actions.handleDragEnter} onDragLeave={actions.handleDragLeave} onDragOver={actions.handleDragOver}
      onDrop={(event) => {
        if (disabled || uploading) event.preventDefault();
        else actions.handleDrop(event);
      }}>
      <input {...actions.getInputProps({ disabled: disabled || uploading })} className="visually-hidden"
        tabIndex={-1} aria-label={label} />
      <Upload size={18} aria-hidden="true" />
      <p>{isDragging ? dropLabel : description}</p>
      <Button variant="secondary" size="sm" loading={uploading} disabled={disabled && !uploading}
        onClick={actions.openFileDialog}>{label}</Button>
      <span className={styles.note}>{note}</span>
    </div>
    {error && <Alert title={error} tone="danger" />}
  </div>;
}
