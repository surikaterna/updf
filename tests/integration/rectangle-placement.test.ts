import assert from "node:assert/strict";
import test from "node:test";
import { render } from "@updf/core";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import {
  Block,
  blockComponent,
  type BlockContent,
  createExtensions,
  defineBlockAdapter,
  Document,
  Flow,
  type FlowPlacement,
  layout,
  Paragraph,
} from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Table, tableExtension } from "@updf/tables";
import { createTextService } from "@updf/text";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};
const Left = floatable(Block);
const install = textFlow();
const heights = [23, 38, 19, 30];
const adapter = defineBlockAdapter({
  name: "test.nonuniform",
  validate: (_input) => ({}),
  measure: () => ({
    extent: heights.length,
    fragmentation: "splittable",
    naturalSize: { width: 120, height: 110 },
    sourceKeys: ["alpha", "beta", null, 42],
    next: ({ offset }) => ({ end: offset + 1, height: heights[offset]!, nodes: [] }),
  }),
});
const Custom = blockComponent(adapter);
const extensions = createExtensions([tableExtension, adapter]);
const story = h(Paragraph, { children: "Short" }, "story");

function table(key: string, count: number) {
  return h(
    Table,
    {
      columns: [{ width: 110 }],
      children: h(Table.Body, {
        children: Array.from({ length: count }, (_, i) =>
          h(Table.Row, { children: h(Table.Cell, { children: `Item ${i}` }) }, `${key}-row${i}`),
        ),
      }),
    },
    key,
  );
}
function run(selected: boolean, before: BlockContent, after: BlockContent, ...tail: BlockContent[]) {
  const marker = selected
    ? h(Left, { style: { width: 60, height: 24 }, children: null }, "float")
    : h(Block, { style: { height: 12 }, children: null }, "control");
  return layout(
    h(Document, {
      children: h(Flow, {
        extensions,
        pageSize: { width: 140, height: 80 },
        margins: { top: 10, left: 10, right: 10, bottom: 10 },
        children: [before, marker, story, after, ...tail],
      }),
    }),
    options,
    selected ? install : undefined,
  );
}
function bySibling(placements: readonly FlowPlacement[], index: number) {
  return placements.filter((p) => p.sourceIndex === index);
}
const units = (placements: readonly FlowPlacement[]) =>
  placements.map(({ sourceRange, sourceKeys, box }) => [sourceRange?.start, sourceRange?.end, sourceKeys, box.height]);

test("keyed tables before and after the rectangle retain row offsets, keys and empty ranges", () => {
  const args = [table("before", 6), table("after", 6), table("empty", 0)] as const;
  const ordinary = run(false, ...args);
  const selected = run(true, ...args);
  for (const index of [0, 3, 4]) {
    const mapped = bySibling(selected.placements, index);
    assert.deepEqual(units(mapped), units(bySibling(ordinary.placements, index)));
    assert.ok(mapped.length > 0);
    assert.ok(mapped.every((p) => p.sourcePath === `/document/children/children/${index}`));
  }
  assert.deepEqual(units(bySibling(selected.placements, 0)), [
    [0, 3, ["before-row0", "before-row1", "before-row2"], 54],
    [3, 6, ["before-row3", "before-row4", "before-row5"], 54],
  ]);
  assert.deepEqual(units(bySibling(selected.placements, 3)), [
    [0, 2, ["after-row0", "after-row1"], 36],
    [2, 5, ["after-row2", "after-row3", "after-row4"], 54],
    [5, 6, ["after-row5"], 18],
  ]);
  assert.deepEqual(units(bySibling(selected.placements, 4)), [[0, 0, [], 0]]);
  assert.ok(render(selected.document, options).length > 500);
});

test("custom width-only producers keep nonuniform repeated splits and unit keys on both sides", () => {
  const before = h(Custom, {}, "before-adapter");
  const after = h(Custom, {}, "after-adapter");
  const ordinary = run(false, before, after);
  const selected = run(true, before, after);
  const expected = [
    [0, 1, ["alpha"], 23],
    [1, 3, ["beta", null], 57],
    [3, 4, [42], 30],
  ];
  for (const index of [0, 3]) {
    assert.deepEqual(units(bySibling(ordinary.placements, index)), expected);
    assert.deepEqual(units(bySibling(selected.placements, index)), expected);
  }
  assert.deepEqual(
    bySibling(selected.placements, 1).map((p) => p.sourceKeys),
    [["float", "story"]],
  );
});
