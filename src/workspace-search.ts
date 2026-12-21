import { CATALOG_SORT, GENERAL_SECTION, INACTIVE_SECTION, INACTIVITY_DAYS, manualOrder } from "../extension/workspace-catalog.js";
import type { Catalog, Workspace } from "./use-workspaces";

export type WorkspaceFilter = "all" | "open" | "saved";
export type TextPart = { text: string; match: boolean };

export interface WorkspaceMatch {
  workspace: Workspace;
  name: TextPart[];
  domains: TextPart[][];
  rank: number;
}

const GRAPHEMES = new Intl.Segmenter("es", { granularity: "grapheme" });
const SORT_NAME = new Intl.Collator("es", { sensitivity: "base", numeric: true });
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DOMAIN_MATCHES = 2;

export function fold(value: string) {
  return value.normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase();
}

/** Matches folded text while preserving offsets into the original graphemes. */
function highlight(text: string, terms: string[]): TextPart[] {
  if (!terms.length) return [{ text, match: false }];
  const offsets: { start: number; end: number }[] = [];
  const chunks: string[] = [];
  for (const { segment, index } of GRAPHEMES.segment(text)) {
    const folded = fold(segment);
    chunks.push(folded);
    for (let i = 0; i < folded.length; i += 1) offsets.push({ start: index, end: index + segment.length });
  }
  const normalized = chunks.join("");
  const matches: { start: number; end: number }[] = [];
  for (const term of terms) {
    for (let offset = normalized.indexOf(term); offset !== -1; offset = normalized.indexOf(term, offset + term.length)) {
      matches.push({ start: offsets[offset].start, end: offsets[offset + term.length - 1].end });
    }
  }

  matches.sort((first, second) => first.start - second.start || first.end - second.end);
  const parts: TextPart[] = [];
  let cursor = 0;
  for (let i = 0; i < matches.length; i += 1) {
    const range = matches[i];
    while (i + 1 < matches.length && matches[i + 1].start <= range.end) {
      i += 1;
      range.end = Math.max(range.end, matches[i].end);
    }
    if (range.start > cursor) parts.push({ text: text.slice(cursor, range.start), match: false });
    parts.push({ text: text.slice(range.start, range.end), match: true });
    cursor = range.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false });
  return parts;
}

export function indexWorkspaces(workspaces: Workspace[]) {
  return workspaces.map((workspace) => ({
    workspace,
    name: fold(workspace.name),
    domains: (workspace.domains ?? []).map((value) => ({ value, text: fold(value) })),
  }));
}

export function searchWorkspaces(index: ReturnType<typeof indexWorkspaces>, query: string, filter: WorkspaceFilter): WorkspaceMatch[] {
  const normalized = fold(query).trim().replace(/\s+/gu, " ");
  const terms = normalized ? [...new Set(normalized.split(" "))] : [];
  const matches: WorkspaceMatch[] = [];
  for (const entry of index) {
    const { workspace, name, domains } = entry;
    if (filter === "open" && !workspace.open || filter === "saved" && workspace.open) continue;

    const missing = terms.filter((term) => !name.includes(term));
    if (!missing.every((term) => domains.some((domain) => domain.text.includes(term)))) continue;

    const domainMatches = missing.length ? domains.filter((domain) => missing.some((term) => domain.text.includes(term)))
      .slice(0, MAX_DOMAIN_MATCHES).map((domain) => highlight(domain.value, missing)) : [];
    const rank = !terms.length ? 0 : name === normalized ? 0 : name.startsWith(normalized) ? 1 : missing.length ? 3 : 2;
    matches.push({ workspace, name: highlight(workspace.name, terms), domains: domainMatches, rank });
  }
  return matches;
}

/**
 * Respeta las secciones elegidas aunque pase el plazo de inactividad.
 * @param workspace - Espacio que se está clasificando.
 * @param catalog - Asignaciones y fechas locales.
 * @param now - Instante en milisegundos usado para todo el listado.
 * @returns La sección asignada o, en su defecto, General o Sin actividad.
 */
export function workspaceSection(workspace: Workspace, catalog: Catalog, now: number) {
  const assigned = catalog.placements[workspace.id];
  if (assigned) return assigned;
  const activity = catalog.activity[workspace.id];
  const last = Math.max(activity?.openedAt ?? 0, activity?.updatedAt ?? 0);
  if (!workspace.open && last && now - last >= INACTIVITY_DAYS * DAY_MS) return INACTIVE_SECTION;
  return GENERAL_SECTION;
}

export function sortWorkspaceMatches(matches: WorkspaceMatch[], catalog: Catalog, sectionId: string, searching: boolean) {
  const byId = new Map(matches.map((match) => [match.workspace.id, match]));
  const ordered = manualOrder([...byId.keys()], catalog.orders[sectionId]).map((id) => byId.get(id)!);
  const mode = catalog.sorts[sectionId] ?? CATALOG_SORT.MANUAL;
  const timestamp = (id: string, key: "openedAt" | "updatedAt") => catalog.activity[id]?.[key] ?? 0;
  return ordered.sort((first, second) => {
    if (searching && first.rank !== second.rank) return first.rank - second.rank;
    switch (mode) {
      case CATALOG_SORT.OPENED: return timestamp(second.workspace.id, "openedAt") - timestamp(first.workspace.id, "openedAt");
      case CATALOG_SORT.UPDATED: return timestamp(second.workspace.id, "updatedAt") - timestamp(first.workspace.id, "updatedAt");
      case CATALOG_SORT.STATUS: return Number(second.workspace.open) - Number(first.workspace.open);
      case CATALOG_SORT.NAME: return SORT_NAME.compare(first.workspace.name, second.workspace.name);
      default: return 0;
    }
  });
}
