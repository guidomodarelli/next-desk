import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import * as Primitive from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "../button/button";
import { Tooltip } from "../tooltip/tooltip";
import styles from "./dropdown-menu.module.css";

export interface DropdownItem {
  label: string;
  onSelect?: () => void;
  disabled?: boolean;
  icon?: ReactNode;
  destructive?: boolean;
  separatorBefore?: boolean;
  checked?: boolean;
}

interface DropdownMenuProps {
  label: string;
  accessibleLabel?: string;
  iconOnly?: boolean;
  items: DropdownItem[];
  icon?: ReactNode;
  variant?: "default" | "ghost";
  triggerClassName?: string;
  tooltipSide?: "top" | "left";
  disabled?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
}

export function DropdownMenu({ label, accessibleLabel, iconOnly, items, icon, variant = "default",
  triggerClassName, tooltipSide, disabled, onCloseAutoFocus }: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const trigger = <Primitive.Trigger asChild>
    <Button size={iconOnly ? "icon-sm" : "sm"} variant={variant === "ghost" || iconOnly ? "ghost" : "secondary"}
      className={[iconOnly && styles.iconTrigger, triggerClassName].filter(Boolean).join(" ")}
      aria-label={accessibleLabel ?? (iconOnly ? label : undefined)} disabled={disabled}>
      {icon && <span className={styles.icon} aria-hidden="true">{icon}</span>}
      {!iconOnly && <>{label}<ChevronDown size={15} aria-hidden="true" /></>}
    </Button>
  </Primitive.Trigger>;
  return <Primitive.Root onOpenChange={setOpen}>
    {iconOnly ? <Tooltip content={label} side={tooltipSide} disabled={open}>{trigger}</Tooltip> : trigger}
    <Primitive.Portal>
      <Primitive.Content data-slot="dropdown-menu-content" className={styles.menu} sideOffset={4}
        collisionPadding={8} align="end" loop onCloseAutoFocus={onCloseAutoFocus}>
        {items.map((item) => <Fragment key={item.label}>
          {item.separatorBefore && <Primitive.Separator className={styles.separator} />}
          {item.checked === undefined ? <Primitive.Item data-slot="dropdown-menu-item" className={styles.item}
            disabled={item.disabled} data-tone={item.destructive ? "danger" : undefined} onSelect={item.onSelect}>
            {item.icon && <span className={styles.icon} aria-hidden="true">{item.icon}</span>}
            {item.label}
          </Primitive.Item> : <Primitive.CheckboxItem data-slot="dropdown-menu-item" className={styles.item}
            checked={item.checked} onSelect={item.onSelect}>
            <span className={styles.checkedIcon} aria-hidden="true">
              <Primitive.ItemIndicator><Check size={14} /></Primitive.ItemIndicator>
            </span>
            {item.label}
          </Primitive.CheckboxItem>}
        </Fragment>)}
      </Primitive.Content>
    </Primitive.Portal>
  </Primitive.Root>;
}
