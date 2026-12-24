// Adaptado de shadcn/ui Nova para ReUI. https://reui.io/components/kbd
import type { ComponentProps } from "react";
import styles from "./kbd.module.css";

export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return <kbd data-slot="kbd" className={[styles.key, className].filter(Boolean).join(" ")} {...props} />;
}
