import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { build } from "esbuild";

const project = resolve(import.meta.dirname, "..");
const sharedUiRoots = ["src/reui/", "src/arc/"];

function vendorUiImports(inputs) {
  return Object.entries(inputs).flatMap(([from, input]) => {
    if (!from.startsWith("src/") || sharedUiRoots.some((root) => from.startsWith(root))) return [];

    return input.imports.flatMap((edge) => {
      const target = edge.original ?? edge.path;
      const isUiVendor = /^(@radix-ui\/|@base-ui\/|radix-ui(?:\/|$)|sonner(?:\/|$))/.test(target);
      return isUiVendor ? [{ from, target }] : [];
    });
  });
}

test("routes vendor UI dependencies through shared components in the shipped panel", async () => {
  const { metafile } = await build({
    absWorkingDir: project,
    entryPoints: ["src/panel.tsx"],
    jsx: "automatic",
    bundle: true,
    loader: { ".woff2": "file" },
    metafile: true,
    outdir: "extension/assets",
    write: false,
  });

  const violations = vendorUiImports(metafile.inputs);
  assert.deepEqual(violations, [], violations.map(({ from, target }) =>
    `ERROR: ${from} importa ${target} directamente. POR QUÉ: el ajuste compartido se pierde. CÓMO: usá o adaptá un componente de src/reui o src/arc.`
  ).join("\n"));
});

test("detects a runtime vendor import from a screen without flagging a shared adapter", async () => {
  const buildFixture = (sourcefile) => build({
    absWorkingDir: project,
    stdin: { contents: 'export const dialog = () => import("@radix-ui/react-dialog");', sourcefile },
    bundle: true,
    external: ["@radix-ui/react-dialog"],
    metafile: true,
    write: false,
  });

  const panel = await buildFixture("src/example-panel.tsx");
  const shared = await buildFixture("src/reui/example-dialog.tsx");

  assert.deepEqual(vendorUiImports(panel.metafile.inputs), [
    { from: "src/example-panel.tsx", target: "@radix-ui/react-dialog" },
  ]);
  assert.deepEqual(vendorUiImports(shared.metafile.inputs), []);
});
