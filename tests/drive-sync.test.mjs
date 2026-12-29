import { accessToken } from "../extension/drive-sync/authorization.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { openGoogleDrive } from "../extension/drive-sync/client.js";
import { createLocalChangeSchedule } from "../extension/drive-sync/local-changes.js";
import { reconcileOrganization } from "../extension/drive-sync/organization.js";
import { emptyCatalog } from "../extension/workspace-catalog.js";
import { newSyncState, readSyncDocument, reconcileWorkspaces, SYNC_FORMAT_VERSION } from "../extension/drive-sync/model.js";

const WORKSPACE_ID = "project";
const EMPTY = { tabs: [], groups: [], activeIndex: 0 };

function workspace(name, suffix = "/") {
  return { id: WORKSPACE_ID, name, snapshot: {
    ...EMPTY, tabs: [{ url: `https://example.test${suffix}`, pinned: false, groupIndex: null }],
  } };
}

function device(actor) {
  return { ...newSyncState(), actor };
}

function published(state, result) {
  return readSyncDocument({ version: SYNC_FORMAT_VERSION, actor: state.actor, records: Object.values(result.owned) });
}

test("imports the existing space on a second device and preserves later changes and deletion", async () => {
  const first = device("first");
  const second = device("second");
  const original = workspace("Trabajo");
  const uploaded = await reconcileWorkspaces(first, [original], [], new Set());
  const downloaded = await reconcileWorkspaces(second, [], [published(first, uploaded)], new Set());

  assert.deepEqual(downloaded.workspaces, [original]);
  assert.deepEqual(downloaded.owned, {});

  const edited = workspace("Trabajo actualizado", "/updated");
  const changed = await reconcileWorkspaces({ ...second, ...downloaded }, [edited],
    [published(first, uploaded)], new Set());
  const replayed = await reconcileWorkspaces({ ...first, ...uploaded }, [original],
    [published(second, changed)], new Set());
  assert.deepEqual(replayed.workspaces, [edited]);

  const missingDevice = await reconcileWorkspaces({ ...first, ...replayed }, [edited], [], new Set());
  assert.deepEqual(missingDevice.workspaces, [edited]);
  assert.deepEqual(missingDevice.owned[WORKSPACE_ID].value, edited);

  const deleted = await reconcileWorkspaces({ ...second, ...changed }, [], [published(first, uploaded)], new Set());
  assert.equal(deleted.owned[WORKSPACE_ID].value, null);
  const reproducedDeletion = await reconcileWorkspaces({ ...first, ...replayed }, [edited],
    [published(second, deleted)], new Set());
  assert.deepEqual(reproducedDeletion.workspaces, []);
  const missingDeletion = await reconcileWorkspaces({ ...first, ...reproducedDeletion }, [], [], new Set());
  assert.deepEqual(missingDeletion.workspaces, []);
  assert.equal(missingDeletion.owned[WORKSPACE_ID].value, null);
});

test("keeps simultaneous edits in one repeatable copy and defers updates to live windows", async () => {
  const first = device("first");
  const second = device("second");
  const original = workspace("Trabajo");
  const uploaded = await reconcileWorkspaces(first, [original], [], new Set());
  const downloaded = await reconcileWorkspaces(second, [], [published(first, uploaded)], new Set());
  const firstEdit = workspace("Trabajo desde A", "/first");
  const secondEdit = workspace("Trabajo desde B", "/second");
  const editedFirst = await reconcileWorkspaces({ ...first, ...uploaded }, [firstEdit], [], new Set());
  const editedSecond = await reconcileWorkspaces({ ...second, ...downloaded }, [secondEdit], [], new Set());

  const live = await reconcileWorkspaces({ ...second, ...editedSecond }, [secondEdit],
    [published(first, editedFirst)], new Set([WORKSPACE_ID]));
  assert.deepEqual(live.workspaces.find(({ id }) => id === WORKSPACE_ID), secondEdit);
  assert.equal(live.deferredCount, 1);
  assert.equal(live.conflictCount, 1);

  const afterClose = await reconcileWorkspaces({ ...second, ...live }, live.workspaces,
    [published(first, editedFirst)], new Set());
  assert.deepEqual(afterClose.workspaces.find(({ id }) => id === WORKSPACE_ID), firstEdit);
  assert.equal(afterClose.workspaces.filter(({ name }) => name.endsWith(" (conflicto)")).length, 1);

  const independentlyMerged = await reconcileWorkspaces({ ...first, ...editedFirst }, [firstEdit],
    [published(second, afterClose)], new Set());
  assert.deepEqual(independentlyMerged.workspaces, afterClose.workspaces);
});

