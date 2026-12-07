import type { ComponentProps, ReactNode } from "react";
import * as Primitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Button } from "../button/button";
import styles from "./dialog.module.css";

export const Dialog = Primitive.Root;
export const DialogClose = Primitive.Close;

interface DialogContentProps extends ComponentProps<typeof Primitive.Content> {
  title: string;
  description?: string;
  closeLabel: string;
  children: ReactNode;
}

export function DialogContent({ title, description, closeLabel, className, children, ...props }: DialogContentProps) {
  return <Primitive.Portal>
    <Primitive.Overlay className={styles.overlay} data-slot="dialog-overlay" />
    <Primitive.Content {...props} data-slot="dialog-content"
      {...(!description ? { "aria-describedby": undefined } : {})}
      className={[styles.content, className].filter(Boolean).join(" ")}>
      <header className={styles.header}>
        <Primitive.Title className={styles.title}>{title}</Primitive.Title>
        {description && <Primitive.Description className={styles.description}>{description}</Primitive.Description>}
      </header>
      {children}
      <Primitive.Close asChild>
        <Button size="sm" variant="ghost" className={styles.close} aria-label={closeLabel}>
          <X size={16} aria-hidden="true" />
        </Button>
      </Primitive.Close>
    </Primitive.Content>
  </Primitive.Portal>;
}
