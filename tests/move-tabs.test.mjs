import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { moveMenuItems } from "../extension/move-menu.js";

const extension = resolve(import.meta.dirname, "../extension");
const MENU = "move-tab-to-next-desk";

/** Abre el panel con tres páginas en su ventana y los espacios pedidos. */
async function openPanel(testContext, names) {
  const server = createServer((request, response) => response.end(`<title>${request.url}</title>`));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-move-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, viewport: { width: 320, height: 640 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  testContext.after(async () => {
    await context.close();
    server.closeAllConnections();
    server.close();
    await rm(profile, { recursive: true, force: true });
  });
  context.setDefaultTimeout(5_000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  await page.goto(new URL("panel.html", worker.url()).href);
  await page.evaluate((names) => chrome.storage.local.set({
    workspaces: names.map((name, index) => ({ id: `space-${index}`, name, snapshot: { tabs: [], groups: [], activeIndex: 0 } })),
  }), names);
  await page.getByRole("button", { name: `Abrir ${names[0]},` }).waitFor();
  const tabs = await page.evaluate(async (origin) => {
    const created = [];
    for (const path of ["/uno", "/dos", "/tres"]) created.push(await chrome.tabs.create({ url: origin + path, active: false }));
    return created.map(({ id, windowId }) => ({ id, windowId }));
  }, origin);
  await page.waitForFunction(async (ids) => (await Promise.all(ids.map((id) => chrome.tabs.get(id))))
    .every((tab) => tab.status === "complete"), tabs.map(({ id }) => id));

  const select = (ids) => page.evaluate(async (ids) => {
    const selected = await Promise.all(ids.map((id) => chrome.tabs.get(id)));
    await chrome.tabs.highlight({ windowId: selected[0].windowId, tabs: selected.map(({ index }) => index) });
  }, ids);
  /** Rutas de las páginas que quedaron en la ventana del espacio. */
  const paths = (id) => page.evaluate(async (id) => {
    const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
    const windowId = workspaceWindows?.[id];
    if (windowId === undefined) return [];
    return (await chrome.tabs.query({ windowId })).filter(({ url }) => url.startsWith("http")).map(({ url }) => new URL(url).pathname);
  }, id);
  const waitForPaths = async (id, expected) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (JSON.stringify(await paths(id)) === JSON.stringify(expected)) return;
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.deepEqual(await paths(id), expected);
  };
  /** Chrome no expone su menú nativo a las pruebas: se entrega el mismo evento que recibe la extensión. */
  const clickMenu = (menuItemId, tabId) => worker.evaluate(async ({ menuItemId, tabId }) => {
    chrome.contextMenus.onClicked.dispatch({ menuItemId }, await chrome.tabs.get(tabId));
  }, { menuItemId, tabId });
  return { page, worker, origin, ids: tabs.map(({ id }) => id), windowId: tabs[0].windowId, select, waitForPaths, clickMenu };
}

test("el menú de un espacio mueve todas las pestañas seleccionadas en orden", { timeout: 30_000 }, async (testContext) => {
  const { page, ids, select, waitForPaths } = await openPanel(testContext, ["Destino"]);
  const actions = page.getByRole("button", { name: "Acciones para Destino" });
  await select([ids[2], ids[0]]);
  await actions.click();
  await page.getByRole("menuitem", { name: "Mover 2 pestañas aquí" }).click();
  await page.getByText("Se movieron 2 pestañas.").waitFor();
  await waitForPaths("space-0", ["/uno", "/tres"]);

  await select([ids[1]]);
  await actions.click();
  await page.getByRole("menuitem", { name: "Mover pestaña actual aquí" }).click();
  await page.getByText("Pestaña movida.").waitFor();
  await waitForPaths("space-0", ["/uno", "/tres", "/dos"]);
});

test("las pestañas que no son páginas web se quedan y el panel lo avisa", { timeout: 30_000 }, async (testContext) => {
  const { page, ids, windowId, select, waitForPaths } = await openPanel(testContext, ["Destino"]);
  const empty = await page.evaluate(async () => (await chrome.tabs.create({ active: false })).id);
  await select([ids[0], ids[1], empty]);
  await page.getByRole("button", { name: "Acciones para Destino" }).click();
  await page.getByRole("menuitem", { name: "Mover 3 pestañas aquí" }).click();
  await page.getByText("Se movieron 2 de 3 pestañas.", { exact: false }).waitFor();
  await waitForPaths("space-0", ["/uno", "/dos"]);
  assert.equal(await page.evaluate(async (id) => (await chrome.tabs.get(id)).windowId, empty), windowId);
});

test("el submenú de Chrome mueve la selección, o solo la pestaña clickeada si quedó fuera", { timeout: 30_000 }, async (testContext) => {
  const { page, worker, ids, select, waitForPaths, clickMenu } = await openPanel(testContext, ["Destino", "Otro"]);
  // Actualizar una opción que no existe falla: comprueba que Chrome recibió los dos espacios.
  await page.waitForFunction(async () => (await chrome.storage.session.get("moveMenuSignature")).moveMenuSignature?.includes("space-1"));
  await worker.evaluate((menu) => Promise.all(["space-0", "space-1"].map((id) =>
    chrome.contextMenus.update(`${menu}:workspace:${id}`, { enabled: true }))), MENU);

  await select([ids[0], ids[1]]);
  await clickMenu(`${MENU}:workspace:space-0`, ids[0]);
  await waitForPaths("space-0", ["/uno", "/dos"]);
  assert.equal(await page.evaluate(() => chrome.action.getBadgeText({})), "");

  await select([(await page.evaluate(async () => (await chrome.tabs.getCurrent()).id))]);
  await clickMenu(`${MENU}:workspace:space-1`, ids[2]);
  await waitForPaths("space-1", ["/tres"]);
});

test("si el destino necesita una decisión, el submenú la deja en el panel con todas las pestañas", { timeout: 30_000 }, async (testContext) => {
  const { page, origin, ids, select, clickMenu } = await openPanel(testContext, ["Destino"]);
  const restored = await page.evaluate(async (url) => {
    const { workspaces } = await chrome.storage.local.get("workspaces");
    workspaces[0].snapshot.tabs = [{ url, pinned: false, groupIndex: null }];
    await chrome.storage.local.set({ workspaces });
    return (await chrome.windows.create({ url, focused: false })).id;
  }, `${origin}/restaurada`);
  await page.waitForFunction(async (windowId) => (await chrome.tabs.query({ windowId }))[0]?.status === "complete", restored);
  await select([ids[0], ids[2]]);
  await clickMenu(`${MENU}:workspace:space-0`, ids[0]);
  const dialog = page.getByRole("dialog", { name: "Encontramos una ventana" });
  await dialog.waitFor();
  assert.equal(await page.evaluate(() => chrome.action.getBadgeText({})), "");
  await dialog.getByRole("button", { name: /^Vincular/ }).click();
  await page.getByText("Se movieron 2 pestañas.").waitFor();
  assert.deepEqual(await page.evaluate(async (ids) =>
    (await Promise.all(ids.map((id) => chrome.tabs.get(id)))).map((tab) => tab.windowId), [ids[0], ids[2]]), [restored, restored]);
});

test("el submenú sigue el orden de las secciones y conserva los nombres con símbolos", () => {
  const workspaces = ["Uno", "I&D", "Tres"].map((name, index) => ({ id: String(index), name }));
  const items = moveMenuItems(workspaces, {
    sections: [{ id: "clients", name: "Clientes" }], placements: { 0: "clients" }, orders: { general: ["2", "1"] }, generalIndex: 1,
  });
  assert.deepEqual(items.map(({ title, type }) => title ?? type), ["Uno", "separator", "Tres", "I&&D", "separator", "Buscar destino…"]);
  assert.deepEqual(moveMenuItems([], { sections: [], placements: {}, orders: {} }).map(({ title }) => title), ["Buscar destino…"]);
});
