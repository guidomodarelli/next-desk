/**
 * Compara versiones del manifiesto con las reglas de Chrome, sin sufijos de SemVer.
 * @module store/version
 */

const MAX_COMPONENT = 65535;
const COMPONENT_COUNT = 4;
const VERSION_FORMAT = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/;

function components(version) {
  if (typeof version === "string" && VERSION_FORMAT.test(version)) {
    const numbers = version.split(".").map(Number);
    if (numbers.some(Boolean) && numbers.every((number) => number <= MAX_COMPONENT)) return numbers;
  }
  throw new Error("Versión de Chrome inválida. Usá de uno a cuatro números entre 0 y 65535, sin ceros iniciales ni una versión toda en cero.");
}

/**
 * Compara numéricamente cada componente y completa con ceros los que faltan.
 * @param {string} candidate Versión propuesta.
 * @param {string} previous Versión de referencia.
 * @returns {number} Positivo al aumentar, negativo al retroceder y cero si son equivalentes.
 */
export function compareVersions(candidate, previous) {
  const next = components(candidate);
  const base = components(previous);
  for (let i = 0; i < COMPONENT_COUNT; i++) {
    const difference = (next[i] ?? 0) - (base[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}
