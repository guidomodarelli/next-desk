import type { ReactElement, ReactNode } from "react";
import * as Primitive from "@radix-ui/react-accordion";
import { ChevronDown } from "lucide-react";
import styles from "./accordion.module.css";

/**
 * Permite mantener varios grupos abiertos y notifica solo el que cambió.
 * @param props - Valores abiertos, manejador y contenedor de secciones de la lista.
 * @returns Acordeón controlado con navegación por teclado entre encabezados.
 */
export function AccordionGroup({ expanded, onChange, children }: {
  expanded: string[];
  onChange: (id: string, open: boolean) => void;
  children: ReactElement;
}) {
  return <Primitive.Root asChild type="multiple" value={expanded} onValueChange={(next) => {
    const open = next.length > expanded.length;
    const remaining = new Set(open ? expanded : next);
    const changed = (open ? next : expanded).find((id) => !remaining.has(id));
    if (changed !== undefined) onChange(changed, open);
  }}>{children}</Primitive.Root>;
}

/**
 * Compone la variante con flecha inicial de ReUI y acciones independientes del disparador.
 * @see https://reui.io/components/accordion/c-accordion-10
 * @param props - Identificador, encabezado, acciones, editor opcional y contenido de la sección.
 * @returns Una sección con un único botón dentro del título.
 */
export function AccordionSection({ id, title, trigger, actions, editor, children }: {
  id: string;
  title: string;
  trigger: ReactElement;
  actions: ReactNode;
  editor?: ReactNode;
  children: ReactNode;
}) {
  return <Primitive.Item value={id}>
    <div className={styles.sectionHeading} hidden={Boolean(editor)}>
      <Primitive.Header asChild>
        <h2 className={styles.sectionTitle} aria-label={title}>
          <Primitive.Trigger asChild>{trigger}</Primitive.Trigger>
        </h2>
      </Primitive.Header>
      {actions}
    </div>
    {editor}
    <Primitive.Content role="group">{children}</Primitive.Content>
  </Primitive.Item>;
}

interface AccordionProps {
  items: { id: string; title: string; content: ReactNode }[];
  defaultOpen?: number;
  endBorder?: boolean;
}

export function Accordion({ items, defaultOpen = 0, endBorder = true }: AccordionProps) {
  return <Primitive.Root data-slot="accordion" className={styles.accordion} data-end-border={endBorder}
    type="single" collapsible defaultValue={items[defaultOpen]?.id ?? ""}>
    {items.map(({ id, title, content }) => <Primitive.Item key={id} value={id} className={styles.item}>
      <Primitive.Header className={styles.heading}>
        <Primitive.Trigger className={styles.trigger}>
          {title}<ChevronDown size={16} aria-hidden="true" />
        </Primitive.Trigger>
      </Primitive.Header>
      <Primitive.Content className={styles.content}><div className={styles.body}>{content}</div></Primitive.Content>
    </Primitive.Item>)}
  </Primitive.Root>;
}
