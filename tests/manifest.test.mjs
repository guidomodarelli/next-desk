import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { promisify } from "node:util";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { DRIVE_SYNC_SCOPE } from "../extension/drive-sync/model.js";
import { localClientId, writeManifest } from "../scripts/manifest.mjs";

test("la configuración local reemplaza solo el cliente OAuth de la tienda", async (context) => {
  const root = await mkdtemp(resolve(tmpdir(), "next-desk-manifest-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const settings = resolve(root, ".env.local");
  const clientId = "test.apps.googleusercontent.com";
  const build = async () => {
    await writeManifest(root, await localClientId(root));
    return JSON.parse(await readFile(resolve(root, "manifest.json"), "utf8"));
  };

  const base = await build();
  assert.match(base.oauth2.client_id, /\.apps\.googleusercontent\.com$/);
  assert.deepEqual(base.oauth2.scopes, [DRIVE_SYNC_SCOPE]);
  assert.ok(base.permissions.includes("identity"));
  assert.ok(base.permissions.includes("alarms"));
  // Un permiso de host nuevo desactivaría la extensión hasta que cada usuario lo acepte.
  assert.equal(base.host_permissions, undefined);
  assert.equal(base.key, undefined);

  await writeFile(settings, `NEXT_DESK_GOOGLE_CLIENT_ID="${clientId}"\nNEXT_DESK_EXTENSION_KEY=ignored\n`);
  const configured = await build();
  assert.deepEqual(configured, { ...base, oauth2: { ...base.oauth2, client_id: clientId } });
  assert.deepEqual(await build(), configured);

  await writeFile(settings, "NEXT_DESK_GOOGLE_CLIENT_ID=invalid");
  await assert.rejects(build, /NEXT_DESK_GOOGLE_CLIENT_ID/);
  assert.deepEqual(JSON.parse(await readFile(resolve(root, "manifest.json"), "utf8")), configured);
  await rm(settings);
  assert.deepEqual(await build(), base);
});

test("el empaquetado usa el cliente de distribución y conserva la instalación local", async (context) => {
  const root = await mkdtemp(resolve(tmpdir(), "next-desk-distribution-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  for (const entry of ["extension", "scripts", "manifest.template.json", "package.json"]) {
    await cp(resolve(import.meta.dirname, "..", entry), resolve(root, entry), { recursive: true });
  }
  const local = resolve(root, "extension/manifest.json");
  await rm(local, { force: true });
  await writeFile(resolve(root, ".env.local"), "NEXT_DESK_GOOGLE_CLIENT_ID=local.apps.googleusercontent.com");
  const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey
    .export({ type: "spki", format: "der" }).toString("base64");
  const clientId = "distribution.apps.googleusercontent.com";
  const options = {
    cwd: root,
    env: { ...process.env, NEXT_DESK_DRIVE_TARGET: "", NEXT_DESK_GOOGLE_CLIENT_ID: clientId, NEXT_DESK_EXTENSION_KEY: key },
  };
  const run = promisify(execFile);
  await run(process.execPath, ["scripts/prepare-drive.mjs", "--local"], options);
  const original = await readFile(local, "utf8");
  assert.equal(JSON.parse(original).oauth2.client_id, "local.apps.googleusercontent.com");
  await run(process.execPath, ["scripts/prepare-drive.mjs"], options);
  const packaged = JSON.parse(await readFile(resolve(root, "dist/next-desk-drive/manifest.json"), "utf8"));
  assert.equal(packaged.oauth2.client_id, clientId);
  assert.equal(packaged.key, key);
  assert.equal(await readFile(local, "utf8"), original);
});
