import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const extension = resolve(import.meta.dirname, "../extension");

async function until(check, reason) {
  const deadline = Date.now() + 10_000;
  do {
    const result = await check();
    if (result) return result;
    await new Promise((complete) => setTimeout(complete, 50));
  } while (Date.now() < deadline);
  assert.fail(reason);
}

test("creates, tracks, moves, closes, imports and restores spaces in Chromium", { timeout: 90_000 }, async () => {
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-"));
  const website = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<title>Pestaña de prueba</title><label>Borrador <input></label>");
  });
  await new Promise((ready) => website.listen(0, "127.0.0.1", ready));
  const origin = `http://127.0.0.1:${website.address().port}`;
  let context;
  const pageErrors = [];

  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    context.on("page", (page) => page.on("pageerror", (error) => {
      if (page.url().startsWith("chrome-extension://")) {
        pageErrors.push({ url: page.url(), stack: error.stack ?? error.message });
      }
    }));
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    context.setDefaultTimeout(8_000);
    const extensionId = new URL(worker.url()).host;
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/panel.html`);
    return panel;
  }

  try {
    let panel = await launch();
    assert.equal(await panel.title(), "Next Desk");
    await panel.getByRole("heading", { name: "Tus espacios", level: 1 }).waitFor();
    assert.equal(await panel.getByRole("heading", { name: "Next Desk" }).count(), 0);
    await panel.getByText("Creá un espacio", { exact: false }).waitFor();
    const synchronization = panel.getByRole("button", { name: "Sincronización con Google Drive" });
    await synchronization.click();
    await panel.getByText(/cargá una versión de Next Desk con un cliente OAuth configurado/).waitFor();
    await synchronization.click();

    const source = await panel.evaluate(async (origin) => {
      const { id: sourceId } = await chrome.windows.getCurrent();
      await chrome.tabs.create({ windowId: sourceId, url: `${origin}/pinned`, pinned: true, active: false });
      const sameA = await chrome.tabs.create({ windowId: sourceId, url: `${origin}/same`, active: false });
      const sameB = await chrome.tabs.create({ windowId: sourceId, url: `${origin}/same`, active: false });
      const group = await chrome.tabs.group({ tabIds: [sameA.id, sameB.id] });
      await chrome.tabGroups.update(group, { title: "Investigación", color: "purple" });
      return { sourceId, sameAId: sameA.id };
    }, origin);

    await panel.getByRole("button", { name: "Nuevo espacio" }).press("Enter");
    await until(() => panel.getByLabel("Nombre").evaluate((input) => document.activeElement === input),
      "The new workspace dialog did not focus its name field");
    await panel.getByLabel("Nombre").fill("Trabajo");
    await panel.getByRole("checkbox", { name: "Usar las pestañas de esta ventana" }).check();
    await panel.getByRole("button", { name: "Crear espacio" }).click();
    await panel.getByRole("button", { name: /Abrir Trabajo, Esta ventana, 3 pestañas/ }).waitFor();

    await panel.getByRole("button", { name: "Nuevo espacio" }).click();
    await panel.getByLabel("Nombre").fill("Personal");
    await panel.getByRole("button", { name: "Crear espacio" }).click();
    await panel.getByRole("button", { name: /Abrir Personal, Abierto/ }).waitFor();

    // A separate controller window can observe a source-window close without closing the panel.
    const controlUrl = panel.url();
    const controller = await panel.evaluate(async (url) => {
      const controllerWindow = await chrome.windows.create({ url });
      return controllerWindow.id;
    }, controlUrl);
    const controllerPanel = await until(async () => {
      for (const page of context.pages()) {
        if (page.url() !== controlUrl || page === panel) continue;
        if (await page.evaluate(async () => (await chrome.windows.getCurrent()).id).catch(() => null) === controller) return page;
      }
    }, "The controller window did not open");
    await controllerPanel.getByRole("button", { name: /Abrir Trabajo, Abierto/ }).waitFor();

    const draftTab = await panel.evaluate(async ({ source, origin }) => {
      return (await chrome.tabs.create({ windowId: source.sourceId, url: `${origin}/draft`, active: false })).id;
    }, { source, origin });
    const draftPage = await until(() => context.pages().find((page) => page.url() === `${origin}/draft`), "The draft tab did not open");
    await draftPage.getByLabel("Borrador").fill("se conserva");
    await controllerPanel.getByRole("button", { name: /Abrir Trabajo, Abierto, 4 pestañas/ }).click();
    assert.equal(await draftPage.getByLabel("Borrador").inputValue(), "se conserva");

    await panel.evaluate(async (tabId) => chrome.tabs.update(tabId, { active: true }), draftTab);
    await panel.getByRole("button", { name: "Acciones para Personal" }).press("Enter");
    await panel.getByRole("menuitem", { name: "Mover pestaña actual aquí" }).waitFor();
    await panel.keyboard.press("Escape");
    await until(() => panel.getByRole("button", { name: "Acciones para Personal" })
      .evaluate((button) => document.activeElement === button), "The menu did not restore trigger focus");
    await panel.getByLabel("Acciones para Personal").click();
    await panel.getByRole("menuitem", { name: "Mover pestaña actual aquí" }).click();
    await panel.getByText("Pestaña movida.").waitFor();
    assert.equal(await draftPage.getByLabel("Borrador").inputValue(), "se conserva");
    await panel.getByRole("button", { name: /Abrir Trabajo, Esta ventana, 3 pestañas/ }).waitFor();

    await panel.evaluate(async (id) => chrome.tabs.update(id, { active: true }), source.sameAId);
    await controllerPanel.getByRole("button", { name: "Copia de seguridad" }).click();
    const downloadPromise = controllerPanel.waitForEvent("download");
    await controllerPanel.getByRole("button", { name: "Exportar" }).click();
    const download = await downloadPromise;
    const backupFile = await download.path();
    const backup = JSON.parse(await readFile(backupFile, "utf8"));
    const saved = backup.workspaces.find((workspace) => workspace.name === "Trabajo").snapshot;
    assert.equal(saved.activeIndex, saved.tabs.findIndex((tab) => tab.url === `${origin}/same`));

    await controllerPanel.evaluate((id) => chrome.windows.remove(id), source.sourceId);
    panel = controllerPanel;
    await panel.getByRole("button", { name: /Abrir Trabajo, Guardado, 3 pestañas/ }).waitFor();

    await panel.getByRole("button", { name: /Abrir Trabajo, Guardado/ }).click();
    await panel.getByRole("button", { name: /Abrir Trabajo, Abierto, 3 pestañas/ }).waitFor();
    const restored = await panel.evaluate(async (origin) => {
      const tabs = await chrome.tabs.query({});
      const pinned = tabs.find((tab) => tab.url === `${origin}/pinned` || tab.pendingUrl === `${origin}/pinned`);
      const siblings = tabs.filter((tab) => tab.windowId === pinned.windowId);
      const groups = await chrome.tabGroups.query({ windowId: pinned.windowId });
      return {
        windowId: pinned.windowId,
        pinned: pinned.pinned,
        pages: siblings.map((tab) => tab.pendingUrl || tab.url),
        group: groups[0]?.title,
        color: groups[0]?.color,
        active: siblings.find((tab) => tab.active)?.pendingUrl || siblings.find((tab) => tab.active)?.url,
      };
    }, origin);
    assert.equal(restored.pinned, true);
    assert.deepEqual(restored.pages.filter((url) => url.startsWith(origin)), [`${origin}/pinned`, `${origin}/same`, `${origin}/same`]);
    assert.equal(restored.group, "Investigación");
    assert.equal(restored.color, "purple");
    assert.equal(restored.active, `${origin}/same`);

    await panel.getByLabel("Acciones para Personal").click();
    await panel.getByRole("menuitem", { name: "Renombrar" }).click();
    await panel.getByLabel("Nombre").fill("En pausa");
    await panel.getByRole("button", { name: "Guardar nombre" }).click();
    await panel.getByRole("button", { name: /Abrir En pausa, Abierto/ }).waitFor();

    await panel.getByLabel("Acciones para En pausa").click();
    await panel.getByRole("menuitem", { name: "Eliminar espacio" }).click();
    await panel.getByRole("dialog").getByRole("button", { name: "Eliminar espacio" }).click();
    const removalToast = panel.getByRole("region", { name: "Notificaciones" }).getByText("Espacio eliminado.");
    await removalToast.waitFor();
    await panel.bringToFront();
    await removalToast.waitFor({ state: "hidden" });
    assert.equal(await draftPage.getByLabel("Borrador").inputValue(), "se conserva");

    await panel.locator("input[type=file]").setInputFiles({
      name: "invalid.json", mimeType: "application/json", buffer: Buffer.from('{"version":1,"workspaces":[{}]}'),
    });
    await panel.getByText(/El archivo no tiene el formato de copia/).first().waitFor();
    assert.equal(await panel.locator(".workspace-list > li").count(), 1);

    await panel.locator("input[type=file]").setInputFiles({
      name: "next-desk.json", mimeType: "application/json", buffer: await readFile(backupFile),
    });
    await panel.getByText("Se importaron 2 espacios.").waitFor();
    await until(async () => await panel.locator(".workspace-list > li").count() === 3, "Imported spaces did not appear");

    await context.close();
    panel = await launch();
    await panel.getByRole("button", { name: /Abrir Personal, Guardado, 1 pestaña/ }).waitFor();
    assert.equal(await panel.locator(".workspace-list > li").count(), 3);

    const testTab = await panel.evaluate(async (url) => {
      const { id: windowId } = await chrome.windows.getCurrent();
      await chrome.tabs.create({ windowId, url: "chrome://settings/", active: false });
      // Chromium may restore pinned tabs automatically in the test profile.
      const previousWebTabs = (await chrome.tabs.query({ windowId }))
        .filter((tab) => /^https?:/.test(tab.pendingUrl || tab.url));
      if (previousWebTabs.length) await chrome.tabs.remove(previousWebTabs.map((tab) => tab.id));
      return (await chrome.tabs.create({ windowId, url, pinned: true, active: false })).id;
    }, `${origin}/linked`);
    await panel.getByLabel("Acciones para Personal").click();
    await panel.getByRole("menuitem", { name: "Vincular esta ventana" }).click();
    await panel.getByRole("dialog").getByRole("button", { name: "Vincular esta ventana" }).click();
    await panel.getByRole("button", { name: /Abrir Personal, Esta ventana, 1 pestaña/ }).waitFor();

    await panel.getByRole("button", { name: "Nuevo espacio" }).click();
    await panel.getByLabel("Nombre").fill("Destino");
    await panel.getByRole("button", { name: "Crear espacio" }).click();
    await panel.getByRole("button", { name: /Abrir Destino, Abierto/ }).waitFor();
    await panel.evaluate((tabId) => chrome.tabs.update(tabId, { active: true }), testTab);
    await panel.getByLabel("Acciones para Destino").click();
    await panel.getByRole("menuitem", { name: "Mover pestaña actual aquí" }).click();
    await panel.getByText("Pestaña movida.").waitFor();
    await panel.getByRole("button", { name: /Abrir Personal, Esta ventana, 0 pestañas/ }).waitFor();
    await panel.getByRole("button", { name: /Abrir Destino, Abierto, 1 pestaña/ }).waitFor();
    assert.equal(await panel.evaluate(async (id) => (await chrome.tabs.get(id)).pinned, testTab), true);
    assert.deepEqual(pageErrors, []);
  } finally {
    await context?.close();
    website.closeAllConnections();
    await new Promise((done) => website.close(done));
    await rm(profile, { recursive: true, force: true });
  }
});

test("offers a Chrome-restored window and keeps its live tabs when linked", { timeout: 60_000 }, async () => {
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-recovery-"));
  const website = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<title>Trabajo</title><label>Borrador <input></label>");
  });
  await new Promise((ready) => website.listen(0, "127.0.0.1", ready));
  const url = `http://127.0.0.1:${website.address().port}/work`;
  let context;

  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      ignoreDefaultArgs: ["about:blank"],
      args: ["--restore-last-session", `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${new URL(worker.url()).host}/panel.html`);
    return panel;
  }

  try {
    let panel = await launch();
    await panel.evaluate(async (url) => {
      const { id: windowId } = await chrome.windows.getCurrent();
      await chrome.tabs.create({ windowId, url, active: false });
    }, url);
    await panel.getByRole("button", { name: "Nuevo espacio" }).click();
    await panel.getByLabel("Nombre").fill("Trabajo");
    await panel.getByRole("checkbox", { name: "Usar las pestañas de esta ventana" }).check();
    await panel.getByRole("button", { name: "Crear espacio" }).click();
    await panel.getByRole("button", { name: /Abrir Trabajo, Esta ventana, 1 pestaña/ }).waitFor();
    await context.close();

    panel = await launch();
    const original = await until(() => context.pages().find((page) => page.url() === url), "Chrome did not restore the workspace");
    await original.getByLabel("Borrador").fill("Sigue abierta");
    await panel.getByRole("button", { name: /Abrir Trabajo, Guardado, 1 pestaña/ }).click();
    const dialog = panel.getByRole("dialog", { name: "Encontramos una ventana" });
    await dialog.waitFor();
    assert.equal(context.pages().filter((page) => page.url() === url).length, 1);

    await dialog.getByRole("button", { name: "Vincular ventana" }).click();
    await panel.getByRole("button", { name: /Abrir Trabajo, (Abierto|Esta ventana), 1 pestaña/ }).waitFor();
    assert.equal(await original.getByLabel("Borrador").inputValue(), "Sigue abierta");
    assert.equal(context.pages().filter((page) => page.url() === url).length, 1);

    // A context-menu move can start in a window with the same snapshot as
    // the destination. The source stays excluded during confirmation.
    const moved = await panel.evaluate(async (url) => {
      const { result } = await chrome.runtime.sendMessage({
        type: "import",
        content: JSON.stringify({ version: 1, workspaces: [{
          name: "Investigación", snapshot: { tabs: [{ url, pinned: false, groupIndex: null }], groups: [], activeIndex: 0 },
        }] }),
      });
      if (result?.count !== 1) throw new Error("The workspace fixture could not be imported");
      const source = await chrome.windows.create({ url });
      const destination = await chrome.windows.create({ url });
      const [tab] = await chrome.tabs.query({ windowId: source.id });
      const list = (await chrome.runtime.sendMessage({ type: "list", windowId: source.id })).result;
      const workspace = list.find((entry) => entry.name === "Investigación");
      const payload = { id: workspace.id, windowId: source.id, tabId: tab.id };
      const proposed = await chrome.runtime.sendMessage({ type: "move", ...payload });
      const recovery = await chrome.runtime.sendMessage({
        type: "recover", ...payload, recoveryWindowId: proposed.result?.recovery?.windowId,
      });
      return { expected: destination.id, offered: proposed.result?.recovery?.windowId,
        actual: (await chrome.tabs.get(tab.id)).windowId, error: recovery.error };
    }, url);
    assert.equal(moved.offered, moved.expected);
    assert.equal(moved.error, undefined);
    assert.equal(moved.actual, moved.expected);

    await panel.setViewportSize({ width: 280, height: 600 });
    await panel.getByRole("button", { name: "Acciones para Trabajo" }).click();
    await panel.getByRole("menuitem", { name: "Renombrar" }).click();
    const longName = "PlanificaciónYDocumentaciónDeUnaSemanaCompletaDeInvestigaciónYDesarrollo";
    await panel.getByLabel("Nombre").fill(longName);
    await panel.getByRole("button", { name: "Guardar nombre" }).click();
    const open = panel.getByRole("button", { name: new RegExp(`Abrir ${longName}`) });
    await open.waitFor();
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const menu = panel.getByRole("button", { name: `Acciones para ${longName}` });
    assert.equal(await menu.evaluate((trigger) => getComputedStyle(trigger).borderTopColor), "rgba(0, 0, 0, 0)");
  } finally {
    await context?.close();
    website.closeAllConnections();
    await new Promise((done) => website.close(done));
    await rm(profile, { recursive: true, force: true });
  }
});
