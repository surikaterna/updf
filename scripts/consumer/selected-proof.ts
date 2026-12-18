import assert from "node:assert/strict";
import { execute } from "./install.js";
import { selectedBundle, selectedInput } from "./selected-bundles.js";
import { checkSelected, hasImage, selections, selectedSource, type SelectedResult } from "./selected-fixture.js";
import { typeConsumer } from "./types.js";

const types = {
  block: "text-flow.tsx",
  path: "text-flow-path.tsx",
  image: "selected-image.tsx",
  mixed: "text-flow-png.tsx",
};

export async function selectedProof(directory: string, png: boolean) {
  for (const name of selections.filter((name) => hasImage(name) === png)) {
    for (const bundler of [false, true]) {
      await typeConsumer(directory, [types[name]], bundler, false, (files) => {
        assert.ok(files.some((file) => file.endsWith("/text-flow.d.mts")));
        for (const file of files) selectedInput(name, file);
      });
    }
    await selectedBundle(directory, name, true);
  }
  if (!png) return;
  const result: SelectedResult = JSON.parse(
    await execute(
      directory,
      `
    import {createRequire} from 'node:module';
    const require = createRequire(import.meta.url);
    ${selectedSource("mixed", true)}
    console.log(JSON.stringify(await run()));
  `,
    ),
  );
  checkSelected("mixed", result);
}
