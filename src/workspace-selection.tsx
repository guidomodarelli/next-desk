import type { ReactNode } from "react";
import { FolderInput, Trash2, X } from "lucide-react";
import { Badge } from "./reui/badge/badge";
import { Button } from "./reui/button/button";
import { Checkbox } from "./reui/checkbox/checkbox";
import { DropdownMenu } from "./reui/dropdown-menu/dropdown-menu";
import { Tooltip } from "./reui/tooltip/tooltip";
import type { Workspace } from "./use-workspaces";

export function countSpaces(count: number) {
  return count === 1 ? "1 espacio" : `${count} espacios`;
}

/**
 * Fila que reemplaza las acciones del espacio mientras se eligen varios.
 * @param props - Espacio, estado de la casilla y contenido con las coincidencias de la búsqueda.
 */
export function SelectableRow({ workspace, checked, disabled, onToggle, children }: {
  workspace: Workspace;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return <label className="workspace-select-row" data-selected={checked || undefined}>
    <Checkbox data-result checked={checked} disabled={disabled} onCheckedChange={onToggle}
      aria-label={`Seleccionar ${workspace.name}`} />
    {children}
    {workspace.open && <Badge size="sm" tone={workspace.current ? "success" : "info"}>
      {workspace.current ? "Esta ventana" : "Abierto"}
    </Badge>}
  </label>;
}

/**
 * Acciones para los espacios elegidos. La casilla abarca solo los que muestra la búsqueda.
 * @param props - Cantidad elegida, estado de los visibles, destinos y acciones.
 */
export function SelectionToolbar({ count, visibleChecked, disabled, destinations, onToggleVisible, onMove, onRemove, onClose }: {
  count: number;
  visibleChecked: boolean | "indeterminate";
  disabled: boolean;
  destinations: { id: string; name: string }[];
  onToggleVisible: () => void;
  onMove: (sectionId: string) => void;
  onRemove: (trigger: HTMLButtonElement) => void;
  onClose: () => void;
}) {
  const unavailable = disabled || !count;
  return <div className="workspace-selection" role="toolbar" aria-label="Acciones para los espacios seleccionados">
    <label>
      <Checkbox checked={visibleChecked} disabled={disabled} onCheckedChange={onToggleVisible}
        aria-label="Seleccionar todos los espacios visibles" />
      <span role="status">{count ? `${count} ${count === 1 ? "seleccionado" : "seleccionados"}` : "Seleccionar todos"}</span>
    </label>
    <DropdownMenu label="Mover" accessibleLabel="Mover los espacios seleccionados" iconOnly tooltipSide="top" disabled={unavailable}
      icon={<FolderInput size={16} />} items={destinations.map(({ id, name }) => ({ id, label: name, onSelect: () => onMove(id) }))} />
    <Tooltip content="Eliminar">
      <Button className="workspace-selection-remove" size="icon-sm" variant="ghost" disabled={unavailable} aria-haspopup="dialog"
        aria-label="Eliminar los espacios seleccionados" onClick={(event) => onRemove(event.currentTarget)}>
        <Trash2 size={16} aria-hidden="true" />
      </Button>
    </Tooltip>
    <Tooltip content="Salir de la selección" side="left">
      <Button size="icon-sm" variant="ghost" aria-label="Salir de la selección" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </Button>
    </Tooltip>
  </div>;
}
