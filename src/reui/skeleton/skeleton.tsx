import styles from "./skeleton.module.css";

export function Skeleton({ label, lines = 1 }: { label: string; lines?: number }) {
  return <div data-slot="skeleton" className={styles.group} role="status" aria-label={label}>
    {Array.from({ length: lines }, (_, index) => <span key={index} className={styles.line} aria-hidden="true" />)}
  </div>;
}
