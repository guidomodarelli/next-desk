"use client";

// Adapted from the ReUI toolbar example and the shadcn/ui Radix tooltip it uses.
// https://reui.io/components/tooltip/c-tooltip-8
// https://ui.shadcn.com/r/styles/radix-nova/tooltip.json

import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import styles from "./tooltip.module.css";

interface TooltipProps {
  content: ReactNode;
  children: ReactElement;
  side?: "top" | "bottom" | "left" | "right";
  disabled?: boolean;
  passThrough?: boolean;
}

const HOVER_DELAY_MS = 250;

// El foco que devuelve Radix también puede tener :focus-visible. Solo Tab y Mayús+Tab
// habilitan la ayuda para el siguiente foco, con un único registro por panel.
let navigatingByTab = false;
function resetNavigation() {
  navigatingByTab = false;
}
window.addEventListener("keydown", (event) => {
  navigatingByTab = event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey;
}, true);
window.addEventListener("focusin", resetNavigation);
window.addEventListener("keyup", resetNavigation, true);
window.addEventListener("blur", resetNavigation);

/** Mantiene el foco al cerrar un menú sin reabrir su ayuda. */
export function Tooltip({ content, children, side = "top", disabled = false, passThrough = false }: TooltipProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return <TooltipPrimitive.Provider delayDuration={HOVER_DELAY_MS}>
    <TooltipPrimitive.Root disableHoverableContent={passThrough} open={open && !disabled}
      onOpenChange={(next) => { if (!disabled) setOpen(next); }}>
      <TooltipPrimitive.Trigger asChild onFocus={(event) => {
        if (!navigatingByTab) event.preventDefault();
      }}>
        {children}
      </TooltipPrimitive.Trigger>
      {!disabled && <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content className={styles.tooltip} data-pass-through={passThrough || undefined} side={side} sideOffset={6} collisionPadding={8}>
          {content}
          <TooltipPrimitive.Arrow className={styles.arrow} data-slot="tooltip-arrow" width={9} height={5} />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>}
    </TooltipPrimitive.Root>
  </TooltipPrimitive.Provider>;
}
