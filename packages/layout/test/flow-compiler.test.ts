import assert from "node:assert/strict";
import test from "node:test";
import { render } from "@updf/core";
import type { InlineLine } from "@updf/core/internal";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { createTextService } from "@updf/text";
import { blockIdentity } from "../src/content-data.js";
import { visual } from "../src/flow-visual.js";
import { floatable, textFlow } from "../src/text-flow.js";
import { Block, Document, Flow, layout, Paragraph, pt } from "../src/index.js";
import { candidateSlot, sideLine } from "../src/rectangle-lines.js";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};

function changing(visualX: number) {
  return visual((marker, geometry, cursorWork) => {
    const slots = new Map<InlineLine, { x: number; width: number }>();
    return {
      node: { ...marker, value: { ...marker.value, identity: blockIdentity } },
      prepare: () => ({
        type: "fixed",
        width: geometry.body.width - visualX,
        height: 48,
        children: [{ type: "rect", x: 0, y: 0, width: 4, height: 4, paint: { fill: [0, 0, 1], stroke: null } }],
      }),
      placement: {
        visualX,
        cursorWork,
        select(owner, source, available, operation, top, position) {
          assert.equal(available, visualX);
          if (top >= 24) return undefined;
          const trial = sideLine(owner, source, 36, operation)!;
          const slot = candidateSlot(position, trial);
          assert.deepEqual([slot.offset, slot.end, slot.height], [top, top + 12, 12]);
          assert.equal(slot.clip.width, 36);
          const width = top ? 64 : 48;
          const row = sideLine(owner, source, width, operation)!;
          assert.equal(row.start, trial.start);
          slots.set(row.measured, { x: geometry.horizontal.start + (top ? 16 : 32), width });
          return row;
        },
        slots,
      },
    };
  });
}

for (const x of [0, 24]) {
  const token = changing(x);
  test(`changing intervals retry without consuming text, then block into the full suffix (drawing x=${x})`, () => {
    const paragraph = (children: string, key: string) =>
      h(Paragraph, { children, style: { fontSize: 10, lineHeight: pt(12) } }, key);
    const ordinary = (key: string) => h(Block, { style: { height: 4 }, children: null }, key);
    const children = [
      ordinary("before"),
      h(floatable(token), { style: { width: 120 - x, height: 48 }, children: null }, "marker"),
      paragraph("one", "intro"),
      paragraph("two\nthree", "story"),
      paragraph("four", "tail"),
      ordinary("after"),
    ];
    const flow = h(Flow, {
      pageSize: { width: 140, height: 140 },
      margins: { left: 10, right: 10, top: 10, bottom: 10 },
      children,
    } as never);
    const result = layout(h(Document, { children: flow }), options, textFlow({ visuals: [token] }));
    assert.deepEqual(
      result.placements.map((p) => [p.sourceIndex, p.sourceKeys]),
      [
        [0, ["before"]],
        [1, ["marker", "intro", "story"]],
        [3, ["story"]],
        [4, ["tail"]],
        [5, ["after"]],
      ],
    );
    const groups = result.document.pages[0]!.children.filter((n) => n.type === "paintGroup");
    assert.equal(groups.find((g) => g.children[0]?.type === "rect")?.transform?.[4], 10 + x);
    assert.deepEqual(
      groups.filter((g) => g.clip).map((group) => [group.transform?.[4], group.transform?.[5], group.clip?.width]),
      [
        [42, 14, 48],
        [26, 26, 64],
        [10, 62, result.placements[1]!.box.width],
        [10, 74, result.placements[1]!.box.width],
      ],
    );
    assert.deepEqual(
      groups.flatMap((g) =>
        g.children.flatMap((n) =>
          n.type === "richText" ? n.paragraphs.flatMap((p) => p.runs.map((r) => r.text)) : [],
        ),
      ),
      ["one", "two", "three", "four"],
    );
    assert.ok(render(result.document, options).length > 500);
  });
}
