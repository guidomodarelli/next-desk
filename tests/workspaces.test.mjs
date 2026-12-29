import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { writeManifest } from "../scripts/manifest.mjs";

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

async function openSettings(panel) {
  await panel.getByRole("button", { name: "Menú de usuario" }).click();
  await panel.getByRole("button", { name: "Ajustes" }).click();
  await panel.getByRole("heading", { name: "Ajustes" }).waitFor();
}

async function closeSettings(panel) {
  await panel.getByRole("button", { name: "Volver a los espacios" }).click();
  await panel.getByRole("heading", { name: "Tus espacios" }).waitFor();
}

async function startNewSpace(panel, capture = false) {
  if (capture) {
    await panel.getByRole("button", { name: "Opciones de Nuevo espacio", exact: true }).click();
    await panel.getByRole("menuitem", { name: "Crear con esta ventana" }).click();
    return;
  }
  await panel.getByRole("button", { name: "Nuevo espacio", exact: true }).click();
}

async function createNamedSpace(panel, name, capture = false) {
  await startNewSpace(panel, capture);
  const input = panel.getByRole("textbox", { name: "Nombre del espacio" });
  await input.waitFor();
  await until(() => input.evaluate((element) => document.activeElement === element),
    "The workspace name did not receive focus");
  await input.fill(name);
  await input.press("Enter");
  await input.waitFor({ state: "hidden" });
}

async function openSavedSpace(panel, name) {
  await panel.getByRole("button", { name: `Abrir ${name}, Guardado, 0 pestañas`, exact: true }).press("Enter");
}

/** Sirve páginas navegables sin depender del DNS ni de las páginas de error de Chromium. */
async function startTestWebsite(testContext) {
  const website = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<title>Pestaña de prueba</title><label>Borrador <input></label>");
  });
  await new Promise((ready) => website.listen(0, "127.0.0.1", ready));
  testContext.after(async () => {
    website.closeAllConnections();
    await new Promise((done) => website.close(done));
  });
  return `http://127.0.0.1:${website.address().port}`;
}

async function waitForNavigation(panel, tabId, url) {
  return until(async () => {
    const tab = await panel.evaluate((id) => chrome.tabs.get(id), tabId);
    return tab.url === url && tab.status === "complete" && !tab.pendingUrl && tab;
  }, "La pestaña de prueba no completó la navegación");
}

test("creates, tracks, moves, closes, imports and restores spaces in Chromium", { timeout: 90_000 }, async (testContext) => {
  const extension = await mkdtemp(resolve(tmpdir(), "next-desk-extension-"));
  testContext.after(() => rm(extension, { recursive: true, force: true }));
  await cp(resolve(import.meta.dirname, "../extension"), extension, { recursive: true });
  await writeManifest(extension);
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-"));
  const origin = await startTestWebsite(testContext);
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
    await panel.getByRole("button", { name: "Opciones de Nuevo espacio", exact: true }).waitFor();
    for (const colorScheme of ["light", "dark"]) {
      await panel.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await until(() => panel.evaluate((scheme) => document.documentElement.dataset.theme === scheme, colorScheme),
        "The panel did not apply the browser theme");
      const accentStyles = await panel.getByRole("button", { name: "Nuevo espacio", exact: true }).evaluate((button) => {
        const tokens = getComputedStyle(document.documentElement);
        return {
          accent: tokens.getPropertyValue("--accent").trim(),
          strong: tokens.getPropertyValue("--accent-strong").trim(),
          subtle: tokens.getPropertyValue("--accent-subtle").trim(),
          background: getComputedStyle(button.parentElement).backgroundColor,
          foreground: getComputedStyle(button).color,
        };
      });
      assert.deepEqual(accentStyles, {
        accent: "#53dca6", strong: "#93efd0", subtle: "#0db87933",
        background: "rgba(13, 184, 121, 0.2)",
        foreground: colorScheme === "dark" ? "rgb(147, 239, 208)" : "rgb(8, 108, 73)",
      });
    }
    assert.equal(await panel.getByRole("button", { name: "Copia de seguridad" }).count(), 0);
    const synchronization = panel.getByRole("button", { name: "Menú de usuario" });
    const status = panel.getByRole("button", { name: "Conectar Google Drive", exact: true });
    const loadingDrive = panel.getByRole("status", { name: "Consultando Google Drive" });
    await synchronization.click();
    await status.waitFor();
    assert.equal(await loadingDrive.count(), 0);
    await panel.keyboard.press("Escape");
    await status.waitFor({ state: "detached" });
    await panel.evaluate(() => {
      // Hold delivery of the real worker result to exercise a slow Chrome message.
      const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (message, ...args) => {
        if (message.type !== "drive-status") return sendMessage(message, ...args);
        const ready = new Promise((resolve) => {
          document.addEventListener("nextdesk-drive-status-release", resolve, { once: true });
        });
        return Promise.all([sendMessage(message, ...args), ready]).then(([result]) => result);
      };
      document.addEventListener("nextdesk-drive-status-restore", () => {
        chrome.runtime.sendMessage = sendMessage;
      }, { once: true });
    });
    await synchronization.click();
    assert.equal(await loadingDrive.count(), 0);
    await loadingDrive.waitFor();
    await panel.evaluate(() => {
      document.dispatchEvent(new Event("nextdesk-drive-status-release"));
      document.dispatchEvent(new Event("nextdesk-drive-status-restore"));
    });
    await status.waitFor();
    await loadingDrive.waitFor({ state: "detached" });
    await panel.keyboard.press("Escape");
    await status.waitFor({ state: "detached" });

    const source = await panel.evaluate(async (origin) => {
      const { id: sourceId } = await chrome.windows.getCurrent();
      await chrome.tabs.create({ windowId: sourceId, url: `${origin}/pinned`, pinned: true, active: false });
      const sameA = await chrome.tabs.create({ windowId: sourceId, url: `${origin}/same`, active: false });
      const sameB = await chrome.tabs.create({ windowId: sourceId, url: `${origin}/same`, active: false });
      const group = await chrome.tabs.group({ tabIds: [sameA.id, sameB.id] });
      await chrome.tabGroups.update(group, { title: "Investigación", color: "purple" });
      return { sourceId, sameAId: sameA.id };
    }, origin);

    await startNewSpace(panel, true);
    await panel.getByRole("button", { name: "Cancelar creación" }).click();
    await panel.getByRole("heading", { name: "Todavía no hay espacios" }).waitFor();
    assert.equal(await panel.evaluate(async () => {
      const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
      return Object.keys(workspaceWindows ?? {}).length;
    }), 0);
    await createNamedSpace(panel, "Trabajo", true);
    await panel.getByRole("button", { name: /Abrir Trabajo, Esta ventana, 3 pestañas/ }).waitFor();

    await createNamedSpace(panel, "Personal");
    await openSavedSpace(panel, "Personal");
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

    await controllerPanel.setViewportSize({ width: 320, height: 740 });
    await controllerPanel.getByRole("button", { name: /^Ver pestañas de Trabajo,/ }).click();
    const tabSearch = controllerPanel.getByRole("searchbox", { name: "Buscar pestañas" });
    await tabSearch.fill("investigacion");
    const details = controllerPanel.getByRole("dialog");
    assert.equal(await details.getByRole("button", { name: /^Ir a / }).count(), 2);
    await tabSearch.fill("prueba draft");
    const stale = await controllerPanel.evaluate(async ({ draftTab, origin }) => {
      const { workspaces } = await chrome.storage.local.get("workspaces");
      const { id } = workspaces.find((item) => item.name === "Trabajo");
      const response = await chrome.runtime.sendMessage({ type: "focus-tab", id, tabId: draftTab, url: origin + "/anterior" });
      return { error: response.error, active: (await chrome.tabs.get(draftTab)).active };
    }, { draftTab, origin });
    assert.match(stale.error, /La pestaña cambió/);
    assert.equal(stale.active, false);
    await details.getByRole("button", { name: "Ir a Pestaña de prueba" }).waitFor();
    assert.equal(await details.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    await tabSearch.press("Enter");
    await details.waitFor({ state: "hidden" });
    assert.ok(await panel.evaluate(async (id) => (await chrome.tabs.get(id)).active, draftTab));
    assert.equal(await draftPage.getByLabel("Borrador").inputValue(), "se conserva");
    await controllerPanel.setViewportSize({ width: 1280, height: 720 });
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
    await openSettings(controllerPanel);
    await controllerPanel.getByRole("button", { name: "Copia de seguridad" }).click();
    const downloadPromise = controllerPanel.waitForEvent("download");
    await controllerPanel.getByRole("button", { name: "Exportar" }).click();
    const download = await downloadPromise;
    const backupFile = await download.path();
    const backup = JSON.parse(await readFile(backupFile, "utf8"));
    const saved = backup.workspaces.find((workspace) => workspace.name === "Trabajo").snapshot;
    assert.equal(saved.activeIndex, saved.tabs.findIndex((tab) => tab.url === `${origin}/same`));
    await closeSettings(controllerPanel);

    await controllerPanel.evaluate((id) => chrome.windows.remove(id), source.sourceId);
    panel = controllerPanel;
    await panel.getByRole("button", { name: /Abrir Trabajo, Guardado, 3 pestañas/ }).waitFor();

    await panel.bringToFront();
    await panel.getByRole("button", { name: /^Ver pestañas de Trabajo,/ }).click();
    await tabSearch.fill("investigacion");
    assert.equal(await details.getByRole("button", { name: /^Ir a / }).count(), 0);
    await details.getByRole("button", { name: "Copiar 2 enlaces" }).click();
    await details.getByText("2 enlaces copiados.").waitFor();
    await details.getByRole("button", { name: "Cerrar detalles" }).click();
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
    await panel.getByRole("textbox", { name: "Nombre del espacio" }).fill("En pausa");
    await panel.getByRole("button", { name: "Guardar nombre" }).click();
    await panel.getByRole("button", { name: /Abrir En pausa, Abierto/ }).waitFor();

    const removePersonal = async () => {
      await panel.getByLabel("Acciones para En pausa").click();
      await panel.getByRole("menuitem", { name: "Eliminar espacio" }).click();
      await panel.getByRole("dialog").getByText(/Tenés 1 pestaña abierta/).waitFor();
    };
    await removePersonal();
    await panel.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
    assert.equal(await draftPage.getByLabel("Borrador").inputValue(), "se conserva");

    await removePersonal();
    const destinationWindowId = await panel.evaluate(async (id) => {
      const { windowId } = await chrome.tabs.get(id);
      await chrome.tabs.create({ windowId, url: "chrome://settings/", active: false });
      return windowId;
    }, draftTab);
    await panel.getByRole("dialog").getByRole("button", { name: "Eliminar y cerrar ventana" }).click();
    await panel.getByRole("dialog").getByText(/Tenés 2 pestañas abiertas/).waitFor();
    assert.equal(draftPage.isClosed(), false);

    await panel.getByRole("dialog").getByRole("button", { name: "Eliminar y cerrar ventana" }).click();
    const removalToast = panel.getByRole("region", { name: "Notificaciones" }).getByText("Espacio eliminado.");
    await removalToast.waitFor();
    await panel.bringToFront();
    await removalToast.waitFor({ state: "hidden" });
    assert.equal(draftPage.isClosed(), true);
    assert.equal(await panel.evaluate(async (id) => (await chrome.windows.getAll()).some((window) => window.id === id),
      destinationWindowId), false);

    await openSettings(panel);
    await panel.getByRole("button", { name: "Copia de seguridad" }).click();
    await panel.locator("input[type=file]").setInputFiles({
      name: "invalid.json", mimeType: "application/json", buffer: Buffer.from('{"version":1,"workspaces":[{}]}'),
    });
    await panel.getByText(/El archivo no tiene el formato de copia/).first().waitFor();
    assert.equal(await panel.locator(".workspace-list > li").count(), 1);

    await panel.locator("input[type=file]").evaluate((input, contents) => {
      const dataTransfer = new DataTransfer();
      for (const name of ["primera.json", "segunda.json"]) {
        dataTransfer.items.add(new File([contents], name, { type: "application/json" }));
      }
      input.parentElement.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    }, await readFile(backupFile, "utf8"));
    await panel.getByRole("alert").getByText("Elegí una sola copia de seguridad.").waitFor();
    assert.equal(await panel.locator(".workspace-list > li").count(), 1);

    await panel.locator("input[type=file]").setInputFiles({
      name: "next-desk.json", mimeType: "application/json", buffer: await readFile(backupFile),
    });
    await panel.getByText("Se importaron 2 espacios.").waitFor();
    await closeSettings(panel);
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

    await createNamedSpace(panel, "Destino");
    await openSavedSpace(panel, "Destino");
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
    await rm(profile, { recursive: true, force: true });
  }
});

