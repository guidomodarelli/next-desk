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
 * Espera el segundo clic únicamente sobre el texto editable. La flecha, el estado y el
 * teclado activan el botón de inmediato, incluso cuando lo compone un acordeón.
 * @param props - Acciones de activación y edición y atributos del botón compartido.
 * @returns Botón con un atajo de edición acorde al sistema operativo.
 */
export function NameButton({ onRename, onClick, onPointerDown, onKeyDown, ...props }:
  ComponentPropsWithRef<typeof Button> & { onRename?: () => void }) {
  const singleClick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearSingleClick = () => clearTimeout(singleClick.current);
  const editable = Boolean(onRename);
  useLayoutEffect(() => clearSingleClick, [props.disabled, editable]);

  return <Button {...props}
    aria-keyshortcuts={editable ? (IS_MAC ? "Meta+Enter" : "F2") : undefined}
    onPointerDown={(event) => {
      clearSingleClick();
      onPointerDown?.(event);
    }}
    onClick={(event) => {
      clearSingleClick();
      if (!editable || event.detail === 0 || !hitsName(event)) onClick?.(event);
      else if (event.detail === 1) singleClick.current = setTimeout(() => onClick?.(event), NAME_CLICK_DELAY_MS);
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
