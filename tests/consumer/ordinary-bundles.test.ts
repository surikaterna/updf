import assert from "node:assert/strict";
import test from "node:test";
import { checkGrowth, ordinaryInput } from "../../scripts/consumer/ordinary-bundles.js";

test("ordinary bundle budgets allow exactly 1 KiB of growth", () => {
  checkGrowth("probe", 1124, 100);
  assert.throws(() => checkGrowth("probe", 1125, 100), /probe: 1125 B .*limit 1124/u);
});

test("ordinary inputs reject optional implementations even when tree-shaken", () => {
  for (const graph of ["visited", "retained"]) {
    for (const file of [
      "layout/dist/flow-compiler",
      "layout/dist/rectangle-lines",
      "layout/dist/text-flow-path",
      "layout/dist/path-placement",
      "layout/dist/occupied-band",
      "layout/dist/band-geometry",
      "layout/dist/png-band",
      "png/dist/alpha",
      "text/dist/internal-inline-continuation",
      "text/dist/inline-capture",
    ]) {
      const path = `node_modules/@updf/${file}.js`;
      assert.throws(() => ordinaryInput(graph, path.replaceAll("/", "\\")), { name: "AssertionError" }, path);
    }
    ordinaryInput(graph, "node_modules/@updf/layout/dist/flow-installation.js");
    ordinaryInput(graph, "node_modules/@updf/text/dist/wrap-selector.js");
  }
});