test("recupera el vínculo al reiniciar Chrome y repone el identificador trasladado", { timeout: 60_000 }, async () => {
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
    await createNamedSpace(panel, "Trabajo", true);
    await panel.getByRole("button", { name: /Abrir Trabajo, Esta ventana, 1 pestaña/ }).waitFor();
    await context.close();

    panel = await launch();
    const original = await until(() => context.pages().find((page) => page.url() === url), "Chrome did not restore the workspace");
    await original.getByLabel("Borrador").fill("Sigue abierta");
    const liveUrl = `${url}?restaurada=1`;
    await original.evaluate((nextUrl) => history.replaceState(null, "", nextUrl), liveUrl);
    const anchor = await panel.evaluate(async () => {
      const [label] = await chrome.tabs.query({ url: chrome.runtime.getURL("workspace-tab.html*") });
      return label;
    });
    assert.ok(anchor);
    await panel.evaluate(async (tabId) => {
      const destination = await chrome.windows.create({ url: "about:blank", focused: false });
      await chrome.tabs.move(tabId, { windowId: destination.id, index: 0 });
    }, anchor.id);
    await until(() => panel.evaluate(async ({ id, windowId, url }) => {
      const labels = (await chrome.tabs.query({})).filter((tab) => (tab.pendingUrl || tab.url) === url);
      return labels.length === 1 && labels[0].id !== id && labels[0].windowId === windowId;
    }, anchor), "El identificador no volvió a la ventana restaurada");
    await panel.getByRole("button", { name: /Abrir Trabajo, (Abierto|Esta ventana), 1 pestaña/ }).click();
    assert.equal(await original.getByLabel("Borrador").inputValue(), "Sigue abierta");
    assert.equal(context.pages().filter((page) => page.url() === liveUrl).length, 1);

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
      const payload = { id: workspace.id, windowId: source.id, tabIds: [tab.id] };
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
    await panel.getByRole("textbox", { name: "Nombre del espacio" }).fill(longName);
    await panel.getByRole("button", { name: "Guardar nombre" }).click();
    const open = panel.getByRole("button", { name: new RegExp(`Abrir ${longName}`) });
    await open.waitFor();
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const menu = panel.getByRole("button", { name: `Acciones para ${longName}` });
    assert.equal(await menu.evaluate((trigger) => getComputedStyle(trigger).borderTopColor), "rgba(0, 0, 0, 0)");

    // Una copia de la pestaña en otra ventana no autoriza elegir entre las dos.
    await panel.evaluate((url) => chrome.windows.create({ url }), anchor.url);
    await until(() => context.pages().filter((page) => page.url() === anchor.url).length === 2,
      "Falta la segunda ventana con el mismo identificador");
    const linkedId = await panel.evaluate(async (url) =>
      (await chrome.tabs.query({})).find((tab) => tab.url === url).windowId, liveUrl);
    const lastOpened = () => panel.evaluate(async (windowId) => {
      const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
      const id = Object.keys(workspaceWindows).find((id) => workspaceWindows[id] === windowId);
      return (await chrome.storage.local.get("workspaceCatalog")).workspaceCatalog.activity[id].openedAt;
    }, linkedId);
    await open.click();
    const previousOpening = await lastOpened();
    const linkedWindow = panel.getByRole("button", { name: "Ir a la ventana vinculada" });
    await panel.mouse.move(0, 0);
    await linkedWindow.waitFor({ timeout: 3000 });
    assert.deepEqual(await linkedWindow.evaluate((button) => {
      const style = getComputedStyle(button);
      return [style.backgroundColor, style.borderTopColor];
    }), ["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"]);
    await linkedWindow.click();
    await panel.getByRole("dialog", { name: "¿Fusionar las ventanas?" }).waitFor({ state: "hidden" });
    // Chromium sin interfaz informa varias ventanas enfocadas a la vez.
    assert.ok(await lastOpened() > previousOpening);
    assert.ok(await panel.evaluate(async (id) => (await chrome.windows.get(id)).focused, linkedId));
    assert.equal(context.pages().filter((page) => page.url() === anchor.url).length, 2);
    await context.close();
    panel = await launch();
    await until(() => panel.evaluate(async (url) =>
      (await chrome.tabs.query({})).filter((tab) => (tab.pendingUrl || tab.url) === url).length === 2,
    anchor.url), "Chrome no restauró ambas ventanas");
    const recovered = await panel.evaluate(async (name) =>
      (await chrome.runtime.sendMessage({ type: "list" })).result.find((space) => space.name === name), longName);
    assert.equal(recovered.open, false);
    await panel.setViewportSize({ width: 280, height: 600 });
    const shared = url + "?compartida";
    const unique = url + "?otra";
    const windows = await panel.evaluate(async ({ label, shared, unique, liveUrl }) => {
      const anchors = (await chrome.tabs.query({})).filter((tab) => (tab.pendingUrl || tab.url) === label);
      const added = [];
      for (const { windowId } of anchors) {
        added.push(await chrome.tabs.create({ windowId, url: shared, active: false }));
      }
      const original = (await chrome.tabs.query({})).find((tab) => (tab.pendingUrl || tab.url) === liveUrl);
      const other = anchors.find((tab) => tab.windowId !== original.windowId);
      added.push(await chrome.tabs.create({ windowId: other.windowId, url: unique, active: false }));
      const current = (await chrome.windows.getCurrent()).id;
      const incoming = anchors.find((tab) => tab.windowId !== current) ?? other;
      for (const suffix of ["primera", "segunda"]) {
        added.push(await chrome.tabs.create({ windowId: incoming.windowId, pinned: true, active: false,
          index: added.length - 3, url: unique + "#" + suffix }));
      }
      const grouped = await chrome.tabs.create({ windowId: incoming.windowId, url: unique + "#grupo", active: false });
      const groupId = await chrome.tabs.group({ tabIds: [grouped.id], createProperties: { windowId: incoming.windowId } });
      await chrome.tabGroups.update(groupId, { title: "Referencias", color: "blue", collapsed: true });
      added.push(grouped);
      return { ids: anchors.map((tab) => tab.windowId), added };
    }, { label: anchor.url, shared, unique, liveUrl });
    for (const tab of windows.added) await waitForNavigation(panel, tab.id, tab.pendingUrl || tab.url);
    const openRestored = panel.getByRole("button", { name: new RegExp(`Abrir ${longName}`) });
    await openRestored.click();
    const merge = panel.getByRole("dialog", { name: "¿Fusionar las ventanas?" });
    await merge.waitFor({ timeout: 5000 });
    await merge.getByText(/Se cerrará 1 copia/).waitFor({ timeout: 3000 });
    assert.equal(await merge.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    await merge.getByRole("button", { name: "Cancelar" }).click();
    await merge.waitFor({ state: "hidden" });
    const readTabs = () => panel.evaluate(async (ids) =>
      (await chrome.tabs.query({})).filter((tab) => ids.includes(tab.windowId)), windows.ids);
    assert.equal((await readTabs()).filter((tab) => tab.url === shared).length, 2);
    await openRestored.click();
    await merge.waitFor();
    const extra = await panel.evaluate((windowId) => chrome.tabs.create({ windowId, url: "about:blank" }), windows.ids[0]);
    await merge.getByRole("button", { name: "Fusionar ventanas" }).click();
    await merge.getByText(/Las ventanas cambiaron/).waitFor({ timeout: 5000 });
    assert.equal((await readTabs()).filter((tab) => tab.url === shared).length, 2);
    await panel.evaluate((id) => chrome.tabs.remove(id), extra.id);
    await merge.getByRole("button", { name: "Cancelar" }).click();
    await merge.waitFor({ state: "hidden" });
    await openRestored.click();
    await merge.getByRole("button", { name: "Fusionar ventanas" }).click();
    await merge.waitFor({ state: "hidden", timeout: 5000 });
    const merged = await readTabs();
    assert.equal(new Set(merged.map((tab) => tab.windowId)).size, 1);
    for (const expected of [shared, unique, liveUrl, anchor.url]) {
      assert.equal(merged.filter((tab) => tab.url === expected).length, 1, expected);
    }
    assert.ok(merged.some((tab) => tab.id === windows.added[2].id));
    assert.deepEqual(merged.filter((tab) => tab.pinned).map((tab) => tab.url),
      [unique + "#primera", unique + "#segunda"]);
    const grouped = merged.find((tab) => tab.id === windows.added.at(-1).id);
    assert.ok(grouped.groupId >= 0);
    const group = await panel.evaluate((id) => chrome.tabGroups.get(id), grouped.groupId);
    assert.equal(group.title, "Referencias");
    assert.equal(group.color, "blue");
    assert.equal(group.collapsed, true);
  } finally {
    await context?.close();
    website.closeAllConnections();
    await new Promise((done) => website.close(done));
    await rm(profile, { recursive: true, force: true });
  }
});

