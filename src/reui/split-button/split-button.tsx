// ReUI Button Group with a split action: https://reui.io/components/button-group/c-button-group-39
import type { ReactNode, Ref } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "../button/button";
import { DropdownMenu } from "../dropdown-menu/dropdown-menu";
import type { DropdownItem } from "../dropdown-menu/dropdown-menu";
import styles from "./split-button.module.css";

export function SplitButton({ label, menuLabel, actions, onClick, disabled, icon, actionRef }: {
  label: string; menuLabel: string; actions: DropdownItem[]; onClick: () => void;
  disabled?: boolean; icon?: ReactNode; actionRef?: Ref<HTMLButtonElement>;
}) {
  return <div role="group" className={styles.group} data-slot="button-group" aria-label={label}>
    <Button ref={actionRef} className={styles.action} onClick={onClick} disabled={disabled}>{icon}{label}</Button>
    <span role="separator" aria-orientation="vertical" className={styles.divider} />
    <DropdownMenu label={menuLabel} iconOnly icon={<ChevronDown size={16} aria-hidden="true" />}
      triggerClassName={styles.menu} items={actions} disabled={disabled} />
  </div>;
}
