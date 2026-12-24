import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { CATALOG_ACTION, GENERAL_SECTION, INACTIVE_SECTION } from "../extension/workspace-catalog.js";
import { MESSAGE, NAME_LIMIT } from "../extension/workspace-model.js";
import { writeManifest } from "../scripts/manifest.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const extension = resolve(import.meta.dirname, "../extension");
const RELEASE_040 = "08004ec9d786341acd0452240b594c565a89dd5a";

async function openPanel(testContext, installation = extension) {
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-sections-"));
  let context;
  testContext.after(async () => {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  });
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, viewport: { width: 320, height: 720 },
    args: ["--disable-extensions-except=" + installation, "--load-extension=" + installation],
  });
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  await page.goto(new URL("panel.html", worker.url()).href);
  const section = (name) => page.getByRole("region", { name, exact: true });
  const button = (name, scope = page) => scope.getByRole("button", { name, exact: typeof name === "string" });
  const draft = page.getByRole("textbox", { name: "Nombre del espacio" });
  const sectionName = page.getByRole("textbox", { name: "Nombre de la sección" });
  const search = page.getByRole("searchbox", { name: "Buscar espacios" });
  const readState = () => page.evaluate(async () => ({
    ...await chrome.storage.local.get(["workspaces", "workspaceCatalog", "defaultWorkspaceNumber"]),
    ...await chrome.storage.session.get("workspaceWindows"),
  }));
  const createSection = async (name) => {
    await button("Nueva sección").click();
    await sectionName.fill(name);
    await sectionName.press("Enter");
    await section(name).waitFor();
  };
  const confirmName = async (name) => {
    await draft.fill(name);
    await draft.press("Enter");
    await draft.waitFor({ state: "detached" });
  };
  return { context, page, section, button, draft, sectionName, search, readState, createSection, confirmName };
}

const focused = (locator) => locator.evaluate((element) => element === document.activeElement);

/** Registra lo que muestra el primer cuadro del clic sin fijar un límite de tiempo para el equipo de CI. */
async function clickSectionName(toggle, name) {
  await toggle.evaluate((control) => {
    window.firstSectionFrame = new Promise((resolve) => {
      control.addEventListener("click", () => {
        requestAnimationFrame(() => resolve(control.getAttribute("aria-expanded")));
      }, { once: true });
    });
  });
  await toggle.getByText(name, { exact: true }).click();
  return toggle.evaluate(() => window.firstSectionFrame);
}

