import type { ComponentProps } from "react";
import styles from "./badge.module.css";

interface BadgeProps extends ComponentProps<"span"> {
  size?: "sm";
  tone?: "neutral" | "success" | "info";
}

export function Badge({ className, tone = "neutral", size, ...props }: BadgeProps) {
  return <span {...props} data-slot="badge" data-tone={tone} data-size={size}
    className={[styles.badge, className].filter(Boolean).join(" ")} />;
}