test("rejects a malformed cloud document before accepting any revisions", () => {
  assert.throws(() => readSyncDocument({ version: SYNC_FORMAT_VERSION, actor: "first",
    records: [{ id: WORKSPACE_ID, clock: { first: 0 }, value: workspace("Trabajo") }],
  }), /Invalid Next Desk revision clock/);
});

test("uses the private Drive folder and reconciles a retried upload over HTTP", async () => {
  const requests = [];
  const token = crypto.randomUUID();
  const actor = "device";
  const fileId = "allocated-file";
  const document = { version: SYNC_FORMAT_VERSION, actor, records: [] };
  let content;
  let metadata;
  let failCreate = true;

  const endpoint = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    requests.push({ method: request.method, path: url.pathname, query: url.search, authorized: request.headers.authorization === `Bearer ${token}` });
    const answer = (status, data) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(data));
    };
    if (url.pathname.endsWith("/about")) return answer(200, { user: { permissionId: "account", photoLink: "https://lh3.googleusercontent.com/avatar" } });
    if (url.pathname.endsWith("/generateIds")) return answer(200, { ids: [fileId] });
    if (request.method === "GET" && url.pathname.endsWith("/files")) {
      return url.searchParams.has("pageToken") ? answer(200, { files: [{ id: fileId, appProperties: metadata.appProperties }] })
        : answer(200, { nextPageToken: "next", files: [] });
    }
    if (request.method === "GET") return answer(200, content);

    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    if (request.method === "PATCH") {
      content = JSON.parse(body);
      return answer(200, { id: fileId });
    }
    if (content) return answer(409, {});
    const parts = body.split("\r\n\r\n");
    metadata = JSON.parse(parts[1].split("\r\n")[0]);
    content = JSON.parse(parts[2].split("\r\n")[0]);
    if (failCreate) {
      failCreate = false;
      return answer(503, {});
    }
    return answer(200, { id: fileId });
  });

  await new Promise((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
  try {
    const server = `http://127.0.0.1:${endpoint.address().port}`;
    const drive = openGoogleDrive(token, { fetcher: (url, options) => fetch(`${server}${url.pathname}${url.search}`, options) });
    assert.deepEqual(await drive.account(), { id: "account", email: "", photoLink: "https://lh3.googleusercontent.com/avatar" });
    assert.equal(await drive.allocateFileId(), fileId);
    await assert.rejects(drive.writeDeviceFile(fileId, actor, JSON.stringify(document), false), { status: 503 });
    await drive.writeDeviceFile(fileId, actor, JSON.stringify(document), false);
    assert.deepEqual(metadata.parents, ["appDataFolder"]);
    assert.equal(metadata.id, fileId);
    assert.deepEqual(await drive.listDeviceFiles(), [{ id: fileId, appProperties: metadata.appProperties }]);
    const updated = { ...document, records: [{ id: WORKSPACE_ID, clock: { [actor]: 1 }, value: workspace("Trabajo") }] };
    await drive.writeDeviceFile(fileId, actor, JSON.stringify(updated), true);
    assert.equal((await drive.readDeviceFile(fileId, actor)).records[0].value.name, "Trabajo");
    assert.equal(requests.filter(({ method }) => method === "PATCH").length, 1);
    assert.ok(requests.every(({ authorized }) => authorized));
    assert.ok(requests.some(({ query }) => query.includes("spaces=appDataFolder")));
  } finally {
    endpoint.closeAllConnections();
    await new Promise((resolve) => endpoint.close(resolve));
  }
});

test("coalesces local changes and schedules another run only for edits after reading the snapshot", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const debounce = 2500;
  const half = debounce / 2;
  let running = false;
  let uploads = 0;
  const schedule = createLocalChangeSchedule({
    isRunning: () => running,
    synchronize: () => { uploads += 1; running = true; },
    delayMs: debounce,
  });

  schedule.request();
  context.mock.timers.tick(half);
  schedule.request();
  context.mock.timers.tick(half);
  assert.equal(uploads, 0);
  context.mock.timers.tick(half);
  assert.equal(uploads, 1);

  schedule.request();
  schedule.snapshotTaken();
  running = false;
  schedule.operationFinished();
  context.mock.timers.tick(debounce);
  assert.equal(uploads, 1);

  schedule.request();
  context.mock.timers.tick(debounce);
  schedule.snapshotTaken();
  schedule.request();
  context.mock.timers.tick(debounce);
  assert.equal(uploads, 2);
  running = false;
  schedule.operationFinished();
  context.mock.timers.tick(debounce);
  assert.equal(uploads, 3);
});

