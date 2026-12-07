import type { ComponentPropsWithRef } from "react";
import { LoaderCircle } from "lucide-react";
import styles from "./button.module.css";

interface ButtonProps extends ComponentPropsWithRef<"button"> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg" | "icon" | "icon-sm";
  loading?: boolean;
  fluidLabel?: boolean;
}

export function Button({ variant = "primary", size = "md", loading = false, fluidLabel = false,
  type = "button", className, children, onClick, ...props }: ButtonProps) {
  return <button {...props} type={type} data-slot="button" data-variant={variant} data-size={size}
    className={[styles.button, className].filter(Boolean).join(" ")}
    data-fluid={fluidLabel || undefined} aria-busy={loading || undefined}
    aria-disabled={loading || props["aria-disabled"]}
    onClick={loading ? (event) => event.preventDefault() : onClick}>
    {loading && <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />}
    {children}
  </button>;
}
