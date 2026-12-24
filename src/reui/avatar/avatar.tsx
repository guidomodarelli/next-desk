// Adaptado del avatar con iniciales de ReUI y shadcn/ui (Nova).
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import styles from "./avatar.module.css";

/** La etiqueta accesible pertenece al control que contiene el avatar. */
export function Avatar({ src, fallback }: { src?: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed) return;
    const retry = () => setFailed(false);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [failed]);

  return <span className={styles.avatar} aria-hidden="true">
    {src && !failed ? <img alt="" src={src} referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : fallback}
  </span>;
}