test("un cliente OAuth inválido se distingue de un permiso pendiente sin revelar datos del proveedor", async () => {
  const identity = { async getAuthToken() { throw new Error("OAuth2 request failed: bad client id: ejemplo.apps.googleusercontent.com"); } };
  await assert.rejects(accessToken(true, identity), {
    message: "Google rechazó el cliente OAuth. Verificá que esté registrado con el ID de esta instalación de Next Desk.",
  });
  await assert.rejects(accessToken(false, { async getAuthToken() { throw new Error("Not authorized"); } }), {
    message: "Volvé a conectar tu cuenta de Google para sincronizar.",
  });
});

/** Simula instalaciones que publican su documento y leen el de las demás. */
function organizer(actor, catalog = {}) {
  const installation = { state: device(actor), catalog: { ...emptyCatalog(), ...catalog } };
  installation.publish = () => readSyncDocument({ version: SYNC_FORMAT_VERSION, actor, records: [],
    organization: Object.values(installation.state.organization.owned) });
  installation.sync = (others, workspaceIds = [WORKSPACE_ID]) => {
    const result = reconcileOrganization(installation.state, installation.catalog,
      others.map((other) => other.publish?.() ?? other), new Set(workspaceIds));
    installation.state = { ...installation.state, organization: result.organization };
    installation.catalog = result.catalog;
  };
  return installation;
}

const shared = ({ sections, generalIndex, placements }) => ({ sections, generalIndex, placements });

test("dos equipos que organizan a la vez llegan a las mismas secciones y dejan de publicar cambios", () => {
  const first = organizer("first", { sections: [{ id: "clients", name: "Clientes" }], placements: { [WORKSPACE_ID]: "clients" } });
  const second = organizer("second", { sections: [{ id: "personal", name: "Personal" }], placements: { [WORKSPACE_ID]: "personal" },
    generalIndex: 1, expanded: { personal: false } });
  first.sync([]);
  second.sync([]);
  for (let round = 0; round < 3; round++) {
    first.sync([second]);
    second.sync([first]);
  }
  assert.deepEqual(shared(first.catalog), shared(second.catalog));
  assert.deepEqual(first.catalog.sections.map(({ name }) => name).sort(), ["Clientes", "Personal"]);
  assert.equal(second.catalog.expanded.personal, false);
  assert.equal(first.catalog.expanded.personal, undefined);

  const published = JSON.stringify([first.publish(), second.publish()]);
  first.sync([second]);
  second.sync([first]);
  assert.equal(JSON.stringify([first.publish(), second.publish()]), published);
});

test("disolver una sección en un equipo devuelve sus espacios a General en el otro", () => {
  const first = organizer("first", { sections: [{ id: "clients", name: "Clientes" }], placements: { [WORKSPACE_ID]: "clients" } });
  const second = organizer("second");
  first.sync([]);
  second.sync([first]);
  assert.equal(second.catalog.placements[WORKSPACE_ID], "clients");
  second.catalog = { ...second.catalog, orders: { clients: [WORKSPACE_ID] }, sections: [], placements: {}, generalIndex: 0 };
  second.sync([first]);
  first.sync([second]);
  assert.deepEqual(first.catalog.sections, []);
  assert.deepEqual(first.catalog.placements, {});
});

test("conserva las secciones aunque el espacio llegue después o el otro equipo use una versión anterior", () => {
  const first = organizer("first", { sections: [{ id: "clients", name: "Clientes" }], placements: { [WORKSPACE_ID]: "clients" } });
  const second = organizer("second");
  first.sync([]);
  second.sync([first], []);
  assert.deepEqual(second.catalog.placements, {});
  second.sync([first]);
  assert.equal(second.catalog.placements[WORKSPACE_ID], "clients");

  const previousVersion = readSyncDocument({ version: SYNC_FORMAT_VERSION, actor: "old", records: [] });
  const before = second.catalog;
  second.sync([previousVersion]);
  assert.equal(second.catalog, before);

  // El estado guardado por la 0.6.1 no incluye la organización.
  const { organization, ...legacy } = device("legacy");
  const updated = reconcileOrganization(legacy, emptyCatalog(), [first.publish()], new Set([WORKSPACE_ID]));
  assert.deepEqual(updated.catalog.sections, [{ id: "clients", name: "Clientes" }]);
});

