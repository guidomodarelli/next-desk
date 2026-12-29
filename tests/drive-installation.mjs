import { createServer } from "node:http";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { writeManifest } from "../scripts/manifest.mjs";

const extension = resolve(import.meta.dirname, "../extension");

/** Guarda en memoria los archivos de cada instalación con las rutas que usa el cliente de Drive. */
export async function startDrive(testContext) {
  const files = new Map();
  const drive = { files };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const answer = (status, data) => {
      response.writeHead(status, {
        "Content-Type": "application/json", "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*, Authorization", "Access-Control-Allow-Methods": "*",
      });
      response.end(JSON.stringify(data));
    };
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const id = url.pathname.split("/").at(-1);
    if (request.method === "OPTIONS") return answer(200, {});
    if (id === "about") return answer(200, { user: { permissionId: "account", emailAddress: "ana@example.com" } });
    if (id === "generateIds") return answer(200, { ids: [crypto.randomUUID()] });
    if (request.method === "POST") {
      const parts = body.split("\r\n\r\n");
      const metadata = JSON.parse(parts[1].split("\r\n")[0]);
      files.set(metadata.id, { appProperties: metadata.appProperties, content: JSON.parse(parts[2].split("\r\n")[0]), modifiedTime: new Date().toISOString() });
      return answer(200, { id: metadata.id });
    }
    if (request.method === "PATCH") {
      if (!files.has(id)) return answer(404, {});
      Object.assign(files.get(id), { content: JSON.parse(body), modifiedTime: new Date().toISOString() });
      drive.afterWrite?.();
      return answer(200, { id });
    }
    if (request.method === "DELETE") {
      response.writeHead(files.delete(id) ? 204 : 404, { "Access-Control-Allow-Origin": "*" });
      return response.end();
    }
    if (id === "files") {
      return answer(200, { files: [...files].map(([fileId, { appProperties, modifiedTime }]) => ({ id: fileId, appProperties, modifiedTime })) });
    }
    return files.has(id) ? answer(200, files.get(id).content) : answer(404, {});
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  testContext.after(() => { server.closeAllConnections(); server.close(); });
  drive.origin = `http://127.0.0.1:${server.address().port}`;
  return drive;
}

export async function openInstallation(testContext, drive) {
  const folder = await mkdtemp(resolve(tmpdir(), "next-desk-sections-sync-"));
  const installation = resolve(folder, "extension");
  await cp(extension, installation, { recursive: true });
  await writeManifest(installation);
  const context = await chromium.launchPersistentContext(resolve(folder, "profile"), {
    channel: "chromium", headless: true, viewport: { width: 320, height: 640 },
    args: [`--disable-extensions-except=${installation}`, `--load-extension=${installation}`],
  });
  testContext.after(async () => {
    await context.close();
    await rm(folder, { recursive: true, force: true });
  });
  context.setDefaultTimeout(6_000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  // Solo se reemplazan los bordes de Google: el consentimiento y el servidor de Drive.
  await worker.evaluate((origin) => {
    chrome.identity.getAuthToken = async () => ({ token: "token" });
    const request = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (url, options) => {
      const target = new URL(url);
      return request(origin + target.pathname + target.search, options);
    };
  }, drive.origin);
  const panel = await context.newPage();
  await panel.goto(new URL("panel.html", worker.url()).href);
  const send = (message) => panel.evaluate((payload) => chrome.runtime.sendMessage(payload), message);
  return { panel, send, stored: (key) => panel.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key) };
}

