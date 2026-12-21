/** @file Ejecuta la publicación en el job aislado de GitHub Actions. */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromeWebStore, StoreError } from "./client.mjs";
import { release } from "./release.mjs";

const { CWS_PUBLISHER_ID, CWS_EXTENSION_ID, CWS_TOKEN, GITHUB_EVENT_NAME, GITHUB_STEP_SUMMARY, RUNNER_TEMP, VERSION } = process.env;

try {
  const store = chromeWebStore({ publisherId: CWS_PUBLISHER_ID, extensionId: CWS_EXTENSION_ID, token: CWS_TOKEN });
  const archive = GITHUB_EVENT_NAME === "push" ? readFileSync(join(RUNNER_TEMP, "package/next-desk.zip")) : undefined;
  const result = await release(store, VERSION, archive);
  appendFileSync(GITHUB_STEP_SUMMARY, `## Chrome Web Store\n\n${result}\n`);
} catch (error) {
  const detail = error instanceof StoreError ? `[${error.code}] ${error.message}` : "No se pudo procesar la versión o el paquete de Next Desk.";
  process.stderr.write(`::error title=Chrome Web Store::${detail} Consultá el panel antes de reintentar.\n`);
  process.exitCode = 1;
}
