/**
 * Distingue la activación de un nombre de su edición en la misma fila.
 * @module name-button
 */
import { useLayoutEffect, useRef } from "react";
import type { ComponentPropsWithRef, MouseEvent } from "react";
import { Button } from "./reui/button/button";

const NAME_CLICK_DELAY_MS = 450;
const IS_MAC = navigator.platform.includes("Mac");
export const RENAME_SHORTCUT_LABEL = IS_MAC ? "⌘ Enter" : "F2";

function hitsName(event: MouseEvent<HTMLButtonElement>) {
  return event.target instanceof Element && event.target.closest("[data-workspace-name], [data-section-name]");
}

/**
 * Al pulsar un nombre editable, permite anticipar una acción reversible mientras se
 * distingue el clic simple de la edición. Abrir una ventana requiere la confirmación.
 * La flecha, el estado y el teclado activan el botón de inmediato.
 * @param props - Acciones de activación y edición y atributos del botón compartido.
 * @returns Botón con un atajo de edición acorde al sistema operativo.
 */
export function NameButton({ onRename, onNamePress, onClick, onPointerDown, onKeyDown, onBlur, ...props }:
  ComponentPropsWithRef<typeof Button> & {
    onRename?: () => void;
    onNamePress?: (confirmed: Promise<boolean>) => void;
  }) {
  const pendingClick = useRef<(single: boolean) => void>(undefined);
  const clearSingleClick = () => pendingClick.current?.(false);
  const editable = Boolean(onRename);
  const hasPreview = Boolean(onNamePress);
  useLayoutEffect(() => clearSingleClick, []);
  useLayoutEffect(() => {
    if (props.disabled || !editable) pendingClick.current?.(hasPreview);
  }, [props.disabled, editable, hasPreview]);

  function waitForSingleClick() {
    return new Promise<boolean>((resolve) => {
      const confirm = () => pendingClick.current?.(true);
      const timer = setTimeout(confirm, NAME_CLICK_DELAY_MS);
      // Al salir del panel hay que confirmar el plegado que el usuario ya ve.
      if (hasPreview) window.addEventListener("pagehide", confirm);
      pendingClick.current = (single) => {
        clearTimeout(timer);
        window.removeEventListener("pagehide", confirm);
        pendingClick.current = undefined;
        resolve(single);
      };
    });
  }

  return <Button {...props}
    aria-keyshortcuts={editable ? (IS_MAC ? "Meta+Enter" : "F2") : undefined}
    onBlur={(event) => {
      if (hasPreview) pendingClick.current?.(true);
      onBlur?.(event);
    }}
    onPointerDown={(event) => {
      // Conservá la vista previa hasta el clic. Cancelá la apertura pendiente
      // de una ventana apenas empiece el segundo toque.
      if (!hasPreview) clearSingleClick();
      onPointerDown?.(event);
    }}
    onClick={(event) => {
      clearSingleClick();
      if (!editable || event.detail === 0 || !hitsName(event)) return onClick?.(event);
      if (event.detail !== 1) return;
      const confirmed = waitForSingleClick();
      if (onNamePress) onNamePress(confirmed);
      else void confirmed.then((single) => { if (single) onClick?.(event); });
    }}
    onDoubleClick={(event) => {
      if (!onRename || !hitsName(event)) return;
      clearSingleClick();
      onRename();
    }}
    onKeyDown={(event) => {
      const rename = IS_MAC ? event.metaKey && event.key === "Enter" : event.key === "F2";
      if (!rename) return onKeyDown?.(event);
      event.preventDefault();
      clearSingleClick();
      onRename?.();
    }}
  />;
}
