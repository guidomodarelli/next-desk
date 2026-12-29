import type { ComponentPropsWithRef } from "react";
import * as Primitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import styles from "./checkbox.module.css";

/**
 * Casilla con la densidad del preset Nova.
 * @param props - Propiedades de Radix. Con `indeterminate` muestra una selección parcial.
 * @returns Un control que se alterna con clic o Espacio.
 */
export function Checkbox({ className, ...props }: ComponentPropsWithRef<typeof Primitive.Root>) {
  return <Primitive.Root {...props} data-slot="checkbox" className={[styles.checkbox, className].filter(Boolean).join(" ")}>
    <Primitive.Indicator className={styles.indicator}>
      {props.checked === "indeterminate" ? <Minus size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
    </Primitive.Indicator>
  </Primitive.Root>;
}
