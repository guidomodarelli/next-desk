import assert from "node:assert/strict";
import { test } from "node:test";
import { openInstallation, startDrive } from "./drive-installation.mjs";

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
  assert.equal(drive.files.size, 2);
});

test("un equipo inactivo sale de Drive y al volver trae lo último sin perder lo que creó sin conexión", { timeout: 45_000 }, async (testContext) => {
  const drive = await startDrive(testContext);
  const [active, idle] = await Promise.all([openInstallation(testContext, drive), openInstallation(testContext, drive)]);
  const space = (id, name) => ({ id, name, snapshot: { tabs: [], groups: [], activeIndex: 0 } });
  const save = (installation, workspaces) => installation.panel.evaluate((value) => chrome.storage.local.set({ workspaces: value }), workspaces);
  const names = async (installation) => (await installation.stored("workspaces")).map(({ name }) => name).sort();
  await save(active, [space("acme", "Acme"), space("old", "Viejo")]);
  await active.send({ type: "drive-connect" });
  await idle.send({ type: "drive-connect" });
  assert.deepEqual(await names(idle), ["Acme", "Viejo"]);

  const idleActor = (await idle.stored("driveSync")).actor;
  const [, idleFile] = [...drive.files].find(([, { appProperties }]) => appProperties.device === idleActor);
  idleFile.modifiedTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  await save(active, [space("acme", "Acme")]);
  await active.send({ type: "drive-sync" });
  assert.equal(drive.files.size, 1);

  await save(idle, [...await idle.stored("workspaces"), space("offline", "Sin conexión")]);
  assert.ok((await idle.send({ type: "drive-sync" })).result);
  assert.deepEqual(await names(idle), ["Acme", "Sin conexión"]);
  assert.notEqual((await idle.stored("driveSync")).actor, idleActor);
  await active.send({ type: "drive-sync" });
  assert.deepEqual(await names(active), ["Acme", "Sin conexión"]);
  assert.equal(drive.files.size, 2);
});

test("no borra el archivo de un equipo que volvió durante el retiro y publica el vencimiento de la última marca", { timeout: 45_000 }, async (testContext) => {
  const drive = await startDrive(testContext);
  const installation = await openInstallation(testContext, drive);
  const weeksAgo = Date.now() - 20 * 24 * 60 * 60 * 1000;
  await installation.panel.evaluate(() => chrome.storage.local.set({
    workspaces: [{ id: "acme", name: "Acme", snapshot: { tabs: [], groups: [], activeIndex: 0 } }],
  }));
  await installation.send({ type: "drive-connect" });
  const [[ownFile, own]] = drive.files;

  drive.files.set("returning", {
    appProperties: { kind: "next-desk-device-v1", device: "returning" }, modifiedTime: new Date(weeksAgo).toISOString(),
    content: { version: 1, actor: "returning", records: [], seenAt: weeksAgo, revision: 1 },
  });
  drive.afterWrite = () => { drive.files.get("returning").modifiedTime = new Date().toISOString(); };
  await installation.send({ type: "drive-sync" });
  assert.deepEqual(own.content.retired, [{ actor: "returning", revision: 1 }]);
  assert.ok(drive.files.has("returning"));
  drive.afterWrite = undefined;
  drive.files.delete("returning");

  await installation.panel.evaluate(() => chrome.storage.local.set({ workspaces: [] }));
  await installation.send({ type: "drive-sync" });
  await installation.send({ type: "drive-sync" });
  assert.equal(own.content.records[0].value, null);
  await installation.panel.evaluate(async (removedAt) => {
    const { driveSync } = await chrome.storage.local.get("driveSync");
    driveSync.owned.acme.removedAt = removedAt;
    driveSync.observed.acme.removedAt = removedAt;
    await chrome.storage.local.set({ driveSync });
  }, weeksAgo);
  assert.ok((await installation.send({ type: "drive-sync" })).result);
  assert.deepEqual(drive.files.get(ownFile).content.records, []);
});
