// Adaptado de shadcn/ui Nova para ReUI. https://reui.io/components/popover
import type { ComponentProps } from "react";
import * as Primitive from "@radix-ui/react-popover";
import styles from "./popover.module.css";

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;

export function PopoverContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal>
    <Primitive.Content align="end" sideOffset={6} collisionPadding={8} data-slot="popover-content"
      className={[styles.content, className].filter(Boolean).join(" ")} {...props} />
  </Primitive.Portal>;
}
