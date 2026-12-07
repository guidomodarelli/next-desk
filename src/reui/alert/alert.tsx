import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import styles from "./alert.module.css";

export function Alert({ title, tone = "neutral", children }: {
  title: string; tone?: "neutral" | "danger"; children?: ReactNode;
}) {
  return <div className={styles.alert} data-slot="alert" data-tone={tone} role="alert">
    <CircleAlert size={16} aria-hidden="true" />
    <div className={styles.content}>
      <p>{title}</p>
      {children}
    </div>
  </div>;
}
