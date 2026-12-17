import assert from "node:assert/strict";
import test from "node:test";
import { selectedInput } from "../../scripts/consumer/selected-bundles.js";

test("selected flow rejects opposite leaf resolution, implementation and declaration leaks", () => {
  for (const path of ["@updf/png/alpha", "@updf/layout/text-flow-png", "./png-band.js", "./text-flow-png.d.ts"]) {
    assert.throws(() => selectedInput("path", path), assert.AssertionError);
    assert.throws(() => selectedInput("block", path), assert.AssertionError);
  }
  for (const path of ["@updf/layout/text-flow-path", "./occupied-band.js", "./text-flow-path.d.mts"]) {
    assert.throws(() => selectedInput("image", path), assert.AssertionError);
    assert.throws(() => selectedInput("block", path), assert.AssertionError);
  }
  for (const path of ["./band-geometry.js", "./path-placement.js"]) {
    assert.throws(() => selectedInput("block", path), assert.AssertionError);
    selectedInput("image", path);
  }
});
