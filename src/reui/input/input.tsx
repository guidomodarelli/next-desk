import { useId } from "react";
import type { ComponentPropsWithRef } from "react";
import styles from "./input.module.css";

interface InputProps extends ComponentPropsWithRef<"input"> {
  label: string;
  hideLabel?: boolean;
  error?: string;
}

export function Input({ label, hideLabel, error, id, className, ...props }: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = error ? `${inputId}-error` : undefined;
  const description = [props["aria-describedby"], errorId].filter(Boolean).join(" ") || undefined;
  return <div className={styles.field} data-slot="field">
    <label htmlFor={inputId} className={hideLabel ? "visually-hidden" : undefined}>{label}</label>
    <input {...props} id={inputId} data-slot="input"
      className={[styles.input, className].filter(Boolean).join(" ")}
      aria-invalid={error ? true : props["aria-invalid"]} aria-describedby={description} />
    {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
  </div>;
}