test("keeps a named workspace tab first among unpinned tabs, updates it on rename, and keeps the user's tabs", { timeout: 45_000 }, async (testContext) => {
  const origin = await startTestWebsite(testContext);
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-pinned-tab-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.goto(new URL("panel.html", worker.url()).href);

    await createNamedSpace(panel, "Trabajo");
    await openSavedSpace(panel, "Trabajo");
    await panel.getByRole("button", { name: /Abrir Trabajo, Abierto, 0 pestañas/ }).waitFor();

    const workspacePage = await until(
      () => context.pages().find((page) => new URL(page.url()).pathname === "/workspace-tab.html"),
      "The workspace tab did not open",
    );
    await workspacePage.getByRole("heading", { name: "Trabajo" }).waitFor();
    assert.equal(await workspacePage.title(), "Trabajo");

    const labelUrl = workspacePage.url();
    const getWorkspaceTabs = () => panel.evaluate(async (url) =>
      (await chrome.tabs.query({})).filter((tab) => (tab.pendingUrl || tab.url) === url), labelUrl);
    const [anchor] = await getWorkspaceTabs();
    assert.equal(anchor.pinned, false);
    assert.equal(anchor.index, 0);

    const otherTab = await panel.evaluate(({ windowId, url }) =>
      chrome.tabs.create({ windowId, url, pinned: true, active: false }),
    { windowId: anchor.windowId, url: `${origin}/work` });
    await waitForNavigation(panel, otherTab.id, `${origin}/work`);
    await panel.evaluate((id) => chrome.tabs.update(id, { pinned: true }), anchor.id);
    await until(async () => (await getWorkspaceTabs()).some((tab) => tab.id === anchor.id && !tab.pinned && tab.index === 1),
      "The workspace tab was not unpinned and returned after the pinned site");

    await panel.getByRole("button", { name: "Acciones para Trabajo" }).click();
    await panel.getByRole("menuitem", { name: "Renombrar" }).click();
    await panel.getByRole("textbox", { name: "Nombre del espacio" }).fill("Trabajo & planificación");
    await panel.getByRole("button", { name: "Guardar nombre" }).click();
    await workspacePage.getByRole("heading", { name: "Trabajo & planificación" }).waitFor();
    assert.equal(await workspacePage.title(), "Trabajo & planificación");

    await panel.evaluate((id) => chrome.tabs.duplicate(id), anchor.id);
    await until(async () => {
      const tabs = await getWorkspaceTabs();
      return tabs.length === 1 && !tabs[0].pinned && tabs[0].index === 1;
    }, "The duplicate workspace tab was not consolidated");
    const [toNavigate] = await getWorkspaceTabs();
    const replacementUrl = `${origin}/from-workspace-tab`;
    await panel.evaluate(({ tabId, url }) => chrome.tabs.update(tabId, { url }),
      { tabId: toNavigate.id, url: replacementUrl });
    const navigated = await waitForNavigation(panel, toNavigate.id, replacementUrl);
    const afterNavigation = await until(async () => {
      const tabs = await getWorkspaceTabs();
      return tabs.length === 1 && tabs[0].id !== toNavigate.id && !tabs[0].pinned && tabs[0].index === 1 && tabs[0];
    }, "Navigating away did not replace the workspace tab");
    assert.equal(navigated.url, replacementUrl);
    assert.equal(navigated.windowId, anchor.windowId);

    await panel.evaluate((id) => chrome.tabs.move(id, { index: 2 }), afterNavigation.id);
    await until(async () => (await getWorkspaceTabs()).some((tab) => tab.id === afterNavigation.id && tab.index === 1),
      "The moved workspace tab was not returned to the first position");

    await panel.evaluate((id) => chrome.tabs.remove(id), afterNavigation.id);
    const replacement = await until(async () => {
      const tabs = await getWorkspaceTabs();
      return tabs.length === 1 && tabs[0].id !== afterNavigation.id && !tabs[0].pinned && tabs[0].index === 1 && tabs[0];
    }, "The closed workspace tab was not replaced");

    const separateUrl = `${origin}/separate`;
    const foreignWindow = await panel.evaluate(async ({ id, url }) => {
      const window = await chrome.windows.create({ url, focused: false });
      await chrome.tabs.move(id, { windowId: window.id, index: 0 });
      return window.id;
    }, { id: replacement.id, url: separateUrl });
    await until(async () => {
      const tabs = await getWorkspaceTabs();
      return tabs.length === 1 && tabs[0].windowId === anchor.windowId && !tabs[0].pinned && tabs[0].index === 1;
    }, "Moving the workspace tab into a foreign window left an orphan or lost the original tab");
    assert.equal(await panel.evaluate(async ({ windowId, url }) =>
      (await chrome.tabs.query({ windowId })).some((tab) => (tab.pendingUrl || tab.url) === url),
    { windowId: foreignWindow, url: separateUrl }), true);

    await createNamedSpace(panel, "Destino");
    await openSavedSpace(panel, "Destino");
    const destination = await until(() => panel.evaluate(async (url) =>
      (await chrome.tabs.query({})).find((tab) => tab.url.startsWith(chrome.runtime.getURL("workspace-tab.html#"))
        && tab.url !== url), labelUrl), "Falta la pestaña de Destino");
    const [source] = await getWorkspaceTabs();
    await panel.evaluate(({ id, windowId }) => chrome.tabs.move(id, { windowId, index: 0 }),
      { id: source.id, windowId: destination.windowId });
    await until(async () => {
      const labels = await getWorkspaceTabs();
      return labels.length === 1 && labels[0].windowId === anchor.windowId && labels[0].index === 1;
    }, "El traslado entre espacios dejó un identificador en la ventana equivocada");
    assert.deepEqual(await panel.evaluate(async (windowId) =>
      (await chrome.tabs.query({ windowId })).map((tab) => tab.url), destination.windowId), [destination.url]);

    await panel.getByRole("button", { name: "Acciones para Trabajo & planificación" }).click();
    await panel.getByRole("menuitem", { name: "Eliminar espacio" }).click();
    await panel.getByRole("dialog").getByText(/Tenés 2 pestañas abiertas/).waitFor();
    await panel.getByRole("dialog").getByRole("button", { name: "Eliminar y cerrar ventana" }).click();
    await panel.getByText("Espacio eliminado.", { exact: true }).waitFor();
    assert.deepEqual(await getWorkspaceTabs(), []);
    assert.equal(await panel.evaluate((id) => chrome.tabs.get(id).then(() => true, () => false), otherTab.id), false);
    assert.equal(await panel.evaluate(async (id) => (await chrome.windows.getAll()).some((window) => window.id === id),
      anchor.windowId), false);

    await createNamedSpace(panel, "Solo encabezado");
    await openSavedSpace(panel, "Solo encabezado");
    await panel.getByRole("button", { name: /Abrir Solo encabezado, Abierto, 0 pestañas/ }).waitFor();
    const emptyWindowId = await until(async () => {
      const emptyPage = await Promise.all(context.pages().filter((page) => page.url().includes("/workspace-tab.html#"))
        .map(async (page) => ({ page, title: await page.title() })));
      const uri = emptyPage.find(({ title }) => title === "Solo encabezado")?.page.url();
      return uri && await panel.evaluate(async (uri) =>
        (await chrome.tabs.query({})).find((tab) => (tab.pendingUrl || tab.url) === uri)?.windowId, uri);
    }, "The empty workspace window did not open");

    await panel.getByRole("button", { name: "Acciones para Solo encabezado" }).click();
    await panel.getByRole("menuitem", { name: "Eliminar espacio" }).click();
    await panel.getByRole("button", { name: /Abrir Solo encabezado/ }).waitFor({ state: "hidden" });
    assert.equal(await panel.getByRole("dialog", { name: "Eliminar espacio" }).count(), 0);
    assert.equal(await panel.evaluate(async (id) => (await chrome.windows.getAll()).some((window) => window.id === id),
      emptyWindowId), false);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("searches, edits and organizes workspaces with the macOS shortcuts", { timeout: 55_000 }, async () => {
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-organization-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium", headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    await context.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.emulateMedia({ reducedMotion: "reduce" });
    await panel.goto(new URL("panel.html", worker.url()).href);
    await panel.evaluate(async () => {
      const make = (name, url) => ({ name, snapshot: { tabs: [{ url, pinned: false, groupIndex: null }], groups: [], activeIndex: 0 } });
      const response = await chrome.runtime.sendMessage({ type: "import", content: JSON.stringify({
        version: 1, workspaces: [
          make("Planificación", "https://docs.example.test/plan"),
          make("Ingeniería", "https://git.example.test/code"),
          make("Archivada", "https://archive.example.test/history"),
          make("Archivada de equipo", "https://archive.example.test/team"),
        ],
      }) });
      if (response.error) throw new Error(response.error);
    });

    const openPlanning = () => panel.getByRole("button", { name: /Abrir Planificación/ });
    await openPlanning().waitFor();
    assert.equal(await openPlanning().getAttribute("aria-keyshortcuts"), "Meta+Enter");
    await openPlanning().press("F2");
    const field = panel.getByRole("textbox", { name: "Nombre del espacio" });
    assert.equal(await field.count(), 0);
    await openPlanning().press("Meta+Enter");
    await field.waitFor();
    const inputBounds = await field.boundingBox();
    const saveBounds = await panel.getByRole("button", { name: "Guardar nombre" }).boundingBox();
    const cancelBounds = await panel.getByRole("button", { name: "Cancelar edición" }).boundingBox();
    assert.equal(inputBounds.height, 32);
    assert.equal(saveBounds.height, inputBounds.height);
    assert.equal(cancelBounds.y, saveBounds.y);
    assert.equal(saveBounds.y, inputBounds.y);
    await field.press("Escape");
    await field.waitFor({ state: "hidden" });

    await panel.keyboard.press("/");
    const search = panel.getByRole("searchbox", { name: "Buscar espacios" });
    assert.equal(await search.evaluate((input) => input === document.activeElement), true);
    const sizes = await search.evaluate((input) => {
      const field = getComputedStyle(input);
      const label = getComputedStyle(input.labels[0]);
      return { field: field.fontSize, label: label.fontSize, labelWeight: Number(label.fontWeight) };
    });
    const headingStyles = (node) => {
      const style = getComputedStyle(node);
      return { size: style.fontSize, weight: Number(style.fontWeight), margin: style.marginBlock };
    };
    const pageHeading = await panel.getByRole("heading", { name: "Tus espacios" }).evaluate(headingStyles);
    const sectionHeading = await panel.getByRole("heading", { name: "General", exact: true }).evaluate(headingStyles);
    assert.equal(sizes.field, "14px");
    assert.equal(sizes.label, "12px");
    assert.deepEqual(pageHeading, { size: "18px", weight: 600, margin: "0px" });
    assert.equal(sectionHeading.size, "14px");
    assert.equal(sectionHeading.margin, "0px");
    assert.ok(sectionHeading.weight > sizes.labelWeight);
    await search.fill("planificacion");
    assert.equal(await panel.locator("mark").textContent(), "Planificación");
    for (const width of [280, 320, 380, 768]) {
      await panel.setViewportSize({ width, height: 800 });
      const create = await panel.getByRole("button", { name: "Nuevo espacio", exact: true }).boundingBox();
      const account = await panel.getByRole("button", { name: "Menú de usuario" }).boundingBox();
      const options = await panel.getByRole("button", { name: "Opciones de Nuevo espacio" }).boundingBox();
      assert.ok(Math.abs(create.y - account.y) <= 1);
      const help = await panel.getByRole("button", { name: "Atajos de teclado" }).boundingBox();
      assert.equal(help.y, account.y);
      assert.equal(help.width, 32);
      assert.equal(account.width, 32);
      assert.ok(help.x + help.width <= account.x);
      assert.equal(await panel.getByRole("button", { name: "Ajustes" }).count(), 0);
      assert.equal(create.y, options.y);
      assert.ok(Math.abs(create.x + create.width - options.x) <= 1);
      assert.ok(options.x + options.width <= help.x);
      if (width >= 320) assert.ok(create.width < width / 2);
      assert.equal(create.height, 32);
      assert.equal(options.width, 32);
      assert.equal(account.height, 32);
      assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await panel.setViewportSize({ width: 320, height: 800 });
    const accountIcon = panel.getByRole("button", { name: "Menú de usuario", exact: true });
    const helpIcon = panel.getByRole("button", { name: "Atajos de teclado", exact: true });
    const sectionIcon = panel.getByRole("button", { name: "Nueva sección", exact: true });
    for (const [button, label] of [[accountIcon, "Menú de usuario"], [helpIcon, "Atajos de teclado"], [sectionIcon, "Nueva sección"]]) {
      assert.equal((await button.innerText()).trim(), "");
      assert.equal((await button.boundingBox()).width, 32);
      await button.hover();
      const tooltip = panel.getByRole("tooltip").filter({ hasText: label });
      await tooltip.waitFor();
      await tooltip.locator('[data-slot="tooltip-arrow"]').waitFor();
      assert.ok((await tooltip.boundingBox()).height <= 30);
    }
    await panel.getByRole("heading", { name: "Tus espacios" }).hover();
    const creationOptions = panel.getByRole("button", { name: "Opciones de Nuevo espacio", exact: true });
    const primaryAction = panel.getByRole("button", { name: "Nuevo espacio", exact: true });
    const buttonStyles = await primaryAction.evaluate(async (button) => {
      await document.fonts.ready;
      const style = getComputedStyle(button);
      return {
        family: style.fontFamily.split(",")[0],
        size: style.fontSize,
        lineHeight: style.lineHeight,
        padding: style.paddingInline,
        gap: style.columnGap,
        loaded: document.fonts.check('500 14px Inter'),
      };
    });
    assert.deepEqual(buttonStyles, {
      family: "Inter", size: "14px", lineHeight: "21px", padding: "10px", gap: "6px", loaded: true,
    });
    const splitRadius = await creationOptions.evaluate((trigger) => {
      const group = trigger.parentElement;
      const style = getComputedStyle(group);
      const probe = document.createElement("span");
      probe.style.borderRadius = "var(--reui-radius)";
      group.append(probe);
      const tokenRadius = getComputedStyle(probe).borderTopRightRadius;
      probe.remove();
      return { actual: style.borderTopRightRadius, token: tokenRadius };
    });
    assert.deepEqual(splitRadius, { actual: "10px", token: "10px" });
    await creationOptions.press("Enter");
    await panel.getByRole("menuitem", { name: "Crear con esta ventana" }).waitFor();
    await panel.keyboard.press("Escape");
    await panel.getByRole("menu").waitFor({ state: "hidden" });
    await openSettings(panel);
    await panel.getByRole("button", { name: "Copia de seguridad" }).waitFor();
    const back = await panel.getByRole("button", { name: "Volver a los espacios" }).boundingBox();
    const settingsTitle = await panel.getByRole("heading", { name: "Ajustes" }).boundingBox();
    assert.ok(back.y + back.height < settingsTitle.y, "Ajustes debe quedar debajo de Volver");
    assert.equal(back.height, 28);
    await panel.getByRole("button", { name: "Copia de seguridad" }).click();
    const exportBackup = panel.getByRole("button", { name: "Exportar", exact: true });
    const importBackup = panel.getByRole("button", { name: "Importar copia", exact: true });
    const actionSize = (button) => ({ height: button.getBoundingClientRect().height, font: getComputedStyle(button).fontSize });
    assert.deepEqual(await exportBackup.evaluate(actionSize), { height: 28, font: "12.8px" });
    assert.deepEqual(await importBackup.evaluate(actionSize), { height: 28, font: "12.8px" });
    assert.equal((await exportBackup.locator("svg").boundingBox()).width, 14);
    assert.equal(await search.isVisible(), false);
    await closeSettings(panel);
    await until(() => accountIcon.evaluate((button) => document.activeElement === button), "Faltó devolver el foco al avatar");
    assert.equal(await search.inputValue(), "planificacion");
    assert.equal(await panel.getByRole("button", { name: /Abrir Ingeniería/ }).count(), 0);
    await search.fill("ingenieria git.example");
    assert.deepEqual(await panel.locator("mark").allTextContents(), ["Ingeniería", "git.example"]);
    const result = panel.getByRole("button", { name: /Abrir Ingeniería,/ });
    const resultStatus = result.locator(".workspace-status");
    assert.equal(await resultStatus.count(), 0, "Un espacio guardado no lleva marca");
    await search.press("Enter");
    await panel.getByRole("button", { name: /Abrir Ingeniería, Abierto/ }).waitFor();
    for (const width of [320, 350, 768]) {
      await panel.setViewportSize({ width, height: 800 });
      const bounds = await Promise.all([
        result, resultStatus,
        panel.getByRole("button", { name: /^Ver pestañas de Ingeniería,/ }),
        panel.getByRole("button", { name: "Acciones para Ingeniería" }),
      ].map((element) => element.boundingBox()));
      const centers = bounds.map(({ y, height }) => y + height / 2);
      assert.ok(Math.max(...centers) - Math.min(...centers) <= 1,
        `Centros verticales con dominio a ${width}px: ${centers.join(", ")}`);
    }
    await panel.setViewportSize({ width: 320, height: 800 });

    await search.fill("");
    const filter = panel.getByRole("button", { name: /Filtrar por estado/ });
    await filter.click();
    await panel.getByRole("menuitemcheckbox", { name: "Abiertos", exact: true }).click();
    assert.equal(await openPlanning().count(), 0);
    await filter.click();
    assert.equal(await panel.getByRole("menuitemcheckbox", { name: "Abiertos" }).getAttribute("aria-checked"), "true");
    await panel.getByRole("menuitemcheckbox", { name: "Guardados", exact: true }).click();
    assert.equal(await panel.getByRole("button", { name: /Abrir Ingeniería/ }).count(), 0);
    await filter.click();
    await panel.getByRole("menuitemcheckbox", { name: "Todos", exact: true }).click();

    const normalWindows = () => panel.evaluate(async () =>
      (await chrome.windows.getAll({ windowTypes: ["normal"] })).map((window) => window.id).sort());
    const beforeCreation = await normalWindows();
    await startNewSpace(panel);
    await field.waitFor();
    assert.equal(await field.inputValue(), "Espacio 1");
    assert.deepEqual(await field.evaluate((input) => ({
      focused: input === document.activeElement, start: input.selectionStart, end: input.selectionEnd,
    })), { focused: true, start: 0, end: "Espacio 1".length });
    assert.deepEqual(await normalWindows(), beforeCreation);
    const saved = panel.getByRole("button", { name: "Abrir Espacio 1, Guardado, 0 pestañas", exact: true });
    const storedWorkspaces = () => panel.evaluate(async () => (await chrome.storage.local.get("workspaces")).workspaces.length);
    const beforeCancel = await storedWorkspaces();
    await field.fill("Borrador que no se guarda");
    await panel.getByRole("button", { name: "Acciones para Planificación" }).click();
    await field.waitFor({ state: "detached" });
    assert.equal(await panel.getByRole("menuitem", { name: "Renombrar", exact: true }).isEnabled(), true);
    await panel.keyboard.press("Escape");
    await panel.getByRole("menu").waitFor({ state: "detached" });
    assert.equal(await storedWorkspaces(), beforeCancel);
    await startNewSpace(panel);
    await panel.getByRole("button", { name: "Cancelar creación" }).click();
    await field.waitFor({ state: "detached" });
    const create = panel.getByRole("button", { name: "Nuevo espacio", exact: true });
    await until(() => create.evaluate((button) => document.activeElement === button),
      "Cancelar la creación debe devolver el foco a Nuevo espacio");
    assert.equal(await saved.count(), 0);
    assert.equal(await storedWorkspaces(), beforeCancel);
    assert.deepEqual(await normalWindows(), beforeCreation);
    await startNewSpace(panel);
    await field.waitFor();
    assert.equal(await field.inputValue(), "Espacio 1");
    await field.press("Enter");
    await saved.waitFor();
    const staleDraft = await panel.evaluate(() =>
      chrome.runtime.sendMessage({ type: "create", suggestedName: "Espacio 1", capture: false }));
    assert.match(staleDraft.error, /Cambió el nombre sugerido/);
    assert.equal(await storedWorkspaces(), beforeCancel + 1);
    assert.deepEqual(await normalWindows(), beforeCreation);
    await startNewSpace(panel);
    await field.waitFor();
    assert.equal(await field.inputValue(), "Espacio 2");
    await field.press("Escape");
    assert.equal(await storedWorkspaces(), beforeCancel + 1);
    await openPlanning().locator("[data-workspace-name]").dblclick();
    await field.waitFor();
    assert.equal(await field.inputValue(), "Planificación");
    await field.press("Escape");
    await openPlanning().locator("[data-workspace-name]").click();
    const planningOpen = panel.getByRole("button", { name: /Abrir Planificación, Abierto/ });
    await planningOpen.waitFor();
    const nameRect = await planningOpen.locator("[data-workspace-name]").boundingBox();
    const status = planningOpen.locator(".workspace-status");
    assert.equal(await status.getAttribute("title"), "Abierto");
    assert.equal(await status.textContent(), "");
    const statusRect = await status.boundingBox();
    const tabsRect = await panel.getByRole("button", { name: /^Ver pestañas de Planificación,/ }).boundingBox();
    assert.ok(statusRect.x >= nameRect.x + nameRect.width);
    assert.ok(tabsRect.x >= statusRect.x + statusRect.width);
    assert.ok(Math.abs(statusRect.y + statusRect.height / 2 - nameRect.y - nameRect.height / 2) <= 2);
    assert.ok(Math.abs(tabsRect.y + tabsRect.height / 2 - nameRect.y - nameRect.height / 2) <= 2);
    assert.ok((await planningOpen.boundingBox()).height <= 36);
    const detailsMenu = panel.getByRole("button", { name: "Acciones para Planificación" });
    const planningRow = panel.locator(".workspace-row").filter({ hasText: "Planificación" });
    const originalHeight = (await planningRow.boundingBox()).height;
    const background = (element) => element.evaluate((node) => getComputedStyle(node).backgroundColor);
    const transparent = "rgba(0, 0, 0, 0)";
    await panel.emulateMedia({ reducedMotion: "no-preference" });
    await planningOpen.hover();
    assert.notEqual(await background(planningRow), transparent);
    assert.equal(await background(planningOpen), transparent);
    await panel.getByRole("heading", { name: "Tus espacios" }).hover();
    assert.equal(await background(planningRow), transparent);
    assert.equal(await background(planningOpen), transparent);
    await panel.emulateMedia({ reducedMotion: "reduce" });
    const actionsHint = panel.getByRole("tooltip").filter({ hasText: "Acciones" });
    await detailsMenu.click();
    await panel.getByRole("menuitem", { name: "Más detalles" }).waitFor();
    await panel.mouse.move(1, 1);
    await panel.keyboard.press("Escape");
    await until(() => detailsMenu.evaluate((button) => document.activeElement === button),
      "Cerrar el menú debe devolver el foco al botón");
    assert.equal(await actionsHint.count(), 0);
    await panel.keyboard.press("Shift+Tab");
    await panel.keyboard.press("Tab");
    await actionsHint.waitFor({ timeout: 2000 });
    await panel.keyboard.press("Escape");
    await actionsHint.waitFor({ state: "hidden" });
    await detailsMenu.hover();
    await actionsHint.waitFor();
    const menuBackground = await detailsMenu.evaluate((trigger) => getComputedStyle(trigger).backgroundColor);
    assert.equal(menuBackground, "rgba(0, 0, 0, 0)");
    assert.equal(await planningRow.locator("time").count(), 0);
    await detailsMenu.click();
    await panel.getByRole("menuitem", { name: "Más detalles" }).click();
    const detailsDialog = panel.getByRole("dialog", { name: "Detalles del espacio" });
    await detailsDialog.getByText("Planificación", { exact: true }).waitFor();
    assert.equal((await planningRow.boundingBox()).height, originalHeight);
    assert.equal(await planningRow.locator("time").count(), 0);
    const dates = detailsDialog.locator("time");
    await dates.nth(1).waitFor();
    const firstDate = await dates.first().boundingBox();
    const secondDate = await dates.last().boundingBox();
    assert.ok(firstDate.y < secondDate.y && Math.abs(firstDate.x - secondDate.x) <= 1);
    await panel.keyboard.press("Escape");
    await detailsDialog.waitFor({ state: "hidden" });
    await until(() => detailsMenu.evaluate((button) => document.activeElement === button),
      "Cerrar los detalles debe devolver el foco a las acciones del espacio");
    assert.equal(await actionsHint.count(), 0);

    await panel.getByRole("button", { name: "Acciones para Espacio 1" }).click();
    await panel.getByRole("menuitem", { name: "Más detalles" }).click();
    await detailsDialog.getByText("Creación", { exact: true }).waitFor();
    await detailsDialog.getByRole("button", { name: "Cerrar detalles" }).click();
    await detailsDialog.waitFor({ state: "hidden" });

    for (const name of ["Equipo", "Archivo"]) {
      await panel.getByRole("button", { name: "Nueva sección" }).click();
      const sectionName = panel.getByRole("textbox", { name: "Nombre de la sección" });
      await sectionName.fill(name);
      await sectionName.press("Enter");
      await panel.getByRole("heading", { name, exact: true }).waitFor();
    }

    await panel.getByRole("heading", { name: "Equipo", exact: true }).dblclick();
    const renameSection = panel.getByRole("textbox", { name: "Nombre de la sección" });
    await renameSection.fill("Producto");
    await renameSection.press("Enter");
    const product = panel.getByRole("region", { name: "Producto", exact: true });
    await product.waitFor();
    const productName = product.getByRole("button", { name: "Producto", exact: true });
    await until(() => productName.evaluate((button) => document.activeElement === button),
      "El encabezado renombrado debe recuperar el foco");
    assert.equal(await productName.locator("svg").count(), 1);
    await panel.getByRole("button", { name: "Acciones para Ingeniería" }).click();
    const moveTo = panel.getByRole("menuitem", { name: "Mover a", exact: true });
    await moveTo.click();
    const sectionSearch = panel.getByRole("searchbox", { name: "Buscar sección" });
    await sectionSearch.waitFor({ timeout: 3000 });
    assert.equal(await panel.getByRole("menuitem", { name: "General", exact: true }).count(), 0);
    await sectionSearch.fill("inexistente");
    await panel.getByText("Sin coincidencias", { exact: true }).waitFor();
    await sectionSearch.press("Escape");
    await sectionSearch.waitFor({ state: "hidden", timeout: 3000 });
    await moveTo.press("ArrowRight");
    await sectionSearch.waitFor();
    await panel.getByRole("menuitem", { name: "Archivo", exact: true }).hover();
    await panel.keyboard.type("prod");
    assert.equal(await sectionSearch.inputValue(), "prod");
    await panel.keyboard.press("ArrowDown");
    await until(() => panel.getByRole("menuitem", { name: "Producto", exact: true })
      .evaluate((item) => item === document.activeElement), "Falta enfocar el primer destino");
    await panel.keyboard.press("ArrowUp");
    assert.ok(await sectionSearch.evaluate((input) => input === document.activeElement));
    assert.equal(await sectionSearch.inputValue(), "prod");
    assert.equal(await panel.getByRole("menuitem", { name: "Archivo", exact: true }).count(), 0);
    await panel.getByRole("menuitem", { name: "Producto", exact: true }).click();
    await product.getByRole("button", { name: /Abrir Ingeniería/ }).waitFor();

    const sort = panel.getByRole("button", { name: "Ordenar espacios de Producto" });
    assert.equal(await sort.innerText(), "");
    assert.equal(await sort.locator("svg").count(), 1);
    const sortingStyles = await sort.evaluate((button) => {
      const style = getComputedStyle(button);
      return [style.backgroundColor, style.borderTopColor, style.boxShadow];
    });
    assert.deepEqual(sortingStyles, ["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", "none"]);
    await panel.getByRole("menu").waitFor({ state: "detached" });
    await panel.getByRole("button", { name: "Acciones de sección Producto" }).press("Shift+Tab");
    await panel.getByRole("tooltip").filter({ hasText: "Ordenar" }).waitFor();
    await sort.press("Enter");
    await panel.getByRole("menuitem", { name: "Última modificación" }).click();
    await panel.getByRole("button", { name: "Acciones de sección Producto" }).click();
    const dissolve = panel.getByRole("menuitem", { name: "Disolver sección" });
    assert.equal(await dissolve.getAttribute("data-tone"), "danger");
    assert.equal(await dissolve.locator("svg").count(), 1);
    assert.equal(await panel.getByRole("menu").getByRole("separator").count(), 1);
    await panel.keyboard.press("Escape");

    await panel.evaluate(async () => {
      const { workspaces, workspaceCatalog } = await chrome.storage.local.get(["workspaces", "workspaceCatalog"]);
      for (const workspace of workspaces.filter((entry) => entry.name.startsWith("Archivada"))) {
        workspaceCatalog.activity[workspace.id] = { updatedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 };
      }
      await chrome.storage.local.set({ workspaceCatalog });
    });
    const inactive = panel.getByRole("region", { name: "Sin actividad", exact: true });
    await inactive.getByRole("button", { name: /Sin cambios en 30 días/ }).waitFor();
    await search.fill("Archivada");
    await inactive.getByRole("button", { name: /Abrir Archivada,/ }).waitFor();
    await search.fill("Archivada de equipo");
    await inactive.getByRole("button", { name: /Abrir Archivada de equipo,/ }).waitFor();
    assert.equal(await inactive.getByRole("button", { name: /Sin cambios en 30 días/ }).getAttribute("aria-expanded"), "true");
    await search.fill("");

    const archive = panel.getByRole("region", { name: "Archivo", exact: true });
    await product.getByRole("button", { name: /Abrir Ingeniería/ }).locator("[data-workspace-name]")
      .dragTo(archive.getByRole("heading", { name: "Archivo", exact: true }));
    await archive.getByRole("button", { name: /Abrir Ingeniería/ }).waitFor();
    await archive.getByRole("button", { name: "Archivo", exact: true }).dragTo(
      product.getByRole("heading", { name: "Producto", exact: true }),
      { targetPosition: { x: 10, y: 3 } });
    await panel.waitForFunction(async () => {
      const { workspaceCatalog } = await chrome.storage.local.get("workspaceCatalog");
      return workspaceCatalog.sections.map((section) => section.name).join(",") === "Archivo,Producto";
    });
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("guarda ediciones al salir, descarta altas y permite buscar y recorrer destinos", { timeout: 35_000 }, async (testContext) => {
  const origin = await startTestWebsite(testContext);
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-navigation-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium", headless: true, viewport: { width: 320, height: 740 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    panel.setDefaultTimeout(5000);
    await panel.goto(new URL("panel.html", worker.url()).href);
    await createNamedSpace(panel, "Uno");
    const search = panel.getByRole("searchbox", { name: "Buscar espacios" });
    const field = panel.getByRole("textbox", { name: "Nombre del espacio" });
    const first = panel.getByRole("button", { name: /^Abrir Uno,/ });
    await first.press("F2");
    await field.fill("  Música  ");
    await search.click();
    const music = panel.getByRole("button", { name: /^Abrir Música,/ });
    await music.waitFor();
    const focused = (locator) => locator.evaluate((element) => document.activeElement === element);
    assert.ok(await focused(search));
    for (const name of ["   ", "Descartar"]) {
      await music.press("F2");
      await field.fill(name);
      if (name.trim()) await panel.getByRole("button", { name: "Cancelar edición" }).click();
      else await panel.getByRole("heading", { name: "Tus espacios" }).click();
      await music.waitFor();
    }
    await startNewSpace(panel, true);
    await field.fill("Sin confirmar");
    await search.click();
    await field.waitFor({ state: "detached" });
    assert.ok(await focused(search));
    assert.equal(await panel.getByRole("button", { name: /^Abrir / }).count(), 1);
    await search.fill("musica");
    await panel.getByRole("button", { name: /Filtrar por estado/ }).click();
    await panel.getByRole("menuitemcheckbox", { name: "Abiertos" }).click();
    await panel.getByRole("button", { name: "Quitar filtro: Abiertos" }).click();
    await music.waitFor();
    assert.equal(await search.inputValue(), "musica");
    await search.fill("L".repeat(80));
    await panel.getByRole("button", { name: /^Crear «/ }).waitFor();
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth), 320);
    await search.fill("Lectura");
    await panel.getByRole("button", { name: "Crear «Lectura»" }).click();
    assert.equal(await field.inputValue(), "Lectura");
    await field.press("Enter");
    const reading = panel.getByRole("button", { name: /^Abrir Lectura,/ });
    await reading.waitFor();
    await search.press("ArrowDown");
    const rows = panel.getByRole("button", { name: /^Abrir / });
    assert.ok(await focused(rows.first()));
    await panel.keyboard.press("ArrowDown");
    assert.ok(await focused(rows.last()));
    await panel.keyboard.press("ArrowUp");
    assert.ok(await focused(rows.first()));
    await panel.keyboard.press("Escape");
    assert.ok(await focused(search));
    await panel.getByRole("button", { name: "Nueva sección" }).click();
    const section = panel.getByRole("textbox", { name: "Nombre de la sección" });
    await section.fill("Notas");
    await section.press("Enter");
    await panel.getByRole("heading", { name: "Notas" }).dblclick();
    await section.fill("Ideas");
    await search.click();
    await panel.getByRole("heading", { name: "Ideas" }).waitFor();
    assert.ok(await focused(search));
    const shortcuts = panel.getByRole("button", { name: "Atajos de teclado" });
    await shortcuts.click();
    await panel.getByText("F2", { exact: true }).waitFor();
    const keys = panel.getByRole("dialog").locator("kbd");
    assert.deepEqual(await keys.allTextContents(), ["/", "↑", "↓", "Espacio", "Enter", "F2", "Esc"]);
    assert.ok(await keys.evaluateAll((keys) => keys.every((key) => {
      const style = getComputedStyle(key);
      return parseFloat(style.borderBottomWidth) > 0 && parseFloat(style.borderRadius) > 0;
    })));
    await panel.keyboard.press("Escape");
    await until(() => focused(shortcuts), "Faltó devolver el foco a Atajos de teclado");
    await search.waitFor();
    const tabUrl = `${origin}/lectura`;
    const source = await panel.evaluate((url) => chrome.tabs.create({ active: false, url }), tabUrl);
    await waitForNavigation(panel, source.id, tabUrl);
    await panel.evaluate(({ windowId, tabId }) =>
      chrome.storage.session.set({ [`moveTabRequest:${windowId}`]: { tabIds: [tabId] } }),
    { windowId: source.windowId, tabId: source.id });
    const destination = panel.getByRole("searchbox", { name: "Buscar destino" });
    await destination.fill("musica");
    const dialog = panel.getByRole("dialog");
    await dialog.getByRole("button", { name: "Música" }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Lectura" }).count(), 0);
    await destination.press("Escape");
    await dialog.getByRole("button", { name: "Lectura" }).waitFor();
    await destination.fill("lectura");
    await dialog.getByRole("button", { name: "Música" }).waitFor({ state: "hidden" });
    await destination.press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await panel.getByRole("button", { name: /Abrir Lectura, Abierto/ }).waitFor();
    const moved = await panel.evaluate((id) => chrome.tabs.get(id), source.id);
    assert.notEqual(moved.windowId, source.windowId);
    assert.equal(moved.url, tabUrl);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("una fusión interrumpida conserva el grupo de las pestañas que ya llegaron", async (testContext) => {
  const origin = await startTestWebsite(testContext);
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.goto(new URL("panel.html", worker.url()).href);
    const result = await panel.evaluate(async (origin) => {
      const { planWindowMerge, mergeWorkspaceWindows } = await import("./workspace-merge.js");
      const id = crypto.randomUUID();
      const label = chrome.runtime.getURL("workspace-tab.html#" + id);
      const target = await chrome.windows.create({ url: label });
      const source = await chrome.windows.create({ url: label });
      const first = await chrome.tabs.create({ windowId: source.id, url: origin + "/grupo", active: false });
      const groupId = await chrome.tabs.group({ tabIds: [first.id], createProperties: { windowId: source.id } });
      await chrome.tabGroups.update(groupId, { title: "Clientes", color: "green", collapsed: true });
      const last = await chrome.tabs.create({ windowId: source.id, url: origin + "/inicial", active: false });
      const plan = await planWindowMerge(id, {}, target.id);
      await chrome.tabs.update(last.id, { url: origin + "/cambio" });
      const message = await mergeWorkspaceWindows(plan).then(() => null, (error) => error.message);
      const moved = await chrome.tabs.get(first.id);
      const remaining = await chrome.tabs.get(last.id);
      const group = moved.groupId < 0 ? null : await chrome.tabGroups.get(moved.groupId);
      return { message, moved: moved.windowId === target.id, remaining: remaining.windowId === source.id,
        group: group && { title: group.title, color: group.color, collapsed: group.collapsed } };
    }, origin);
    assert.match(result.message, /La fusión se interrumpió/);
    assert.ok(result.moved && result.remaining);
    assert.deepEqual(result.group, { title: "Clientes", color: "green", collapsed: true });
  } finally {
    await context.close();
  }
});

test("al iniciar Chrome sin restauración reabre solo los espacios que quedaron abiertos", { timeout: 35000 }, async (testContext) => {
  const origin = await startTestWebsite(testContext);
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-startup-"));
  let context;
  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium", headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.goto(new URL("panel.html", worker.url()).href);
    return panel;
  }
  try {
    let panel = await launch();
    for (const name of ["Cerrado", "Abierto", "Vacío", "Recuperado", "Ambiguo", "Gemelo"]) {
      await createNamedSpace(panel, name);
      await openSavedSpace(panel, name);
      await panel.getByRole("button", { name: new RegExp("^Abrir " + name + ", Abierto") }).waitFor();
    }
    const url = origin + "/pendiente";
    await panel.evaluate(async (url) => {
      const { workspaces } = await chrome.storage.local.get("workspaces");
      const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
      const byName = (name) => workspaceWindows[workspaces.find((space) => space.name === name).id];
      await chrome.windows.remove(byName("Cerrado"));
      await chrome.tabs.create({ windowId: byName("Ambiguo"), url: url + "?doble" });
      await chrome.tabs.create({ windowId: byName("Abierto"), url });
      await chrome.tabs.create({ windowId: byName("Gemelo"), url: url + "?viva" });
      await chrome.tabs.create({ windowId: byName("Recuperado"), url: url + "?viva" });
    }, url);
    await panel.getByRole("button", { name: /Abrir Abierto, Abierto, 1 pestaña/ }).waitFor();
    await panel.getByRole("button", { name: /Abrir Cerrado, Guardado/ }).waitFor();
    await panel.getByRole("button", { name: /Abrir Recuperado, Abierto, 1 pestaña/ }).waitFor();
    await panel.getByRole("button", { name: /Abrir Ambiguo, Abierto, 1 pestaña/ }).waitFor();
    await context.close();
    panel = await launch();
    const existing = await panel.evaluate(async (url) => {
      const { workspaces } = await chrome.storage.local.get("workspaces");
      const twin = workspaces.find((space) => space.name === "Gemelo");
      await chrome.windows.create({
        url: [chrome.runtime.getURL("workspace-tab.html#" + twin.id), url + "?viva"], focused: false,
      });
      for (let index = 0; index < 2; index++) {
        await chrome.windows.create({ url: url + "?doble", focused: false });
      }
      const window = await chrome.windows.create({ url: url + "?viva", focused: false });
      return window.id;
    }, url);
    const list = () => panel.evaluate(async () => (await chrome.runtime.sendMessage({ type: "list" })).result);
    await until(async () => (await list()).filter((space) => space.open).length === 4, "Faltan espacios tras el reinicio");
    assert.deepEqual((await list()).filter((space) => space.open).map((space) => space.name).sort(), ["Abierto", "Gemelo", "Recuperado", "Vacío"]);
    const recovered = (await list()).find((space) => space.name === "Recuperado");
    const linkedId = await panel.evaluate(async (id) =>
      (await chrome.storage.session.get("workspaceWindows")).workspaceWindows[id], recovered.id);
    assert.equal(linkedId, existing);
    assert.equal(context.pages().filter((page) => page.url() === url + "?doble").length, 2);
    await until(() => context.pages().some((page) => page.url() === url), "No volvió la página de trabajo");
    assert.equal(context.pages().filter((page) => page.url() === url).length, 1);
    assert.equal(await panel.evaluate(async () =>
      (await chrome.tabs.query({ url: chrome.runtime.getURL("workspace-tab.html*") })).length), 4);
    const late = await panel.evaluate(async (url) => {
      const { workspaces } = await chrome.storage.local.get("workspaces");
      const space = workspaces.find((entry) => entry.name === "Abierto");
      const label = chrome.runtime.getURL("workspace-tab.html#" + space.id);
      const window = await chrome.windows.create({ url: [label, url], focused: false });
      return { id: space.id, windowId: window.id };
    }, url);
    await until(() => panel.evaluate(async ({ id, windowId }) => {
      const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
      return workspaceWindows[id] === windowId;
    }, late), "La ventana restaurada tarde no recuperó el vínculo");
    await until(() => context.pages().filter((page) => page.url() === url).length === 1,
      "La copia automática permaneció abierta");
    // Una copia automática que ya se modificó necesita confirmación, aunque llegue una ventana idéntica.
    const modified = await panel.evaluate(async (url) => {
      const { workspaces } = await chrome.storage.local.get("workspaces");
      const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
      const { id } = workspaces.find((space) => space.name === "Vacío");
      const tab = await chrome.tabs.create({ windowId: workspaceWindows[id], url, active: false });
      const label = chrome.runtime.getURL("workspace-tab.html#" + id);
      const other = await chrome.windows.create({ url: [label, url], focused: false });
      return { id, windowId: tab.windowId, tabId: tab.id, otherId: other.id };
    }, url + "?edicion");
    await waitForNavigation(panel, modified.tabId, url + "?edicion");
    await until(() => panel.evaluate(async ({ id }) =>
      (await chrome.runtime.sendMessage({ type: "open", id })).result.recovery?.merge, modified),
    "La copia modificada debe ofrecer fusión manual");
    assert.equal(await panel.evaluate(async (id) => (await chrome.tabs.get(id)).windowId, modified.tabId), modified.windowId);
    await panel.evaluate((id) => chrome.windows.remove(id), modified.otherId);
    // Una coincidencia ambigua no debe convertirse en una reapertura en la sesión siguiente.
    await context.close();
    panel = await launch();
    await until(async () => (await list()).filter((space) => space.open).length >= 4, "No se recuperó la segunda sesión");
    assert.deepEqual((await list()).filter((space) => space.open).map((space) => space.name).sort(), ["Abierto", "Gemelo", "Recuperado", "Vacío"]);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("el avatar recupera el enlace al reiniciar Chrome, tolera un fallo de red y se borra al desconectar", async (testContext) => {
  const folder = await mkdtemp(resolve(tmpdir(), "next-desk-avatar-"));
  const installation = resolve(folder, "extension");
  const profile = resolve(folder, "profile");
  let context;
  testContext.after(async () => {
    await context?.close();
    await rm(folder, { recursive: true, force: true });
  });
  await cp(extension, installation, { recursive: true });
  await writeManifest(installation, "test.apps.googleusercontent.com");
  const photoLink = "https://lh3.googleusercontent.com/avatar";
  let offline = false;
  async function openPanel() {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium", headless: true, viewport: { width: 320, height: 640 },
      args: ["--disable-extensions-except=" + installation, "--load-extension=" + installation],
    });
    context.setDefaultTimeout(5000);
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.route(photoLink, (route) => offline ? route.abort() : route.fulfill({
      contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
    }));
    await panel.goto(new URL("panel.html", worker.url()).href);
    return panel;
  }
  const first = await openPanel();
  await first.evaluate((photoLink) => chrome.storage.local.set({
    driveSync: { enabled: true, account: { id: "example", email: "ana@example.com", photoLink } },
  }), photoLink);
  await first.locator("header img").waitFor();
  await context.close();
  const panel = await openPanel();
  const account = panel.getByRole("button", { name: "Menú de usuario" });
  const image = account.locator("img");
  await image.waitFor();
  assert.equal(await image.getAttribute("src"), photoLink);
  await image.evaluate((element) => element.decode());
  offline = true;
  await panel.reload();
  await account.getByText("A", { exact: true }).waitFor();
  offline = false;
  await panel.evaluate(() => window.dispatchEvent(new Event("online")));
  await image.waitFor();
  await account.click();
  await panel.getByRole("button", { name: "Desconectar" }).click();
  await panel.getByRole("button", { name: "Conectar Google Drive" }).waitFor();
  assert.equal(await panel.evaluate(async () => (await chrome.storage.local.get("driveSync")).driveSync.account.photoLink), undefined);
  await panel.keyboard.press("Escape");
  await account.locator("svg").waitFor();
  assert.equal(await image.count(), 0);
});
