import type { ReactNode } from "react";
import * as Primitive from "@radix-ui/react-accordion";
import { ChevronDown } from "lucide-react";
import styles from "./accordion.module.css";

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
