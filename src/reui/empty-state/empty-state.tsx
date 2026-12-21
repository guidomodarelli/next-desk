import type { ReactNode } from "react";
import styles from "./empty-state.module.css";

export function EmptyState({ title, titleAs: Title = "h2", description, icon, action }: {
  title: string; titleAs?: "h1" | "h2"; description?: string; icon?: ReactNode; action?: ReactNode;
}) {
  return <div data-slot="empty" className={styles.empty}>
    {icon && <span className={styles.media} aria-hidden="true">{icon}</span>}
    <Title className={styles.title}>{title}</Title>
    {description && <p className={styles.description}>{description}</p>}
    {action}
  </div>;
}