for (const [version, revision] of [
  ["0.4.0", RELEASE_040],
  ["0.5.2 con General fija", "91fec2e4531d1c88d581d020b311b99cde919092"],
]) test(`un panel actualizado permite recargar el fondo de ${version} y plegar General sin perder espacios`, async (testContext) => {
  // Usamos el proceso de fondo publicado para comprobar la incompatibilidad con mensajes reales.
  if (spawnSync("git", ["cat-file", "-e", revision]).status !== 0 &&
      execFileSync("git", ["rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).trim() === "true") {
    return testContext.skip(`El clon superficial no incluye la versión ${version}`);
  }
  const root = await mkdtemp(resolve(tmpdir(), "next-desk-update-"));
  testContext.after(() => rm(root, { recursive: true, force: true }));
  const installation = resolve(root, "extension");
  const archive = execFileSync("git", ["archive", revision, "extension", "manifest.template.json"]);
  execFileSync("tar", ["-xf", "-", "-C", root], { input: archive });
  await cp(resolve(root, "manifest.template.json"), resolve(installation, "manifest.json"));
  const { context, page, button, readState, confirmName } = await openPanel(testContext, installation);
  const panelUrl = page.url();
  await button("Nuevo espacio").click();
  await confirmName("Estudio Sur");
  await button(/^Abrir Estudio Sur,/).waitFor();
  const before = await readState();

  // Al actualizar la carpeta con Chrome abierto, el panel y el fondo pueden quedar desfasados.
  await cp(extension, installation, {
    recursive: true, filter: (source) => source !== resolve(extension, "manifest.json"),
  });
  await writeManifest(installation);
  await page.reload();
  await page.getByRole("heading", { level: 1, name: "Terminá de actualizar Next Desk" }).waitFor();
  const reload = button("Recargar extensión");
  await reload.waitFor();
  assert.equal(await button("General").count(), 0);
  assert.deepEqual((await readState()).workspaces, before.workspaces);

  // Chrome solo admite recargar instalaciones descomprimidas en modo de desarrollador.
  const manager = await context.newPage();
  await manager.goto("chrome://extensions");
  const developerMode = manager.locator("#devMode");
  if (!await developerMode.evaluate((toggle) => toggle.checked)) await developerMode.click();
  await manager.locator("extensions-item").filter({ hasText: "Next Desk" }).locator("#dev-reload-button").waitFor();
  // La recarga cierra el panel durante el clic. Registramos los dos eventos antes
  // de activarlo en el navegador, sin esperar otra respuesta del panel cerrado.
  await Promise.all([
    page.waitForEvent("close"),
    context.waitForEvent("serviceworker"),
    reload.evaluate((control) => { requestAnimationFrame(() => control.click()); }),
  ]);
  const updated = await context.newPage();
  await updated.goto(panelUrl);
  await button("General", updated).click();
  await updated.waitForFunction(async () => {
    const { workspaceCatalog } = await chrome.storage.local.get("workspaceCatalog");
    return workspaceCatalog.expanded?.general === false;
  });
  await updated.reload();
  await updated.getByRole("button", { name: "General", exact: true, expanded: false }).waitFor();
  assert.deepEqual(await updated.evaluate(async () => (await chrome.storage.local.get("workspaces")).workspaces),
    before.workspaces);
  await button("General", updated).click();
  await button(/^Abrir Estudio Sur,/, updated).waitFor();
});

test("crear en una sección plegada solo la abre de forma permanente al confirmar", async (testContext) => {
  const { page, section, button, draft, readState, createSection, confirmName } = await openPanel(testContext);
  await createSection("Clientes");
  const clients = section("Clientes");
  const toggle = button("Clientes");
  const create = button("Nuevo espacio en Clientes");
  await toggle.press("Space");
  await page.waitForFunction(async () => {
    const { workspaceCatalog } = await chrome.storage.local.get("workspaceCatalog");
    return workspaceCatalog.expanded[workspaceCatalog.sections[0].id] === false;
  });
  const before = await readState();
  const sectionId = before.workspaceCatalog.sections[0].id;

  await toggle.press("Tab");
  await page.getByRole("tooltip").filter({ hasText: "Nuevo espacio" }).waitFor();
  await create.press("Enter");
  assert.equal(await clients.getByRole("textbox").inputValue(), "Espacio 1");
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await draft.press("Escape");
  await draft.waitFor({ state: "detached" });
  assert.ok(await focused(create));
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.deepEqual(await readState(), before);

  await create.click();
  await draft.fill("  ");
  await button("Guardar nombre").click();
  await page.getByRole("alert").filter({ hasText: "Ingresá un nombre" }).waitFor();
  assert.deepEqual(await readState(), before);
  await confirmName("  Estudio Sur  ");
  const saved = button("Abrir Estudio Sur, Guardado, 0 pestañas", clients);
  await saved.waitFor();
  assert.ok(await focused(saved));
  const { workspaces, workspaceCatalog } = await readState();
  assert.deepEqual(workspaces.map(({ name }) => name), ["Estudio Sur"]);
  assert.equal(workspaceCatalog.placements[workspaces[0].id], sectionId);
  assert.equal(workspaceCatalog.expanded[sectionId], true);
  assert.equal(await toggle.getAttribute("aria-description"), "1 espacio");
  await page.reload();
  await saved.waitFor();
  assert.equal(await button(/^Abrir /, section("General")).count(), 0);
});

test("capturar desde la sección vincula la ventana solo después de confirmar", async (testContext) => {
  const { page, section, button, draft, readState, createSection, confirmName } = await openPanel(testContext);
  await createSection("Clientes");
  const before = await readState();
  const capture = async () => {
    await button("Acciones de sección Clientes").click();
    await page.getByRole("menuitem", { name: "Crear con esta ventana" }).click();
    await draft.fill("Taller");
  };

  await capture();
  await button("Cancelar creación").click();
  await draft.waitFor({ state: "detached" });
  assert.ok(await focused(button("Acciones de sección Clientes")));
  await capture();
  await draft.press("Escape");
  await draft.waitFor({ state: "detached" });
  assert.ok(await focused(button("Acciones de sección Clientes")));
  await capture();
  await page.getByRole("heading", { name: "Tus espacios" }).click();
  await draft.waitFor({ state: "detached" });
  assert.deepEqual(await readState(), before);

  const globalMenu = button("Opciones de Nuevo espacio");
  await globalMenu.click();
  await page.getByRole("menuitem", { name: "Crear con esta ventana" }).click();
  await draft.press("Escape");
  await draft.waitFor({ state: "detached" });
  assert.ok(await focused(globalMenu));

  await capture();
  await confirmName("Taller");
  await button(/^Abrir Taller, Esta ventana,/, section("Clientes")).waitFor();
  const { workspaces, workspaceWindows, workspaceCatalog } = await readState();
  assert.equal(workspaces.length, 1);
  assert.equal(workspaceCatalog.placements[workspaces[0].id], workspaceCatalog.sections[0].id);
  assert.deepEqual(workspaceWindows, { [workspaces[0].id]: await page.evaluate(async () => (await chrome.windows.getCurrent()).id) });
  await button("Acciones de sección Clientes").click();
  await page.getByRole("menuitem", { name: "Renombrar sección" }).waitFor();
  assert.equal(await page.getByRole("menuitem", { name: "Crear con esta ventana" }).count(), 0);
});

test("buscar y filtrar revelan clientes sin cambiar el plegado ni mandar clientes antiguos a Sin actividad", async (testContext) => {
  const { page, section, button, search, readState, createSection, confirmName } = await openPanel(testContext);
  await createSection("Clientes");
  await button("Nuevo espacio en Clientes").click();
  await confirmName("Estudio Sur");
  await button("Nuevo espacio").click();
  await confirmName("Sin asignar");
  await button("Nuevo espacio").click();
  await confirmName("Agenda");

  // Una instalación anterior tiene actividad y ubicaciones, pero no preferencias de plegado.
  await page.evaluate(async () => {
    const { workspaces, workspaceCatalog } = await chrome.storage.local.get(["workspaces", "workspaceCatalog"]);
    delete workspaceCatalog.expanded;
    for (const workspace of workspaces.slice(0, 2)) {
      workspaceCatalog.activity[workspace.id] = { updatedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 };
    }
    await chrome.storage.local.set({ workspaceCatalog });
  });
  await page.reload();
  const client = button(/^Abrir Estudio Sur,/, section("Clientes"));
  const inactive = section("Sin actividad");
  await client.waitFor();
  const old = button(/^Abrir Sin asignar,/, inactive);
  const inactiveToggle = button(/Sin cambios en 30 días/, inactive);
  assert.equal(await inactiveToggle.getAttribute("aria-expanded"), "false");
  await inactiveToggle.press("Enter");
  await old.waitFor();
  await button("Clientes").press("ArrowUp");
  assert.ok(await focused(button("General")));
  await button("Clientes").click();
  await client.waitFor({ state: "hidden" });
  await page.reload();
  await old.waitFor();
  assert.equal(await button("Clientes").getAttribute("aria-expanded"), "false");
  await search.press("ArrowDown");
  assert.ok(await focused(button(/^Abrir Agenda,/)));
  await page.keyboard.press("ArrowDown");
  assert.ok(await focused(old));

  const before = (await readState()).workspaceCatalog.expanded;
  await search.fill("sur");
  await client.waitFor();
  assert.equal(await button("Clientes").getAttribute("aria-expanded"), "true");
  assert.equal(await button("Clientes").evaluate((element) => getComputedStyle(element).opacity), "1");
  await button(/Filtrar por estado/).click();
  await page.getByRole("menuitemcheckbox", { name: "Guardados" }).click();
  await search.fill("");
  await client.waitFor();
  await button("Quitar filtro: Guardados").click();
  await client.waitFor({ state: "hidden" });
  await old.waitFor();
  assert.deepEqual((await readState()).workspaceCatalog.expanded, before);
});

test("una sección plegada admite arrastre, cambio de nombre y disolución sin perder espacios", async (testContext) => {
  const { page, section, button, sectionName, readState, createSection, confirmName } = await openPanel(testContext);
  await createSection("Clientes");
  await button("Nuevo espacio").click();
  await confirmName("Librería");
  const toggle = button("Clientes");
  await toggle.press("Space");
  const row = button(/^Abrir Librería,/);
  await row.getByText("Guardado").dragTo(toggle);
  await row.waitFor({ state: "hidden" });
  assert.equal(await toggle.getAttribute("aria-description"), "1 espacio");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  const sectionId = (await readState()).workspaceCatalog.sections[0].id;

  await toggle.press("F2");
  const longName = "C".repeat(NAME_LIMIT);
  await sectionName.fill(longName);
  await sectionName.press("Enter");
  await button(longName).waitFor();
  assert.ok(await focused(button(longName)));
  assert.equal(await button(longName).getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await button("Acciones de sección " + longName).click();
  await page.getByRole("menuitem", { name: "Disolver sección" }).click();
  await button(/^Abrir Librería,/, section("General")).waitFor();
  const { workspaceCatalog, workspaces } = await readState();
  assert.equal(workspaces.length, 1);
  assert.equal(workspaceCatalog.expanded[sectionId], undefined);
  assert.deepEqual(workspaceCatalog.placements, {});
  assert.deepEqual(workspaceCatalog.sections, []);
});

test("si otro panel disuelve el destino se conserva el borrador y se rechaza el alta sin efectos", async (testContext) => {
  const { page, button, draft, readState, createSection } = await openPanel(testContext);
  await createSection("Clientes");
  const sectionId = (await readState()).workspaceCatalog.sections[0].id;
  const other = await page.context().newPage();
  await other.goto(page.url());
  await button("Clientes", other).press("Space");
  await page.getByRole("button", { name: "Clientes", exact: true, expanded: false }).waitFor();
  await button("Nuevo espacio en Clientes").click();
  await draft.fill("Consultoría");
  await button("Acciones de sección Clientes", other).click();
  await other.getByRole("menuitem", { name: "Disolver sección" }).click();
  await page.getByRole("alert").filter({ hasText: "Se disolvió la sección" }).waitFor();
  assert.equal(await draft.inputValue(), "Consultoría");
  assert.ok(await button("Guardar nombre").isDisabled());
  await draft.press("Enter");
  assert.equal(await page.getByRole("alert").count(), 1);
  const before = await readState();
  for (const target of [sectionId, INACTIVE_SECTION]) {
    const response = await page.evaluate(async (message) => chrome.runtime.sendMessage({
      ...message, capture: true, windowId: (await chrome.windows.getCurrent()).id,
    }), { type: MESSAGE.CREATE, name: "Consultoría", sectionId: target });
    assert.match(response.error, /sección de destino/);
  }
  await draft.press("Escape");
  await draft.waitFor({ state: "detached" });
  assert.ok(await focused(button("Nuevo espacio")));
  assert.deepEqual(await readState(), before);
  assert.deepEqual(before.workspaces ?? [], []);
});

test("el plegado explícito de General es idempotente y el alta global vuelve a abrirla", async (testContext) => {
  const { page, section, button, readState, confirmName } = await openPanel(testContext);
  await button("Nuevo espacio").click();
  await confirmName("Agenda");
  await page.evaluate(async () => {
    const { workspaceCatalog } = await chrome.storage.local.get("workspaceCatalog");
    delete workspaceCatalog.expanded;
    await chrome.storage.local.set({ workspaceCatalog });
  });
  await page.reload();
  await button("General").click();
  await page.waitForFunction(async () =>
    (await chrome.storage.local.get("workspaceCatalog")).workspaceCatalog.expanded?.general === false);
  const command = { action: CATALOG_ACTION.SET_EXPANDED, sectionId: GENERAL_SECTION, expanded: false };
  const send = (command) => page.evaluate((message) => chrome.runtime.sendMessage(message), { type: MESSAGE.UPDATE_CATALOG, command });
  assert.deepEqual(await send(command), { result: {} });
  await button(/^Abrir Agenda,/).waitFor({ state: "hidden" });
  const before = await readState();
  assert.equal(before.workspaceCatalog.expanded[GENERAL_SECTION], false);
  assert.equal(Object.hasOwn(before.workspaceCatalog, "supportedActions"), false);
  assert.match((await send({ ...command, expanded: "false" })).error, /No se pudo organizar/);
  assert.deepEqual(await readState(), before);
  await button("Nuevo espacio").click();
  await confirmName("Correo");
  await button(/^Abrir Correo,/, section("General")).waitFor();
  await button(/^Abrir Agenda,/, section("General")).waitFor();
  assert.equal((await readState()).workspaceCatalog.expanded[GENERAL_SECTION], true);
});

test("el nombre pliega y abre en el primer cuadro, incluso si se recarga o se busca enseguida", async (testContext) => {
  const { page, button, search, createSection, confirmName, readState } = await openPanel(testContext);
  await createSection("Clientes");
  await button("Nuevo espacio en Clientes").click();
  await confirmName("Estudio Sur");
  const toggle = button("Clientes");
  const client = button(/^Abrir Estudio Sur,/);
  const sectionId = (await readState()).workspaceCatalog.sections[0].id;

  assert.equal(await clickSectionName(toggle, "Clientes"), "false");
  assert.equal(await client.isVisible(), false);
  await page.reload();
  await page.getByRole("button", { name: "Clientes", exact: true, expanded: false }).waitFor();
  assert.equal((await readState()).workspaceCatalog.expanded[sectionId], false);

  assert.equal(await clickSectionName(toggle, "Clientes"), "true");
  assert.equal(await client.isVisible(), true);
  await search.fill("Sur");
  await client.waitFor();
  await search.clear();
  await page.reload();
  await client.waitFor();
  assert.equal((await readState()).workspaceCatalog.expanded[sectionId], true);
});

test("la última intención prevalece al alternar nombre y teclado en dos paneles", async (testContext) => {
  const { context, page, button, createSection, readState } = await openPanel(testContext);
  await createSection("Clientes");
  const sectionId = (await readState()).workspaceCatalog.sections[0].id;
  const other = await context.newPage();
  await other.goto(page.url());
  const toggle = button("Clientes");
  const otherToggle = button("Clientes", other);
  await otherToggle.waitFor();

  assert.equal(await clickSectionName(toggle, "Clientes"), "false");
  await toggle.press("Space");
  await page.waitForFunction(async (id) =>
    (await chrome.storage.local.get("workspaceCatalog")).workspaceCatalog.expanded[id] === true, sectionId);
  // La escritura se confirma antes de que cada panel procese el evento de almacenamiento.
  for (const panel of [page, other]) {
    await panel.getByRole("button", { name: "Clientes", exact: true, expanded: true }).waitFor();
  }

  assert.equal(await clickSectionName(toggle, "Clientes"), "false");
  await other.getByRole("button", { name: "Clientes", exact: true, expanded: false }).waitFor();
  await otherToggle.press("Space");
  await page.getByRole("button", { name: "Clientes", exact: true, expanded: true }).waitFor();
  assert.equal((await readState()).workspaceCatalog.expanded[sectionId], true);
});

test("al pulsar la flecha o el contador se conserva el plegado hasta completar el segundo clic", async (testContext) => {
  const { page, button, createSection, readState } = await openPanel(testContext);
  await createSection("Clientes");
  const toggle = button("Clientes");
  const sectionId = (await readState()).workspaceCatalog.sections[0].id;

  for (const target of [toggle.locator("svg"), toggle.getByText("0", { exact: true })]) {
    assert.equal(await clickSectionName(toggle, "Clientes"), "false");
    await target.hover();
    await page.mouse.down();
    // Dejar pasar un cuadro entre presionar y soltar expone una reversión prematura del primer clic.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    await page.mouse.up();
    await page.getByRole("button", { name: "Clientes", exact: true, expanded: true }).waitFor();
    await page.waitForFunction(async (id) =>
      (await chrome.storage.local.get("workspaceCatalog")).workspaceCatalog.expanded[id] === true, sectionId);
  }
});

test("el doble clic permite renombrar sin guardar el plegado de una sección abierta o cerrada", async (testContext) => {
  const { page, button, createSection, sectionName, readState } = await openPanel(testContext);
  await createSection("Clientes");
  const toggle = button("Clientes");
  for (const expanded of [true, false]) {
    if (!expanded) {
      await toggle.press("Space");
      await page.waitForFunction(async () => {
        const { workspaceCatalog } = await chrome.storage.local.get("workspaceCatalog");
        return workspaceCatalog.expanded[workspaceCatalog.sections[0].id] === false;
      });
    }
    const before = await readState();
    await toggle.getByText("Clientes", { exact: true }).dblclick();
    await sectionName.press("Escape");
    await page.getByRole("button", { name: "Clientes", exact: true, expanded }).waitFor();
    assert.ok(await focused(toggle));
    await page.reload();
    await toggle.waitFor();
    assert.deepEqual(await readState(), before);
  }
});

test("un fallo de escritura revierte el plegado y permite reintentar el alta sin duplicarla", async (testContext) => {
  const { page, button, draft, createSection, readState } = await openPanel(testContext);
  await createSection("Clientes");
  const before = await readState();
  // Usá la cuota real del perfil temporal. Dejamos espacio para la clave y las comillas de JSON.
  await page.evaluate(async () => {
    const remaining = chrome.storage.local.QUOTA_BYTES - await chrome.storage.local.getBytesInUse(null);
    await chrome.storage.local.set({ padding: "x".repeat(remaining - 20) });
  });

  assert.equal(await clickSectionName(button("Clientes"), "Clientes"), "false");
  await page.getByText("No se pudo guardar el estado de la sección. Volvé a intentarlo.").waitFor();
  await page.getByRole("button", { name: "Clientes", exact: true, expanded: true }).waitFor();
  assert.deepEqual(await readState(), before);

  await button("Nuevo espacio en Clientes").click();
  await draft.fill("Marea");
  await draft.press("Enter");
  await page.getByRole("alert").filter({ hasText: "Chrome no pudo completar la acción" }).waitFor();
  assert.equal(await draft.inputValue(), "Marea");
  assert.deepEqual(await readState(), before);

  await page.evaluate(() => chrome.storage.local.remove("padding"));
  await draft.press("Enter");
  await draft.waitFor({ state: "detached" });
  const { workspaces, workspaceCatalog } = await readState();
  assert.deepEqual(workspaces.map(({ name }) => name), ["Marea"]);
  assert.equal(workspaceCatalog.placements[workspaces[0].id], workspaceCatalog.sections[0].id);
});

test("recargar Next Desk conserva ventanas con páginas idénticas y repone sus identificadores", async (testContext) => {
  const { context, page, button, confirmName } = await openPanel(testContext);
  const panelUrl = page.url();
  const manager = await context.newPage();
  await manager.goto("chrome://extensions");
  const developerMode = manager.locator("#devMode");
  if (!await developerMode.evaluate((toggle) => toggle.checked)) await developerMode.click();
  const reload = manager.locator("extensions-item").filter({ hasText: "Next Desk" }).locator("#dev-reload-button");
  await reload.waitFor();
  for (const name of ["Estudio", "Taller", "Vacío"]) {
    await button("Nuevo espacio").click();
    await confirmName(name);
    await button(new RegExp("^Abrir " + name + ", Guardado")).click();
    await button(new RegExp("^Abrir " + name + ", Abierto")).waitFor();
  }
  const before = await page.evaluate(async () => {
    const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
    const tabs = [];
    const { workspaces } = await chrome.storage.local.get("workspaces");
    for (const { id } of workspaces.filter((space) => space.name !== "Vacío")) {
      const windowId = workspaceWindows[id];
      const tab = await chrome.tabs.create({ windowId, url: "about:blank", active: true });
      tabs.push({ windowId, id: tab.id });
    }
    return { workspaceWindows, tabs };
  });
  await page.evaluate(() => chrome.runtime.sendMessage({ type: "list" }));
  let panel = page;
  for (let reloadIndex = 0; reloadIndex < 2; reloadIndex++) {
    await Promise.all([panel.waitForEvent("close"), context.waitForEvent("serviceworker"), reload.click()]);
    panel = await context.newPage();
    await panel.goto(panelUrl);
    const after = await panel.evaluate(async () => {
      await chrome.runtime.sendMessage({ type: "list" });
      const { workspaceWindows } = await chrome.storage.session.get("workspaceWindows");
      const tabs = await chrome.tabs.query({});
      return { workspaceWindows, tabs: tabs.map(({ id, windowId, url, pendingUrl }) => ({ id, windowId, url: pendingUrl || url })) };
    });
    assert.deepEqual(after.workspaceWindows, before.workspaceWindows);
    for (const { id, windowId } of before.tabs) {
      assert.ok(after.tabs.some((tab) => tab.id === id && tab.windowId === windowId));
    }
    for (const [space, windowId] of Object.entries(before.workspaceWindows)) {
      assert.equal(after.tabs.filter((tab) => tab.windowId === windowId && tab.url.endsWith("#" + space)).length, 1);
    }
  }
});

test("una sección puede pasar delante de General y conserva su posición al recargar", async (testContext) => {
  const { page, button, createSection } = await openPanel(testContext);
  await createSection("Estudio");
  await createSection("Clientes");
  const order = () => page.locator(".workspace-groups > section").evaluateAll((sections) =>
    sections.map((section) => section.getAttribute("aria-label")));
  assert.deepEqual(await order(), ["General", "Estudio", "Clientes"]);
  await button("Clientes").dragTo(button("General"), { targetPosition: { x: 12, y: 3 } });
  await page.waitForFunction(() => document.querySelector(".workspace-groups > section")?.ariaLabel === "Clientes",
    undefined, { timeout: 2000 });
  await page.reload();
  await button("Clientes").waitFor();
  assert.deepEqual(await order(), ["Clientes", "General", "Estudio"]);
  await button("Acciones de sección Estudio").click();
  await page.getByRole("menuitem", { name: "Mover sección arriba" }).click();
  await page.waitForFunction(() => document.querySelector(".workspace-groups > section:last-child")?.ariaLabel === "General");
  assert.deepEqual(await order(), ["Clientes", "Estudio", "General"]);
  await button("Acciones de sección Clientes").click();
  await page.getByRole("menuitem", { name: "Disolver sección" }).click();
  await button("Clientes").waitFor({ state: "hidden" });
  assert.deepEqual(await order(), ["Estudio", "General"]);
});
