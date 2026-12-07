import { cp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash, createPublicKey } from "node:crypto";

const PUBLIC_CLIENT_ID = /^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/;
const PUBLIC_KEY = /^[A-Za-z0-9+/]+={0,2}$/;
const EXTENSION_ID_ALPHABET = "abcdefghijklmnop";
const scope = "https://www.googleapis.com/auth/drive.appdata";

async function prepare() {
  const clientId = process.env.NEXT_DESK_GOOGLE_CLIENT_ID?.trim();
  const key = process.env.NEXT_DESK_EXTENSION_KEY?.trim();
  const pilot = process.env.NEXT_DESK_DRIVE_TARGET === "pilot";
  const mode = process.env.NEXT_DESK_DRIVE_TARGET;

  if (!clientId || !PUBLIC_CLIENT_ID.test(clientId)) {
    throw new Error("Configurá NEXT_DESK_GOOGLE_CLIENT_ID con el ID público del cliente OAuth de Chrome Extension.");
  }
  if (!pilot && (!key || !PUBLIC_KEY.test(key))) {
    throw new Error("Configurá NEXT_DESK_EXTENSION_KEY con la clave pública de la extensión para mantener su ID en varios equipos.");
  }
  if (!pilot) {
    try {
      createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
    } catch {
      throw new Error("NEXT_DESK_EXTENSION_KEY debe contener la clave pública SPKI del panel de Chrome, en Base64.");
    }
  }
  if (mode && mode !== "pilot") throw new Error("NEXT_DESK_DRIVE_TARGET admite el valor pilot o queda vacío para empaquetar.");

  const source = resolve(import.meta.dirname, "../extension");
  const target = pilot ? source : resolve(import.meta.dirname, "../dist/next-desk-drive");
  const manifest = JSON.parse(await readFile(resolve(source, "manifest.json"), "utf8"));
  manifest.permissions = [...new Set([...manifest.permissions, "identity", "alarms"])];
  manifest.host_permissions = ["https://www.googleapis.com/*"];
  manifest.oauth2 = { client_id: clientId, scopes: [scope] };
  if (!pilot) {
    manifest.key = key;
    await cp(source, target, { recursive: true });
  }
  await writeFile(resolve(target, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  process.stdout.write(`Next Desk para Google Drive\n✓ Carpeta preparada: ${target}\n`);
  if (!manifest.key) {
    process.stdout.write("✓ Verificá el ID de la extensión instalada en chrome://extensions.\n");
    return;
  }
  const hash = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32);
  const id = Array.from(hash, (digit) => EXTENSION_ID_ALPHABET[Number.parseInt(digit, 16)]).join("");
  process.stdout.write(`✓ ID de extensión: ${id}\n`);
}

try {
  await prepare();
} catch (error) {
  process.stderr.write(`No se pudo preparar Next Desk para Google Drive. ${error.message}\n`);
  process.exitCode = 1;
}
