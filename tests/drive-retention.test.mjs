import assert from "node:assert/strict";
import { test } from "node:test";
import { newSyncState, readSyncDocument } from "../extension/drive-sync/model.js";
import { confirmUpload, createDocument, markUploaded, synchronizeDevices } from "../extension/drive-sync/retention.js";
import { emptyCatalog } from "../extension/workspace-catalog.js";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 1);

function space(id, url = "/") {
  return { id, name: id, snapshot: {
    tabs: [{ url: `https://example.test${url}`, pinned: false, groupIndex: null }], groups: [], activeIndex: 0,
  } };
}

/** Carpeta de Drive con una hora propia, compartida por las instalaciones de una prueba. */
function createDrive() {
  const drive = { time: START, files: new Map(), writes: 0 };
  let nextFile = 0;
  drive.install = (workspaces = []) => {
    const current = { state: newSyncState(), workspaces, catalog: emptyCatalog(), legacy: false };
    current.sync = async ({ openIds = [], failWrite = false, beforeCleanup } = {}) => {
      const files = [...drive.files].map(([fileId, { json, modifiedAt }]) => ({ fileId, modifiedAt, document: readSyncDocument(JSON.parse(json)) }));
      const own = drive.files.get(current.state.fileId);
      const result = await synchronizeDevices({
        state: confirmUpload(current.state, Boolean(own), drive.time), workspaces: current.workspaces, catalog: current.catalog, openIds: new Set(openIds),
        devices: files.filter(({ fileId }) => fileId !== current.state.fileId), published: Boolean(own),
        now: Math.max(0, ...files.map(({ modifiedAt }) => modifiedAt)),
      });
      const { state } = result;
      Object.assign(current, { state, workspaces: result.workspaces, catalog: result.catalog });
      if (failWrite) return;
      const document = createDocument(state, own && readSyncDocument(JSON.parse(own.json)), drive.time);
      const { version, actor, records, organization } = document;
      const json = JSON.stringify(current.legacy ? { version, actor, records, organization } : document);
      const fileId = own ? state.fileId : `file-${nextFile++}`;
      if (own?.json !== json) {
        drive.files.set(fileId, { json, modifiedAt: drive.time });
        drive.writes += 1;
      }
      current.state = { ...markUploaded(state, document, drive.time), fileId };
      await beforeCleanup?.();
      result.inactive.forEach((file) => drive.files.delete(file.fileId));
    };
    current.remove = (id) => { current.workspaces = current.workspaces.filter((item) => item.id !== id); };
    current.ids = () => current.workspaces.map(({ id }) => id).sort();
    return current;
  };
  drive.removals = () => [...drive.files.values()].flatMap(({ json }) => {
    const { records, organization = [] } = JSON.parse(json);
    return [...records, ...organization].filter(({ value }) => value === null);
  });
  drive.pass = async (days, installations) => {
    for (let day = 0; day < days; day++) {
      drive.time += DAY;
      for (const installation of installations) await installation.sync();
    }
  };
  return drive;
}

async function sharedSpaces(drive) {
  const first = drive.install([space("kept"), space("removed")]);
  const second = drive.install();
  await first.sync();
  await second.sync();
  return [first, second];
}

test("una eliminación se borra de Drive cuando la aplicaron todos y no vuelve", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  first.catalog = { ...first.catalog, sections: [{ id: "clients", name: "Clientes" }], placements: { removed: "clients" } };
  await first.sync();
  await second.sync();
  second.remove("removed");
  second.catalog = { ...second.catalog, sections: [], placements: {}, generalIndex: 0 };
  await second.sync();
  await drive.pass(5, [first, second]);
  assert.ok(drive.removals().length > 0);
  await drive.pass(6, [first, second]);
  assert.deepEqual(drive.removals(), []);
  await drive.pass(20, [second, first]);
  assert.deepEqual(drive.removals(), []);
  for (const { ids, catalog } of [first, second].map((item) => ({ ids: item.ids(), catalog: item.catalog }))) {
    assert.deepEqual(ids, ["kept"]);
    assert.deepEqual(catalog.sections, []);
  }

  const writes = drive.writes;
  for (let round = 0; round < 5; round++) {
    await first.sync();
    await second.sync();
  }
  assert.equal(drive.writes, writes);
});

