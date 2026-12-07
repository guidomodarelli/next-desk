import { useEffect, useEffectEvent, useRef } from "react";
import type { ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { draggable, dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";

type DropEdge = "before" | "after";
type DragKind = "workspace" | "section";

function edgeFor(element: HTMLElement, clientY: number): DropEdge {
  const bounds = element.getBoundingClientRect();
  return clientY < bounds.top + bounds.height / 2 ? "before" : "after";
}

function updateDropEdge(element: HTMLElement, edge: unknown) {
  if (edge === "before" || edge === "after" || edge === "inside") element.dataset.dropEdge = edge;
  else delete element.dataset.dropEdge;
}

/** Routes each native drop to a single worker mutation. The menu remains a keyboard alternative. */
export function useWorkspaceDrag(enabled: boolean, organize: (command: Record<string, unknown>, message?: string) => void) {
  const submit = useEffectEvent(organize);
  useEffect(() => {
    if (!enabled) return;
    return monitorForElements({
      canMonitor: ({ source }) => source.data.kind === "workspace" || source.data.kind === "section",
      onDrop: ({ source, location }) => {
        const target = location.current.dropTargets[0]?.data;
        if (!target || typeof source.data.id !== "string") return;
        const id = source.data.id;
        if (source.data.kind === "section" && target.kind === "section" && target.id !== id) {
          submit({ action: "move-section", id, targetId: target.id, edge: target.edge }, "Sección reordenada.");
        }
        if (source.data.kind === "workspace" && target.kind !== "section" && target.id !== id) {
          submit({
            action: "move-workspace", id, sectionId: target.sectionId,
            targetId: target.kind === "workspace" ? target.id : undefined,
            edge: target.edge,
          }, "Espacio movido.");
        }
      },
    });
  }, [enabled]);
}

export function DraggableWorkspace({ id, sectionId, enabled, acceptsDrops, children }: {
  id: string; sectionId: string; enabled: boolean; acceptsDrops: boolean; children: ReactNode;
}) {
  const element = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!enabled || !element.current) return;
    const row = element.current;
    const cleanDrag = draggable({
      element: row,
      canDrag: ({ input }) => !document.elementFromPoint(input.clientX, input.clientY)?.closest("button[aria-haspopup]"),
      getInitialData: () => ({ kind: "workspace", id, sectionId }),
      onDragStart: () => { row.dataset.dragging = "true"; },
      onDrop: () => { delete row.dataset.dragging; },
    });
    const cleanDrop = acceptsDrops ? dropTargetForElements({
      element: row,
      canDrop: ({ source }) => source.data.kind === "workspace",
      getData: ({ input }) => ({ kind: "workspace", id, sectionId, edge: edgeFor(row, input.clientY) }),
      onDrag: ({ self, source }) => updateDropEdge(row, source.data.id === id ? undefined : self.data.edge),
      onDragLeave: () => updateDropEdge(row, undefined),
      onDrop: () => updateDropEdge(row, undefined),
    }) : () => {};
    return () => {
      updateDropEdge(row, undefined);
      delete row.dataset.dragging;
      cleanDrop();
      cleanDrag();
    };
  }, [enabled, acceptsDrops, id, sectionId]);

  return <li ref={element} id={id} className={enabled ? "workspace-draggable" : undefined}>
    {children}
  </li>;
}

export function DraggableSection({ id, name, enabled, custom, acceptsWorkspaces, manual, renderHeading, children }: {
  id: string; name: string; enabled: boolean; custom: boolean; acceptsWorkspaces: boolean; manual: boolean;
  renderHeading: (grip: ReactNode) => ReactNode; children: ReactNode;
}) {
  const element = useRef<HTMLElement>(null);
  const handle = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!enabled || !element.current || !acceptsWorkspaces && !custom) return;
    const section = element.current;
    const cleanDrag = custom && handle.current ? draggable({
      element: section,
      dragHandle: handle.current,
      getInitialData: () => ({ kind: "section", id }),
      onDragStart: () => { section.dataset.dragging = "true"; },
      onDrop: () => { delete section.dataset.dragging; },
    }) : () => {};
    const cleanDrop = dropTargetForElements({
      element: section,
      canDrop: ({ source }) => source.data.kind === "section" ? custom :
        acceptsWorkspaces && source.data.kind === "workspace" && (manual || source.data.sectionId !== id),
      getData: ({ source, input }) => source.data.kind === "section"
        ? { kind: "section", id, edge: edgeFor(section, input.clientY) }
        : { kind: "group", sectionId: id, edge: "inside" },
      onDrag: ({ self, source, location }) => updateDropEdge(
        section, source.data.id === id || location.current.dropTargets[0]?.data.kind === "workspace" ? undefined : self.data.edge,
      ),
      onDragLeave: () => updateDropEdge(section, undefined),
      onDrop: () => updateDropEdge(section, undefined),
    });
    return () => {
      updateDropEdge(section, undefined);
      delete section.dataset.dragging;
      cleanDrop();
      cleanDrag();
    };
  }, [enabled, custom, acceptsWorkspaces, manual, id]);

  return <section ref={element} id={`section-${id}`} className={enabled && custom ? "workspace-group section-draggable" : "workspace-group"}
    aria-label={name}>
    {renderHeading(enabled && custom ? <span ref={handle} className="workspace-grip section-grip" title="Arrastrar sección" aria-hidden="true">
      <GripVertical size={15} />
    </span> : null)}
    {children}
  </section>;
}
