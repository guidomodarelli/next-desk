import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { writeManifest } from "../scripts/manifest.mjs";

const extension = resolve(import.meta.dirname, "../extension");

/** Guarda en memoria los archivos de cada instalación con las rutas que usa el cliente de Drive. */
async function startDrive(testContext) {
  const files = new Map();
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
      files.set(metadata.id, { appProperties: metadata.appProperties, content: JSON.parse(parts[2].split("\r\n")[0]) });
      return answer(200, { id: metadata.id });
    }
    if (request.method === "PATCH") {
      files.get(id).content = JSON.parse(body);
      return answer(200, { id });
    }
    if (id === "files") return answer(200, { files: [...files].map(([fileId, { appProperties }]) => ({ id: fileId, appProperties })) });
    return files.has(id) ? answer(200, files.get(id).content) : answer(404, {});
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  testContext.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

async function openInstallation(testContext, drive) {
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
  }, drive);
  const panel = await context.newPage();
  await panel.goto(new URL("panel.html", worker.url()).href);
  const send = (message) => panel.evaluate((payload) => chrome.runtime.sendMessage(payload), message);
  return { panel, send, stored: (key) => panel.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key) };
}

test("otra instalación recibe las secciones y la ubicación de cada espacio", { timeout: 45_000 }, async (testContext) => {
  const drive = await startDrive(testContext);
  const [first, second] = await Promise.all([openInstallation(testContext, drive), openInstallation(testContext, drive)]);
  const workspaceId = "acme";
  await first.panel.evaluate((id) => chrome.storage.local.set({
    workspaces: [{ id, name: "Acme", snapshot: { tabs: [{ url: "https://example.test/", pinned: false, groupIndex: null }], groups: [], activeIndex: 0 } }],
  }), workspaceId);
  await first.panel.getByRole("button", { name: "Acme", exact: false }).first().waitFor();
  await first.send({ type: "update-catalog", command: { action: "add-section", name: "Clientes" } });
  const [section] = (await first.stored("workspaceCatalog")).sections;
  await first.send({ type: "update-catalog", command: { action: "assign", id: workspaceId, sectionId: section.id } });
  await first.send({ type: "drive-connect" });
  await second.send({ type: "drive-connect" });

  await second.panel.locator(`#section-${section.id}`).getByText("Acme", { exact: true }).waitFor();
  assert.equal((await second.stored("workspaceCatalog")).placements[workspaceId], section.id);

  // Organizar sin tocar pestañas también tiene que pedir una sincronización.
  await second.send({ type: "update-catalog", command: { action: "rename-section", sectionId: section.id, name: "Clientes activos" } });
  const queued = Date.now() + 8_000;
  const lastSync = (await second.stored("driveSync")).lastSyncedAt;
  while ((await second.stored("driveSync")).lastSyncedAt === lastSync) {
    assert.ok(Date.now() < queued, "Renombrar la sección no programó una sincronización");
    await new Promise((wait) => setTimeout(wait, 200));
  }
  await first.send({ type: "drive-sync" });
  await first.panel.locator(`#section-${section.id}`).getByText("Clientes activos", { exact: true }).waitFor();
  for (const installation of [second, first]) {
    await installation.send({ type: "drive-sync" });
    assert.deepEqual((await installation.stored("workspaces")).map(({ name }) => name), ["Acme"]);
  }
  assert.deepEqual((await second.stored("driveSync")).owned, {});
});
