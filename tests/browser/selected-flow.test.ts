import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import test from "node:test";
import { chromium, type Browser } from "playwright";
import { install, pack, absent } from "../../scripts/consumer/install.js";
import { selectedBundle } from "../../scripts/consumer/selected-bundles.js";
import {
  checkSelected,
  hasImage,
  selections,
  type SelectedResult,
  type Selection,
} from "../../scripts/consumer/selected-fixture.js";

test("packed selected text flow renders in Chromium before and after minification", async (t) => {
  const packs = await mkdtemp("/tmp/opencode/selected-");
  t.after(() => rm(packs, { recursive: true, force: true }));
  const paths = [];
  for (const name of ["core", "layout-boxes", "fonts", "text", "layout"])
    paths.push(await pack(`packages/${name}`, packs));
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_CHROMIUM ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  for (const png of [false, true]) {
    if (png) paths.push(await pack("packages/png", packs));
    const directory = await install(paths);
    t.after(() => rm(directory, { recursive: true, force: true }));
    if (!png) await absent(directory, ["@updf/png"]);
    for (const name of selections.filter((name) => hasImage(name) === png)) {
      const raw = await render(browser, directory, name, false);
      assert.deepEqual(await render(browser, directory, name, true), raw);
    }
  }
});

async function render(browser: Browser, directory: string, name: Selection, minify: boolean) {
  const code = await selectedBundle(directory, name, minify);
  const page = await browser.newPage();
  try {
    const result = await page.evaluate<SelectedResult>(`${code}\nselected.run()`);
    checkSelected(name, result);
    return result;
  } finally {
    await page.close();
  }
}