test("rechaza una organización remota con secciones reservadas, nombres vacíos o revisiones repetidas", () => {
  const read = (...organization) => readSyncDocument({ version: SYNC_FORMAT_VERSION, actor: "first", records: [], organization });
  const record = (id, value) => ({ id, clock: { first: 1 }, value });
  assert.equal(read(record("section:clients", "Clientes")).organization.length, 1);
  for (const invalid of [
    [record("section:general", "Otra")], [record("section:clients", " ")], [record("section:__proto__", "Clientes")],
    [record("placement:project", "inactive")], [record("order", ["clients"])], [record("other", "x")],
    [record("section:clients", "A"), record("section:clients", "B")],
  ]) assert.throws(() => read(...invalid), /Invalid Next Desk organization/);
});

test("un orden remoto espera a sus secciones y no se reemplaza mientras falta el archivo de un equipo", () => {
  const sections = [{ id: "clients", name: "Clientes" }, { id: "personal", name: "Personal" }];
  const first = organizer("first", { sections: [sections[0]] });
  const second = organizer("second");
  const third = organizer("third");
  first.sync([]);
  second.sync([first]);
  // El segundo equipo agrega una sección y reordena, pero la primera sigue solo en el archivo del otro.
  second.catalog = { ...second.catalog, sections: [sections[1], sections[0]], generalIndex: 2 };
  second.sync([first]);

  third.sync([second]);
  third.sync([second]);
  assert.deepEqual(third.catalog.sections, [sections[1]]);
  assert.deepEqual(third.publish().organization, []);

  third.sync([first, second]);
  second.sync([first, third]);
  assert.deepEqual(shared(third.catalog), shared(second.catalog));
  assert.deepEqual(third.catalog.sections, [sections[1], sections[0]]);
  assert.equal(third.catalog.generalIndex, 2);
});

/** chrome.storage devuelve los campos ordenados alfabéticamente. */
function throughChromeStorage(value) {
  if (Array.isArray(value)) return value.map(throughChromeStorage);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, throughChromeStorage(value[key])]));
}

function installation(actor, workspaces = []) {
  const current = { state: device(actor), workspaces };
  current.publish = () => published(current.state, current.state);
  current.sync = async (others, openIds = []) => {
    const { workspaces: merged, observed, owned, ...counts } = await reconcileWorkspaces(
      current.state, throughChromeStorage(current.workspaces), others.map((other) => other.publish()), new Set(openIds));
    current.state = throughChromeStorage({ ...current.state, observed, owned });
    current.workspaces = throughChromeStorage(merged);
    return counts;
  };
  current.edit = (...suffixes) => {
    current.workspaces = current.workspaces.map((item) => item.id === WORKSPACE_ID ? { ...item, snapshot: {
      ...item.snapshot, tabs: suffixes.map((suffix) => workspace("", suffix).snapshot.tabs[0]),
    } } : item);
  };
  return current;
}

test("los campos que Chrome devuelve en otro orden no cuentan como un cambio", async () => {
  const first = installation("first", [workspace("Trabajo")]);
  const second = installation("second");
  await first.sync([]);
  for (let round = 0; round < 3; round++) {
    await second.sync([first]);
    await first.sync([second]);
  }
  assert.equal(first.workspaces.length, 1);
  assert.equal(second.workspaces.length, 1);
  assert.deepEqual(second.state.owned, {});
});

test("reconoce la huella guardada por la 0.6.2 sin publicar un cambio al actualizar", async () => {
  const saved = workspace("Trabajo");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(saved)));
  const first = installation("first", [saved]);
  await first.sync([]);
  const second = installation("second", [saved]);
  second.state.observed = { [WORKSPACE_ID]: { clock: { first: 1 }, fingerprint: Buffer.from(hash).toString("hex") } };
  await second.sync([first]);
  assert.deepEqual(second.state.owned, {});
});

test("navegar en un espacio abierto después de un conflicto no genera más copias", async () => {
  const first = installation("first", [workspace("Trabajo")]);
  const second = installation("second");
  await first.sync([]);
  await second.sync([first]);
  second.edit("/remote");
  await second.sync([first]);
  for (let step = 0; step < 5; step++) {
    first.edit("/", `/step-${step}`);
    await first.sync([second], [WORKSPACE_ID]);
    await second.sync([first]);
  }
  for (const { workspaces } of [first, second]) {
    assert.equal(workspaces.length, 2);
    assert.equal(workspaces.find(({ id }) => id === WORKSPACE_ID).snapshot.tabs[1].url, "https://example.test/step-4");
    assert.equal(workspaces.find(({ id }) => id !== WORKSPACE_ID).snapshot.tabs[0].url, "https://example.test/remote");
  }
});

