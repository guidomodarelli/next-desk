/** Ignora mayúsculas y acentos al buscar nombres y destinos. */
export function fold(value: string) {
  return value.normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase();
}