test("un equipo que vuelve después de una semana trae lo último y conserva lo que cambió sin conexión", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  first.workspaces = [...first.workspaces, space("edited"), space("open")];
  first.catalog = { ...first.catalog, sections: [{ id: "clients", name: "Clientes" }, { id: "old", name: "Vieja" }], placements: { kept: "clients" } };
  await first.sync();
  await second.sync();
  first.workspaces = [space("kept", "/latest")];
  first.catalog = { ...first.catalog, sections: [{ id: "clients", name: "Clientes activos" }] };
  await first.sync();
  await drive.pass(20, [first]);
  assert.equal(drive.files.size, 1);
  assert.deepEqual(drive.removals(), []);

  second.workspaces = [...second.workspaces.filter(({ id }) => id !== "edited"), space("edited", "/offline"), space("created")];
  await second.sync({ openIds: ["open"] });
  assert.deepEqual(second.ids(), ["created", "edited", "kept", "open"]);
  await first.sync();
  assert.deepEqual(first.ids(), second.ids());
  for (const { workspaces, catalog } of [first, second]) {
    assert.equal(workspaces.find(({ id }) => id === "kept").snapshot.tabs[0].url, "https://example.test/latest");
    assert.deepEqual(catalog.sections, [{ id: "clients", name: "Clientes activos" }]);
    assert.deepEqual(catalog.placements, { kept: "clients" });
    assert.equal(catalog.generalIndex ?? 0, 0);
  }
});

test("los cambios que no llegaron a subirse sobreviven al retiro del equipo", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  second.workspaces = [space("kept", "/unsent"), space("removed"), space("created")];
  await second.sync({ failWrite: true });
  await drive.pass(9, [first]);
  assert.equal(drive.files.size, 1);
  await second.sync();
  await first.sync();
  assert.deepEqual(first.ids(), ["created", "kept", "removed"]);
  assert.equal(first.workspaces.find(({ id }) => id === "kept").snapshot.tabs[0].url, "https://example.test/unsent");
});

test("retirar un equipo conserva los espacios que solo estaban en su archivo", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  await drive.pass(9, [second]);
  assert.equal(drive.files.size, 1);
  const third = drive.install();
  await third.sync();
  assert.deepEqual(third.ids(), ["kept", "removed"]);
  await first.sync();
  assert.deepEqual(first.ids(), ["kept", "removed"]);
});

test("una eliminación espera a los equipos con el espacio abierto y a las versiones anteriores", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  first.remove("removed");
  await first.sync();
  for (let day = 0; day < 12; day++) {
    drive.time += DAY;
    await first.sync();
    await second.sync({ openIds: ["removed"] });
  }
  assert.equal(drive.removals().length, 1);
  await second.sync();
  assert.deepEqual(second.ids(), ["kept"]);

  const other = createDrive();
  const [updated, legacy] = await sharedSpaces(other);
  legacy.legacy = true;
  other.time += DAY;
  legacy.workspaces = [...legacy.workspaces, space("legacy")];
  await legacy.sync();
  updated.remove("removed");
  await updated.sync();
  await other.pass(20, [updated]);
  assert.equal(other.files.size, 2);
  await other.pass(40, [updated]);
  assert.equal(other.files.size, 2);
  assert.equal(other.removals().length, 1);
});

test("un espacio subido mientras otro equipo retira el archivo no se pierde", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  await drive.pass(8, [first]);
  drive.time += DAY;
  await first.sync({ beforeCleanup: async () => {
    second.workspaces = [...second.workspaces, space("created")];
    await second.sync();
    await second.sync();
  } });
  assert.equal(drive.files.size, 1);
  await second.sync();
  await first.sync();
  assert.deepEqual(second.ids(), ["created", "kept", "removed"]);
  assert.deepEqual(first.ids(), second.ids());
});

test("lo que otro equipo ya leyó antes del retiro no revive aunque nunca se haya confirmado", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  second.remove("removed");
  await drive.pass(20, [second]);
  assert.equal(drive.files.size, 1);
  assert.deepEqual(drive.removals(), []);
  await first.sync();
  await second.sync();
  assert.deepEqual(first.ids(), ["kept"]);
  assert.deepEqual(second.ids(), ["kept"]);
});

test("una ubicación en una sección eliminada no impide retirar al equipo que la publicó", async () => {
  const drive = createDrive();
  const [first, second] = await sharedSpaces(drive);
  first.catalog = { ...first.catalog, sections: [{ id: "clients", name: "Clientes" }] };
  await first.sync();
  await second.sync();
  second.catalog = { ...second.catalog, placements: { kept: "clients" } };
  first.catalog = { ...first.catalog, sections: [] };
  await second.sync();
  await first.sync();
  await drive.pass(20, [first]);
  assert.equal(drive.files.size, 1);
  assert.deepEqual(drive.removals(), []);
  await second.sync();
  assert.deepEqual(second.catalog.sections, []);
  assert.deepEqual(second.ids(), ["kept", "removed"]);
});
