import type { KeyboardEvent } from "react";

/** Recorre los botones visibles en el orden de pantalla, incluso al cruzar secciones. */
export function navigateResults(event: KeyboardEvent, search: HTMLInputElement | null, list: HTMLElement | null) {
  if (!search || !list || event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (!["ArrowDown", "ArrowUp", "Escape", "Home", "End"].includes(event.key)) return;
  const fromSearch = event.target === search;
  if (fromSearch && !event.key.startsWith("Arrow")) return;
  const rows = Array.from(list.querySelectorAll<HTMLButtonElement>("button[data-result]:enabled"))
    .filter((button) => button.getClientRects().length);
  const index = rows.findIndex((button) => button === event.target);
  if (!rows.length || (!fromSearch && index < 0)) return;
  event.preventDefault();
  if (event.key === "Escape") {
    event.stopPropagation();
    search.focus();
  } else if (event.key === "Home") rows[0].focus();
  else if (event.key === "End" || (fromSearch && event.key === "ArrowUp")) rows.at(-1)?.focus();
  else if (event.key === "ArrowUp") (rows[index - 1] ?? search).focus();
  else rows[index + 1]?.focus();
}
