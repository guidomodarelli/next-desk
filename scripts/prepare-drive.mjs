import { cp } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash, createPublicKey } from "node:crypto";
import { localClientId, writeManifest } from "./manifest.mjs";

const PUBLIC_KEY = /^[A-Za-z0-9+/]+={0,2}$/;
const EXTENSION_ID_ALPHABET = "abcdefghijklmnop";
const source = resolve(import.meta.dirname, "../extension");

async function prepare() {
  if (process.argv.includes("--local")) {
    await writeManifest(source, await localClientId(resolve(import.meta.dirname, "..")));
    return;
  }

  const clientId = process.env.NEXT_DESK_GOOGLE_CLIENT_ID?.trim() ?? "";
  const key = process.env.NEXT_DESK_EXTENSION_KEY?.trim();
  const mode = process.env.NEXT_DESK_DRIVE_TARGET;
  const pilot = mode === "pilot";
  if (!pilot && (!key || !PUBLIC_KEY.test(key))) {
    throw new Error("Configurá NEXT_DESK_EXTENSION_KEY con la clave pública de la extensión para mantener su ID en varios equipos.");
  }
  if (!pilot) {
    try {
      createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
    } catch (error) {
      throw new Error("NEXT_DESK_EXTENSION_KEY debe contener la clave pública SPKI del panel de Chrome, en Base64.", { cause: error });
    }
  }
  if (mode && mode !== "pilot") throw new Error("NEXT_DESK_DRIVE_TARGET admite el valor pilot o queda vacío para empaquetar.");

  const target = pilot ? source : resolve(import.meta.dirname, "../dist/next-desk-drive");
  if (!pilot) {
    await cp(source, target, { recursive: true, filter: (path) => path !== resolve(source, "manifest.json") });
  }
  await writeManifest(target, clientId, pilot ? undefined : key);

  process.stdout.write(`Next Desk para Google Drive\n✓ Carpeta preparada: ${target}\n`);
  if (pilot) {
    process.stdout.write("✓ Verificá el ID de la extensión instalada en chrome://extensions.\n");
    return;
  }
  const hash = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32);
  const id = Array.from(hash, (digit) => EXTENSION_ID_ALPHABET[Number.parseInt(digit, 16)]).join("");
  process.stdout.write(`✓ ID de extensión: ${id}\n`);
}

try {
  await prepare();
} catch (error) {
  process.stderr.write(`No se pudo generar el manifiesto de Next Desk. ${error.message}\n`);
  process.exitCode = 1;
}
