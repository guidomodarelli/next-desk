import { Toaster, toast } from "sonner";
import "sonner/dist/styles.css";
import styles from "./sonner.module.css";

export { toast };

export function Notifications({ duration }: { duration: number }) {
  return <Toaster className={styles.container} customAriaLabel="Notificaciones" theme="system"
    position="bottom-center" visibleToasts={1} duration={duration}
    closeButton hotkey={[]}
    toastOptions={{ closeButtonAriaLabel: "Cerrar notificación" }} />;
}
