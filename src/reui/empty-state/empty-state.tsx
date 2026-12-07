import type { ReactNode } from "react";
import styles from "./empty-state.module.css";

export function EmptyState({ title, description, icon, action }: {
  title: string; description?: string; icon?: ReactNode; action?: ReactNode;
}) {
  return <div data-slot="empty" className={styles.empty}>
    {icon && <span className={styles.media} aria-hidden="true">{icon}</span>}
    <h2 className={styles.title}>{title}</h2>
    {description && <p className={styles.description}>{description}</p>}
    {action}
  </div>;
}
