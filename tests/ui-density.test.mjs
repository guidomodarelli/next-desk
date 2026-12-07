import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

const extension = resolve(import.meta.dirname, "../extension");
const viewports = [
  { width: 320, height: 740 },
  { width: 768, height: 740 },
];

/** Reads the metrics after Chrome has applied the shared and product styles. */
function headingMetrics(element) {
  const style = getComputedStyle(element);
  return { size: Number.parseFloat(style.fontSize), weight: Number(style.fontWeight) };
}

test("keeps Nova action metrics and separates the title, section and field label", { timeout: 25_000 }, async () => {
  const profile = await mkdtemp(resolve(tmpdir(), "nextdesk-ui-density-"));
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
    await panel.evaluate(async () => {
      const response = await chrome.runtime.sendMessage({
        type: "import",
        content: JSON.stringify({
          version: 1,
          workspaces: [{ name: "Planificación semanal", snapshot: { tabs: [], groups: [], activeIndex: 0 } }],
        }),
      });
      if (response.error) throw new Error(response.error);
    });
    const create = panel.getByRole("button", { name: "Nuevo espacio", exact: true });
    const finder = panel.getByRole("searchbox", { name: "Buscar espacios" });
    await finder.waitFor();
    await panel.evaluate(() => document.fonts.ready.then(() => true));

    for (const viewport of viewports) {
      await panel.setViewportSize(viewport);
      const action = await create.evaluate((element) => {
        const style = getComputedStyle(element);
        const groupStyle = getComputedStyle(element.parentElement);
        return {
          font: style.fontFamily.split(",")[0],
          size: style.fontSize,
          lineHeight: style.lineHeight,
          height: element.getBoundingClientRect().height,
          padding: style.paddingInline,
          gap: style.columnGap,
          radius: groupStyle.borderTopLeftRadius,
          loaded: document.fonts.check("500 14px Inter"),
        };
      });
      assert.deepEqual(action, {
        font: "Inter", size: "14px", lineHeight: "21px", height: 32, padding: "10px", gap: "6px", radius: "10px", loaded: true,
      });

      const title = await panel.getByRole("heading", { name: "Tus espacios" }).evaluate(headingMetrics);
      const section = await panel.getByRole("heading", { name: "General", exact: true }).evaluate(headingMetrics);
      const fieldLabel = await finder.evaluate((element) => {
        const style = getComputedStyle(element.labels[0]);
        return { size: Number.parseFloat(style.fontSize), weight: Number(style.fontWeight) };
      });
      assert.ok(title.size > section.size);
      assert.ok(section.size > fieldLabel.size ||
        (section.size === fieldLabel.size && section.weight > fieldLabel.weight));
      assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth), viewport.width);
    }
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
