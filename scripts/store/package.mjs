/**
 * Prepara el paquete público con los archivos compilados y sin configuración personal.
 * @module store/package
 */
import { execFileSync } from "node:child_process";
import { closeSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { compareVersions } from "./version.mjs";

/**
 * Compara los dos extremos del push, incluso cuando incluye varios commits.
 * @param {string} root Directorio del checkout verificado.
 * @param {string} before SHA anterior al push o base del pull request.
 * @returns {{version: string, increased: boolean}} Versión compilada y decisión de publicación.
 */
export function checkBuild(root, before) {
  if (!/^[a-f0-9]{40}$/.test(before) || /^0+$/.test(before)) {
    throw new Error("No se pudo identificar la revisión anterior para comparar la versión de Next Desk.");
  }
  const previous = JSON.parse(execFileSync("git", ["show", `${before}:manifest.template.json`], { cwd: root }));
  const template = JSON.parse(readFileSync(join(root, "manifest.template.json")));
  const manifest = JSON.parse(readFileSync(join(root, "extension/manifest.json")));
  if (!isDeepStrictEqual(template, manifest) || manifest.key) {
    throw new Error("El manifiesto compilado debe coincidir con la plantilla pública sin el cliente OAuth ni la clave de una instalación local.");
  }
  const difference = compareVersions(manifest.version, previous.version);
  if (difference < 0) throw new Error(`La versión de Next Desk no puede retroceder de ${previous.version} a ${manifest.version}.`);
  return { version: manifest.version, increased: difference > 0 };
}

/**
 * Empaqueta el contenido compilado de las rutas versionadas y el manifiesto generado.
 * @param {string} root Directorio del checkout después de checkBuild.
 * @param {string} destination Ruta nueva para el ZIP con manifest.json en la raíz.
 * @returns {void} Escribe el ZIP sin reutilizar archivos de otra ejecución.
 */
export function buildArchive(root, destination) {
  const cwd = join(root, "extension");
  const files = execFileSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8" }).split("\0").filter(Boolean);
  files.push("manifest.json");
  for (const file of files) {
    if (file.startsWith("-") || file.split("/").some((part) => part.startsWith(".")) ||
        !lstatSync(join(cwd, file)).isFile()) {
      throw new Error("El paquete de Chrome contiene una ruta oculta, un enlace o un archivo no válido.");
    }
  }
  const output = openSync(destination, "wx");
  try {
    execFileSync("zip", ["-X", "-q", "-", ...files], { cwd, stdio: ["ignore", output, "pipe"] });
  } finally {
    closeSync(output);
  }
}
