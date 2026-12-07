import { useId, useImperativeHandle, useRef } from "react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Button } from "../button/button";
import { Tooltip } from "../tooltip/tooltip";
import styles from "./search-field.module.css";

interface SearchFieldProps extends Omit<ComponentPropsWithRef<"input">, "type" | "onChange"> {
  label: string;
  endAction?: ReactNode;
  value: string;
  clearLabel: string;
  onValueChange: (value: string) => void;
}

export function SearchField({ label, endAction, value, onValueChange, clearLabel, id, ref, ...props }: SearchFieldProps) {
  const ownRef = useRef<HTMLInputElement>(null);
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  useImperativeHandle(ref, () => ownRef.current!, []);
  return <div className={styles.field}>
    <label htmlFor={fieldId}>{label}</label>
    <div className={styles.group} data-slot="input-group">
      <Search size={17} aria-hidden="true" />
      <input {...props} ref={ownRef} id={fieldId} type="search" value={value}
        onChange={(event) => onValueChange(event.target.value)} />
      {value && <Tooltip content={clearLabel}>
        <Button variant="ghost" size="sm" aria-label={clearLabel}
          onClick={() => { onValueChange(""); ownRef.current?.focus(); }}>
          <X size={15} aria-hidden="true" />
        </Button>
      </Tooltip>}
      {endAction}
    </div>
  </div>;
}
