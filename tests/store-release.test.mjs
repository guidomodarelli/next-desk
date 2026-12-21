import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import { chromeWebStore, StoreError } from "../scripts/store/client.mjs";
import { release } from "../scripts/store/release.mjs";

const settings = {
  publisherId: "12345678-1234-1234-1234-123456789012",
  extensionId: "abcdefghijklmnopabcdefghijklmnop",
  token: "credencial-de-prueba",
};
const itemPath = `/v2/publishers/${settings.publisherId}/items/${settings.extensionId}`;
const archive = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff]);
const version = "0.5.0";
const revision = (state, crxVersion) => ({ state, distributionChannels: [{ crxVersion }] });
const published = { publishedItemRevisionStatus: revision("PUBLISHED", "0.4.0") };
const uploaded = { uploadState: "SUCCEEDED", crxVersion: version };
const accepted = { state: "PENDING_REVIEW" };

/** Sirve respuestas de la tienda en localhost y registra las operaciones HTTP reales. */
async function storeFixture(context, ...responses) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({
      method: request.method,
      path: request.url,
      authorized: request.headers.authorization === `Bearer ${settings.token}`,
      type: request.headers["content-type"],
      body: Buffer.concat(chunks),
    });
    const fixture = responses.shift() ?? { httpStatus: 500 };
    response.writeHead(fixture.httpStatus ?? 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(fixture));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => server.close());
  const store = chromeWebStore(settings, (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, "https://chromewebstore.googleapis.com");
    return fetch(`http://127.0.0.1:${server.address().port}${target.pathname}`, options);
  });
  return { store, requests };
}

describe("Publicación de Next Desk", () => {
  test("la verificación manual consulta la ficha aun cuando la versión local es mayor", async (context) => {
    const { store, requests } = await storeFixture(context, published);

    assert.match(await release(store, version), /Versión pública \*\*0\.4\.0/);
    assert.deepEqual(requests.map(({ method, path }) => [method, path]), [["GET", `${itemPath}:fetchStatus`]]);
  });

  test("sube el ZIP y pide revisión con publicación al aprobar y advertencias bloqueantes", async (context) => {
    const { store, requests } = await storeFixture(context, published, uploaded, accepted);

    const outcome = await release(store, version, archive);

    assert.match(outcome, /en revisión/);
    assert.deepEqual(requests.map(({ method, path }) => [method, path]), [
      ["GET", `${itemPath}:fetchStatus`],
      ["POST", `/upload${itemPath}:upload`],
      ["POST", `${itemPath}:publish`],
    ]);
    assert.ok(requests.every((request) => request.authorized));
    assert.equal(requests[1].type, "application/zip");
    assert.deepEqual(requests[1].body, archive);
    assert.equal(requests[2].type, "application/json");
    assert.deepEqual(JSON.parse(requests[2].body), { publishType: "DEFAULT_PUBLISH", blockOnWarnings: true });
  });

  test("una carga asíncrona consulta el estado sin volver a mandar el ZIP", async (context) => {
    const { store, requests } = await storeFixture(context, published, { uploadState: "IN_PROGRESS" },
      { ...published, lastAsyncUploadState: "SUCCEEDED" }, { state: "PUBLISHED" });

    assert.match(await release(store, version, archive), /publicó/);
    assert.deepEqual(requests.map((request) => request.path.split(":").at(-1)), ["fetchStatus", "upload", "fetchStatus", "publish"]);
  });

  test("un segundo intento de una versión ya enviada evita otra carga", async (context) => {
    const { store, requests } = await storeFixture(context, {
      ...published, submittedItemRevisionStatus: revision("PENDING_REVIEW", version),
    });

    assert.match(await release(store, version, archive), /ya está en revisión/);
    assert.equal(requests.length, 1);
  });

  test("un reintento antiguo no cambia una versión pública igual o más nueva", async (context) => {
    const { store, requests } = await storeFixture(context, published, published);

    assert.match(await release(store, "0.4", archive), /omitió/);
    assert.match(await release(store, "0.3.1", archive), /omitió/);
    assert.deepEqual(requests.map((request) => request.method), ["GET", "GET"]);
  });

  for (const [reason, change, code] of [
    ["otra revisión en curso", { submittedItemRevisionStatus: revision("PENDING_REVIEW", "0.4.1") }, "submission-conflict"],
    ["una publicación aplazada", { submittedItemRevisionStatus: revision("STAGED", version) }, "submission-conflict"],
    ["un rechazo de la misma versión", { submittedItemRevisionStatus: revision("REJECTED", version) }, "submission-conflict"],
    ["una carga en curso", { lastAsyncUploadState: "IN_PROGRESS" }, "upload-conflict"],
    ["una advertencia de políticas", { warned: true }, "store-blocked"],
    ["un canal desconocido", { publishedItemRevisionStatus: { state: "PUBLISHED" } }, "unknown-version"],
  ]) {
    test(`evita sobrescribir la ficha ante ${reason}`, async (context) => {
      const { store, requests } = await storeFixture(context, { ...published, ...change });

      await assert.rejects(release(store, version, archive), { code });
      assert.deepEqual(requests.map((request) => request.method), ["GET"]);
    });
  }

  for (const [reason, response] of [
    ["un paquete distinto", { ...uploaded, crxVersion: "0.4.1" }],
    ["una carga fallida", { uploadState: "FAILED" }],
    ["una respuesta sin estado", {}],
  ]) {
    test(`no envía a revisión ante ${reason}`, async (context) => {
      const { store, requests } = await storeFixture(context, published, response);

      await assert.rejects(release(store, version, archive), { code: "upload-mismatch" });
      assert.equal(requests.length, 2);
    });
  }

  test("no anuncia éxito ni reintenta si Google no confirma el envío", async (context) => {
    const { store, requests } = await storeFixture(context, published, uploaded, { state: "REJECTED" });

    await assert.rejects(release(store, version, archive), { code: "publish-unknown" });
    assert.equal(requests.length, 3);
  });

  for (const [httpStatus, code] of [[400, "rejected"], [403, "authorization"], [429, "rate-limit"], [503, "unavailable"]]) {
    test(`el error HTTP ${httpStatus} conserva la operación y omite datos de Google`, async (context) => {
      const { store, requests } = await storeFixture(context, published, uploaded, {
        httpStatus, error: { message: `timeout: ${settings.token} correo@example.org` },
      });

      await assert.rejects(release(store, version, archive), (error) => {
        assert.ok(error instanceof StoreError);
        assert.equal(error.code, code);
        assert.match(error.message, /POST .*:publish/);
        assert.ok(error.message.includes(`HTTP ${httpStatus}`));
        assert.doesNotMatch(error.message, /credencial-de-prueba|correo@|timeout/);
        return true;
      });
      assert.equal(requests.length, 3);
    });
  }

  test("un timeout de red mantiene la causa privada sin exponerla en el mensaje", async () => {
    const cause = new DOMException(settings.token, "TimeoutError");
    const store = chromeWebStore(settings, async () => { throw cause; });

    await assert.rejects(release(store, version, archive), (error) => {
      assert.equal(error.code, "timeout");
      assert.equal(error.cause, cause);
      assert.doesNotMatch(error.message, /credencial-de-prueba/);
      return true;
    });
  });

  test("no inicia solicitudes si la configuración está incompleta", () => {
    assert.throws(() => chromeWebStore({ ...settings, extensionId: "../otra-ficha" }), { code: "configuration" });
    assert.throws(() => chromeWebStore({ ...settings, token: "" }), { code: "configuration" });
  });
});
