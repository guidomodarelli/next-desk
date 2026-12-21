import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { buildArchive, checkBuild } from "../scripts/store/package.mjs";
import { compareVersions } from "../scripts/store/version.mjs";

describe("Versiones de Chrome", () => {
  test("compara números, ceros implícitos y el cuarto componente", () => {
    assert.ok(compareVersions("0.10.0", "0.9.65535") > 0);
    assert.ok(compareVersions("2", "1.65535.65535.65535") > 0);
    assert.ok(compareVersions("1.2.3.1", "1.2.3") > 0);
    assert.equal(compareVersions("0.4", "0.4.0.0"), 0);
    assert.ok(compareVersions("1.1", "1.2") < 0);
  });

  for (const invalid of ["", "0.0", "0.01", "0.65536", "1.2.3.4.5", "1.0-beta", "1.2\n", 4]) {
    test(`rechaza la versión ${JSON.stringify(invalid)}`, () => {
      assert.throws(() => compareVersions(invalid, "1.0"), /Versión de Chrome inválida/);
    });
  }
});

function checkout(context) {
  const root = mkdtempSync(join(tmpdir(), "next-desk-store-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const write = (file, content) => writeFileSync(join(root, file), content);
  const build = (version) => {
    const manifest = JSON.stringify({ name: "Next Desk", version, manifest_version: 3 });
    write("manifest.template.json", manifest);
    write("extension/manifest.json", manifest);
  };

  mkdirSync(join(root, "extension/assets"), { recursive: true });
  git("init", "--quiet");
  build("0.4.0");
  write("extension/assets/panel.js", "anterior");
  git("add", "manifest.template.json", "extension/assets/panel.js");
  git("-c", "user.name=CI", "-c", "user.email=ci@example.org", "-c", "commit.gpgsign=false", "commit", "-qm", "Base");
  return { root, git, write, build, before: git("rev-parse", "HEAD") };
}

describe("Paquete de la tienda", () => {
  test("compara con la base de todo el push aunque la última confirmación conserve la versión", (context) => {
    const { root, before, build, git } = checkout(context);
    assert.deepEqual(checkBuild(root, before), { version: "0.4.0", increased: false });
    build("0.5.0");
    git("add", "manifest.template.json");
    git("-c", "user.name=CI", "-c", "user.email=ci@example.org", "-c", "commit.gpgsign=false", "commit", "-qm", "Versión");

    assert.deepEqual(checkBuild(root, before), { version: "0.5.0", increased: true });
    assert.equal(checkBuild(root, git("rev-parse", "HEAD")).increased, false);
  });

  test("impide retrocesos y una publicación sin referencia anterior", (context) => {
    const { root, before, build } = checkout(context);
    build("0.3.0");

    assert.throws(() => checkBuild(root, before), /retroceder/);
    assert.throws(() => checkBuild(root, "0".repeat(40)), /revisión anterior/);
  });

  test("bloquea un manifiesto que incluye la configuración de Drive local", (context) => {
    const { root, before, write } = checkout(context);
    write("extension/manifest.json", JSON.stringify({ version: "0.4.1", oauth2: { client_id: "local" } }));

    assert.throws(() => checkBuild(root, before), /plantilla pública/);
  });

  test("el ZIP guarda el resultado compilado y el manifiesto en la raíz, sin archivos locales", (context) => {
    const { root, write } = checkout(context);
    write(".env.local", "configuración personal");
    write("extension/privado.txt", "no versionado");
    write("extension/assets/panel.js", "compilado");
    const archive = join(root, "next-desk.zip");

    buildArchive(root, archive);

    const unzip = (...args) => execFileSync("unzip", args, { encoding: "utf8" });
    assert.deepEqual(unzip("-Z1", archive).trim().split("\n").sort(), ["assets/panel.js", "manifest.json"]);
    assert.equal(JSON.parse(unzip("-p", archive, "manifest.json")).version, "0.4.0");
    assert.equal(unzip("-p", archive, "assets/panel.js"), "compilado");
    assert.throws(() => buildArchive(root, archive), { code: "EEXIST" });
  });
});
