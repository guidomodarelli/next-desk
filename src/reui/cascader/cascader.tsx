// Adaptación de ReUI Cascader para un único nivel de destinos en un menú Radix.
// https://reui.io/components/cascader
import { useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowLeft } from "lucide-react";
import { fold } from "../../fold";
import { Input } from "../input/input";
import styles from "../dropdown-menu/dropdown-menu.module.css";

export interface CascaderNode {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface CascaderLevel {
  items: CascaderNode[];
  searchLabel: string;
  onValueChange: (value: string) => void;
}

/** Reemplaza las acciones dentro del mismo ancho. Solo elegir un destino confirma el cambio. */
export function CascaderPanel({ level, label, onBack }: {
  level: CascaderLevel; label: string; onBack: () => void;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const normalized = fold(query.trim());
  const items = level.items.filter((item) => fold(item.label).includes(normalized));
  useLayoutEffect(() => { search.current?.focus(); }, []);

  // Radix enfoca la fila al pasar el puntero. Mientras se escribe, solo un clic debe cambiar el foco.
  function preserveSearchFocus(event: PointerEvent) {
    if (document.activeElement === search.current) event.preventDefault();
  }
  const pointerHandlers = { onPointerMove: preserveSearchFocus, onPointerLeave: preserveSearchFocus };

  return <div className={styles.cascader}>
    <Menu.Item {...pointerHandlers} className={styles.item} onSelect={(event) => { event.preventDefault(); onBack(); }}>
      <ArrowLeft size={14} aria-hidden="true" /> {label}
    </Menu.Item>
    <Input ref={search} type="search" label={level.searchLabel} hideLabel placeholder={level.searchLabel}
      value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        const options = list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([data-disabled])');
        if (!options?.length) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          options[event.key === "ArrowDown" ? 0 : options.length - 1].focus();
        } else if (event.key === "Enter" && options.length === 1) {
          event.preventDefault();
          options[0].click();
        }
      }} />
    <Menu.Group ref={list} aria-label={label}>
      {items.map((item) => <Menu.Item {...pointerHandlers} className={styles.item} disabled={item.disabled} key={item.value}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" && item === items.find((candidate) => !candidate.disabled)) {
            event.preventDefault();
            search.current?.focus();
          }
        }}
        onSelect={() => level.onValueChange(item.value)}>{item.label}</Menu.Item>)}
      {!items.length && <p role="status">Sin coincidencias</p>}
    </Menu.Group>
  </div>;
}