test("un cambio simultáneo de pestaña activa no crea una copia y las copias no se copian", async () => {
  const saved = workspace("Trabajo");
  const first = installation("first", [saved]);
  const second = installation("second");
  first.edit("/a", "/b");
  await first.sync([]);
  await second.sync([first]);
  first.workspaces[0].snapshot.activeIndex = 1;
  second.edit("/b", "/a");
  await first.sync([]);
  await second.sync([first]);
  await first.sync([second]);
  assert.equal(second.workspaces.length, 1);
  assert.deepEqual(first.workspaces, second.workspaces);

  const copy = (url) => ({ ...workspace("Trabajo (conflicto)", url), id: "conflict-example" });
  const third = installation("third", [copy("/third")]);
  const fourth = installation("fourth", [copy("/fourth")]);
  await third.sync([]);
  await fourth.sync([third]);
  await third.sync([fourth]);
  assert.equal(third.workspaces.length, 1);
  assert.deepEqual(third.workspaces, fourth.workspaces);
});

test("dos equipos con el mismo espacio abierto resuelven igual y dejan de publicar revisiones", async () => {
  const first = installation("first", [workspace("Trabajo")]);
  const second = installation("second");
  await first.sync([]);
  await second.sync([first]);
  first.edit("/first");
  second.edit("/second");
  const exchange = async () => {
    // Cada equipo lee el documento que el otro publicó antes de esta sincronización.
    const [firstDocument, secondDocument] = [first.publish(), second.publish()];
    await first.sync([{ publish: () => secondDocument }], [WORKSPACE_ID]);
    await second.sync([{ publish: () => firstDocument }], [WORKSPACE_ID]);
  };
  await exchange();
  await exchange();
  await exchange();
  const revisions = JSON.stringify([first.publish(), second.publish()]);
  await exchange();
  assert.equal(JSON.stringify([first.publish(), second.publish()]), revisions);
  assert.equal(first.workspaces.length, 2);
  assert.equal(second.workspaces.length, 2);

  await first.sync([second]);
  await second.sync([first]);
  const contents = ({ workspaces }) => workspaces.map(({ id, snapshot }) => [id, snapshot.tabs[0].url]).sort();
  assert.deepEqual(contents(first), contents(second));
  assert.deepEqual(contents(first).map(([, url]) => url).sort(), ["https://example.test/first", "https://example.test/second"]);
});

test("reconoce la copia que creó una versión anterior para el mismo conflicto", async () => {
  const first = installation("first", [workspace("Trabajo", "/a")]);
  const second = installation("second", [workspace("Trabajo", "/b")]);
  await first.sync([]);
  await second.sync([]);
  const legacyIds = await Promise.all([first, second].map(async ({ workspaces: [saved] }) => {
    const { tabs, groups, activeIndex } = saved.snapshot;
    const content = JSON.stringify({ id: saved.id, name: saved.name, snapshot: {
      tabs: tabs.map(({ url, pinned, groupIndex }) => ({ url, pinned, groupIndex })), groups, activeIndex } });
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${saved.id}\n${content}`));
    return `conflict-${Buffer.from(hash).toString("hex")}`;
  }));
  first.workspaces.push(...legacyIds.map((id, index) => ({ ...workspace("Trabajo (conflicto)", index ? "/b" : "/a"), id })));
  await first.sync([second]);
  assert.equal(first.workspaces.length, 3);
});

test("eliminar una copia prevalece aunque otro equipo la vuelva a publicar, pero no si se renombró", async () => {
  const copy = { ...workspace("Trabajo (conflicto)"), id: "conflict-example" };
  for (const [name, remaining] of [["Trabajo (conflicto)", 0], ["Versión del lunes", 1]]) {
    const first = installation("first", [copy]);
    const second = installation("second");
    await first.sync([]);
    await second.sync([first]);
    first.workspaces = [];
    await first.sync([]);
    // Una versión anterior publica como edición propia la copia que acaba de recibir.
    second.workspaces = [{ ...copy, name, snapshot: { ...copy.snapshot, activeIndex: 0, tabs: workspace("", "/changed").snapshot.tabs } }];
    await second.sync([]);
    await first.sync([second]);
    await second.sync([first]);
    assert.equal(first.workspaces.length, remaining);
    assert.equal(second.workspaces.length, remaining);
  }
});
