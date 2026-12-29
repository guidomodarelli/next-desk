import type { Workspace } from "./use-workspaces";

/** Describe el estado con palabras para el nombre accesible y la ayuda del indicador. */
export function describeStatus(workspace: Workspace) {
  return workspace.current ? "Esta ventana" : workspace.open ? "Abierto" : "Guardado";
}

/**
 * Marca los espacios con ventana: punto lleno si es la actual y anillo si es otra.
 * Un espacio guardado no lleva marca, así el nombre aprovecha todo el ancho.
 */
export function WorkspaceStatus({ workspace }: { workspace: Workspace }) {
  if (!workspace.open) return null;
  const label = describeStatus(workspace);
  return <span className="workspace-status" role="img" aria-label={label} title={label}
    data-current={workspace.current || undefined} />;
}
