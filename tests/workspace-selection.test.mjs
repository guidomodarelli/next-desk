import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { GENERAL_SECTION } from "../extension/workspace-catalog.js";

const extension = resolve(import.meta.dirname, "../extension");
const CLIENTS = "clients";

/** Abre el panel con espacios guardados y una sección vacía. */
async function openPanel(testContext, names) {
  const profile = await mkdtemp(resolve(tmpdir(), "next-desk-selection-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, viewport: { width: 320, height: 640 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  testContext.after(async () => {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  });
  context.setDefaultTimeout(5_000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  await page.goto(new URL("panel.html", worker.url()).href);
  await page.evaluate(({ names, section }) => chrome.storage.local.set({
    workspaces: names.map((name, index) => ({ id: `space-${index}`, name, snapshot: { tabs: [], groups: [], activeIndex: 0 } })),
    workspaceCatalog: { sections: [{ id: section, name: "Clientes" }], placements: {}, orders: {}, sorts: {}, activity: {}, expanded: {} },
  }), { names, section: CLIENTS });
  await page.getByRole("button", { name: `Abrir ${names[0]},` }).waitFor();
  const stored = () => page.evaluate(() => chrome.storage.local.get(["workspaces", "workspaceCatalog"]));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
  const startSelection = async () => {
    await button("Más acciones para tus espacios").click();
    await page.getByRole("menuitem", { name: "Seleccionar espacios" }).click();
    await page.getByRole("toolbar").waitFor();
  };
  return { context, page, stored, button, checkbox, startSelection };
}

test("buscar, seleccionar todo y eliminar pide confirmación y conserva los espacios que no se ven", { timeout: 30_000 }, async (testContext) => {
  const { page, stored, button, checkbox, startSelection } = await openPanel(testContext,
    ["Trabajo", "Trabajo (conflicto)", "Personal", "Personal (conflicto)"]);
  await startSelection();
  assert.equal(await button("Eliminar los espacios seleccionados").isDisabled(), true);
  await page.getByRole("searchbox", { name: "Buscar espacios" }).fill("conflicto");
  await checkbox("Seleccionar todos los espacios visibles").click();
  await page.getByText("2 seleccionados", { exact: true }).waitFor();

  await button("Eliminar los espacios seleccionados").click();
  const dialog = page.getByRole("dialog", { name: "Eliminar espacios" });
  await dialog.getByText("Vas a eliminar 2 espacios.").waitFor();
  assert.deepEqual(await dialog.getByRole("listitem").allTextContents(), ["Trabajo (conflicto)", "Personal (conflicto)"]);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal((await stored()).workspaces.length, 4);

  await button("Eliminar los espacios seleccionados").click();
  await dialog.getByRole("button", { name: "Eliminar espacios" }).click();
  await page.locator(".workspace-selection").waitFor({ state: "detached" });
  assert.deepEqual((await stored()).workspaces.map(({ name }) => name), ["Trabajo", "Personal"]);
});

test("mover varios los lleva juntos a la sección y Escape sale sin cambios", { timeout: 30_000 }, async (testContext) => {
  const { page, stored, button, checkbox, startSelection } = await openPanel(testContext, ["Uno", "Dos", "Tres"]);
  await startSelection();
  await checkbox("Seleccionar Uno").click();
  await checkbox("Seleccionar Tres").press("Space");
  assert.equal(await checkbox("Seleccionar todos los espacios visibles").getAttribute("aria-checked"), "mixed");
  await button("Mover los espacios seleccionados").click();
  await page.getByRole("menuitem", { name: "Clientes", exact: true }).click();
  await page.locator(`#section-${CLIENTS}`).getByRole("checkbox", { name: "Seleccionar Tres" }).waitFor();
  assert.deepEqual((await stored()).workspaceCatalog.placements, { "space-0": CLIENTS, "space-2": CLIENTS });

  await checkbox("Seleccionar Uno").press("Escape");
  await page.locator(".workspace-selection").waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Más acciones para tus espacios");
  assert.equal((await stored()).workspaces.length, 3);
  assert.equal(await page.locator(`#section-${GENERAL_SECTION}`).getByRole("button", { name: /^Abrir / }).count(), 1);
});

test("eliminar un espacio abierto avisa y cierra solo su ventana", { timeout: 30_000 }, async (testContext) => {
  const { page, stored, button, checkbox, startSelection } = await openPanel(testContext, ["Abierto", "Guardado", "Otro"]);
  const windowId = await page.evaluate(async () => {
    const { result } = await chrome.runtime.sendMessage({ type: "open", id: "space-0" });
    await chrome.tabs.create({ windowId: result.windowId, url: "data:text/html,pagina" });
    return result.windowId;
  });
  await startSelection();
  await checkbox("Seleccionar Abierto").click();
  await checkbox("Seleccionar Guardado").click();
  await button("Eliminar los espacios seleccionados").click();
  const dialog = page.getByRole("dialog", { name: "Eliminar espacios" });
  await dialog.getByText("Vas a eliminar 2 espacios. Hay 1 abierto: se cerrará su ventana con 1 pestaña.").waitFor();

  // Si la ventana cambió después del aviso, ese espacio se conserva y el resto se elimina.
  await page.evaluate((id) => chrome.tabs.create({ windowId: id, url: "data:text/html,otra" }), windowId);
  await dialog.getByRole("button", { name: "Eliminar espacios" }).click();
  await page.getByText("Se eliminaron 1 de 2.", { exact: false }).waitFor();
  assert.deepEqual((await stored()).workspaces.map(({ name }) => name), ["Abierto", "Otro"]);

  await button("Eliminar los espacios seleccionados").click();
  await dialog.getByRole("button", { name: "Eliminar espacios" }).click();
  await page.locator(".workspace-selection").waitFor({ state: "detached" });
  assert.deepEqual((await stored()).workspaces.map(({ name }) => name), ["Otro"]);
  assert.equal(await page.evaluate(async (id) => (await chrome.windows.getAll()).some((window) => window.id === id), windowId), false);
});
