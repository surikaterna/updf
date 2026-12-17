import assert from "node:assert/strict";
import test from "node:test";
import { DocumentError, type Limits, type NodeDefinition, render } from "@updf/core";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { Block, Document, Flow, layout, nativeInline, PageBreak, Paragraph, pt, Span } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { createTextService } from "@updf/text";
import { rectangle } from "../../../tests/fixtures/rectangle-flow.js";

const runtime = fontRuntime();
const service = createTextService({ runtime, defaultFont: "Helvetica" });
const options = { resources: { Helvetica: createHelvetica() }, providers: [fontProvider(runtime)], text: service };
const Left = floatable(Block);
const install = textFlow();
const code = (expected: string, path?: RegExp) => (error: unknown) =>
  error instanceof DocumentError &&
  error.diagnostics[0]?.code === expected &&
  (!path || path.test(error.diagnostics[0]?.path ?? ""));

function doc(children: unknown, width = 140, height = 120, top = 16, bottom = 8, side = 8) {
  return h(Document, {
    children: h(Flow, {
      pageSize: { width, height },
      margins: { top, right: side, bottom, left: side },
      children,
    } as never),
  });
}
function left(width = 68, height = 32) {
  return h(Left, { style: { width, height, backgroundColor: [0, 0, 1] }, children: null }, "float");
}
function para(children: string, size = 10) {
  return h(Paragraph, { children, style: { fontSize: size, lineHeight: pt(2) } }, `p-${size}`);
}
function directText(nodes: readonly NodeDefinition[]) {
  return nodes.flatMap((node) =>
    node.type === "paintGroup"
      ? node.children.flatMap((child) =>
          child.type === "richText"
            ? [
                {
                  x: node.transform?.[4],
                  y: node.transform?.[5],
                  width: node.clip?.width,
                  inkY: node.clip?.y ?? 0,
                  clipHeight: node.clip?.height ?? 0,
                  strings: child.paragraphs.flatMap((p) => p.runs.map((r) => r.text)),
                },
              ]
            : [],
        )
      : [],
  );
}
test("actual TSX layout defers the rectangle, preserves a styled Span and keeps authored keys through a new page", () => {
  const result = rectangle();
  assert.equal(result.pageCount, 4);
  const [before, visual, first, continued, second, pageBreak, after] = result.placements;
  assert.deepEqual(
    [before, visual, first, continued, second, pageBreak, after].map((p) => [
      p?.sourceIndex,
      p?.pageIndex,
      p?.sourceKeys,
    ]),
    [
      [0, 0, ["before"]],
      [1, 1, ["visual", "first"]],
      [2, 1, ["first"]],
      [2, 2, ["first"]],
      [3, 2, ["second"]],
      [4, 2, ["break"]],
      [5, 3, ["after"]],
    ],
  );
  const side = directText(result.document.pages[1]!.children);
  const tail = directText(result.document.pages[2]!.children);
  assert.deepEqual(
    side.map((row) => [row.x, row.y, Math.round(row.width!)]),
    [
      [76, 8, 56],
      [76, 20, 56],
      [76, 32, 56],
      [8, 44, 124],
      [8, 56, 124],
      [8, 68, 124],
    ],
  );
  assert.deepEqual(
    side.flatMap((row) => row.strings),
    ["One  two ", "three four ", "five six ", "seven eight", "Nine ten eleven twelve ", "thirteen fourteen fifteen "],
  );
  assert.deepEqual(
    tail.slice(0, 2).flatMap((row) => row.strings),
    ["sixteen seventeen ", "eighteen."],
  );
  assert.equal(Buffer.from(result.bytes.subarray(0, 5)).toString(), "%PDF-");
});
test("a later tight-leading source must clear even after a blocked zero-width side", () => {
  const authored = doc([left(124, 32), para("A"), para("B", 60)], 140, 180);
  const result = layout(authored, options, install);
  assert.deepEqual(
    result.placements.map((p) => p.sourceKeys),
    [["float"], ["p-10"], ["p-60"]],
  );
  const visual = result.placements[0]!;
  const bottom = visual.box.y + 32;
  const rows = directText(result.document.pages[0]!.children);
  assert.deepEqual(
    rows.flatMap((r) => r.strings),
    ["A", "B"],
  );
  assert.ok(visual.box.height > 32);
  for (const row of rows) assert.ok(row.y! + row.inkY >= bottom);
  assert.ok(render(result.document, options).length > 500);
});
test("distant tall ink does not widen the narrow prefix or reserve space on its page", () => {
  const run = (fontSize: number) =>
    layout(
      doc(
        [
          left(60, 24),
          h(
            Paragraph,
            {
              style: { fontSize: 10, lineHeight: 1.2 },
              children: ["word ".repeat(60), h(Span, { style: { fontSize }, children: "A" })],
            },
            "story",
          ),
        ],
        140,
        70,
        10,
        10,
        10,
      ),
      options,
      install,
    );
  const control = run(10);
  const tall = run(38);
  const narrow = (result: typeof tall) => directText(result.document.pages[0]!.children).filter((row) => row.x === 70);
  assert.equal(tall.placements[0]?.box.height, 24);
  assert.equal(narrow(tall).length, 2);
  assert.deepEqual(narrow(tall), narrow(control));
  assert.equal(tall.placements[1]?.pageIndex, 0);
  assert.equal(tall.placements.at(-1)?.pageIndex, 4);
  assert.equal(directText(tall.document.pages[4]!.children).at(-1)?.strings.at(-1), "A");
  assert.ok(render(tall.document, options).length > 500);
});
test("an unreachable clearance advances only after the complete prefix and preserves tiny suffix units", () => {
  const tiny = h(Paragraph, { style: { fontSize: 38, lineHeight: pt(1e-300) }, children: "A" }, "suffix");
  const prefix = left(120, 50);
  const bounds = [140, 110, 30, 30, 10] as const;
  const result = layout(doc([prefix, tiny], ...bounds), options, install);
  assert.deepEqual(
    result.placements.map((p) => [p.sourceIndex, p.pageIndex, p.sourceKeys, p.sourceRange]),
    [
      [0, 0, ["float"], { start: 0, end: 1 }],
      [1, 1, ["suffix"], { start: 0, end: 1 }],
    ],
  );
  assert.equal(result.placements[0]?.box.height, 50);
  assert.equal(result.placements[1]?.box.height, 1e-300);
  const [ink] = directText(result.document.pages[1]!.children);
  assert.equal(ink!.y! + ink!.inkY, 11);
  assert.ok(render(result.document, options).length > 500);
  assert.throws(
    () => layout(doc([prefix, tiny], ...bounds), { ...options, limits: { pages: 1 } }, install),
    code("LIMIT"),
  );
});
const fractionalBody = [140, 32.4, 10, 10, 10] as const;
function fractionalPrefix() {
  return [left(60, 12.4), h(Paragraph, { style: { fontSize: 10, lineHeight: pt(12.4) }, children: "A" }, "narrow")];
}
test("a terminal fractional prefix fits at the exact native body end without an advance", () => {
  const result = layout(doc(fractionalPrefix(), ...fractionalBody), { ...options, limits: { pages: 1 } }, install);
  assert.equal(result.pageCount, 1);
  assert.deepEqual(
    result.placements.map((p) => [p.sourceKeys, p.box.y, p.box.height]),
    [[["float", "narrow"], 10, 12.4]],
  );
  assert.deepEqual(directText(result.document.pages[0]!.children)[0]?.strings, ["A"]);
  assert.ok(render(result.document, options).length > 500);
});
test("a fractional prefix still advances for a suffix, but leaves an authored break to pagination", () => {
  const suffix = h(Paragraph, { style: { fontSize: 10, lineHeight: pt(1e-300) }, children: "B" }, "suffix");
  const withSuffix = layout(doc([...fractionalPrefix(), suffix], ...fractionalBody), options, install);
  assert.deepEqual(
    withSuffix.placements.map((p) => [p.sourceKeys, p.pageIndex]),
    [
      [["float", "narrow"], 0],
      [["suffix"], 1],
    ],
  );
  assert.equal(withSuffix.pageCount, 2);
  const ordinary = h(Block, { style: { height: 1 }, children: null }, "ordinary");
  const withBreak = layout(
    doc([...fractionalPrefix(), h(PageBreak, {}, "break"), ordinary], ...fractionalBody),
    options,
    install,
  );
  assert.deepEqual(
    withBreak.placements.map((p) => [p.sourceKeys, p.pageIndex]),
    [
      [["float", "narrow"], 0],
      [["break"], 0],
      [["ordinary"], 1],
    ],
  );
  assert.equal(withBreak.pageCount, 2);
});
test("terminal narrow ink overhang still reserves space before nonparticipating paint", () => {
  const prefix = [left(60, 2), para("g", 38)];
  assert.throws(() => layout(doc(prefix, 140, 62, 30, 30), options, install), code("LAYOUT_OVERSIZED"));
  const ordinary = h(Block, { style: { height: 1, backgroundColor: [1, 0, 0] }, children: null });
  const result = layout(doc([...prefix, ordinary], 140, 90, 30, 30), options, install);
  const [ink] = directText(result.document.pages[0]!.children);
  const edge = ink!.y! + (ink!.inkY + ink!.clipHeight);
  assert.ok(edge > 32);
  assert.equal(result.pageCount, 1);
  assert.ok(result.placements[1]!.box.y >= edge);
  assert.ok(render(result.document, options).length > 500);
});
test("a later tightly led row of the same suffix clears the rectangle on the current page", () => {
  const story = h(
    Paragraph,
    {
      style: { fontSize: 10, lineHeight: pt(2) },
      children: ["a\n", h(Span, { style: { fontSize: 38 }, children: "A" })],
    },
    "story",
  );
  const result = layout(doc([left(124, 24), story], 140, 140), options, install);
  const [first, second] = directText(result.document.pages[0]!.children);
  assert.equal(result.pageCount, 1);
  assert.deepEqual(first?.strings, ["a"]);
  assert.deepEqual(second?.strings, ["A"]);
  assert.ok(result.placements[0]!.box.height > 24);
  assert.ok(second!.y! + second!.inkY >= 40);
  assert.ok(render(result.document, options).length > 500);
  const tightBody = layout(doc([left(124, 44), story], 140, 80, 24, 6), options, install);
  assert.deepEqual(
    tightBody.placements.map((p) => [p.sourceIndex, p.pageIndex, p.lines]),
    [
      [0, 0, undefined],
      [1, 0, { start: 0, end: 1 }],
      [1, 1, { start: 1, end: 2 }],
    ],
  );
  assert.deepEqual(
    directText(tightBody.document.pages[1]!.children).flatMap((row) => row.strings),
    ["A"],
  );
  assert.ok(render(tightBody.document, options).length > 500);
});
test("the full-width background starts below a selected narrow descender", () => {
  const tail = h(
    Paragraph,
    {
      children: h(Span, { style: { backgroundColor: [1, 0, 0] }, children: "FULL WIDTH" }),
    },
    "background",
  );
  const result = layout(doc([left(101, 10), para("g", 38), tail], 140, 160, 30), options, install);
  const rows = directText(result.document.pages[0]!.children);
  assert.deepEqual(
    rows.map((r) => [r.x, r.strings.join("")]),
    [
      [109, "g"],
      [8, "FULL WIDTH"],
    ],
  );
  const [side, full] = rows;
  const sideBottom = side!.y! + (side!.inkY + side!.clipHeight);
  assert.ok(sideBottom > result.placements[0]!.box.y + 10);
  assert.ok(full!.y! >= sideBottom);
  const background = result.document.pages[0]!.children.find(
    (node) =>
      node.type === "paintGroup" &&
      node.children.some((child) => child.type === "rect" && child.paint?.fill?.[0] === 1),
  );
  assert.ok(background && background.type === "paintGroup");
  assert.ok(background.transform![5] >= sideBottom);
  assert.ok(render(result.document, options).length > 500);
});
test("a blocked indivisible narrow token is selected once at full width; full-width failure retains its key path", () => {
  const result = layout(doc([left(110), para("A"), para("indivisibleword", 12)]), options, install);
  const rows = directText(result.document.pages[0]!.children);
  assert.deepEqual(
    rows.map((r) => [r.x, r.strings.join("")]),
    [
      [118, "A"],
      [8, "indivisibleword"],
    ],
  );
  assert.throws(
    () => layout(doc([left(110), h(Paragraph, { children: "W".repeat(90) }, "blocked")]), options, install),
    code("TOKEN_OVERFLOW", /\/children\/1\/children$/u),
  );
});
test("missing and foreign installations, nesting, second markers and unsupported participating forms reject", () => {
  assert.throws(() => rectangle("missing"), code("VDOM_REGISTRY"));
  assert.throws(() => layout(doc([left(), para("A")]), options, {} as typeof install), code("VDOM_REGISTRY"));
  assert.throws(
    () => layout(doc([left(), para("A")]), options, [install, install] as unknown as typeof install),
    code("VDOM_REGISTRY"),
  );
  assert.throws(() => layout(doc([left(), left(), para("A")]), options, install), code("VDOM_HIERARCHY"));
  assert.throws(
    () => layout(doc(h(Block, { children: [left(), para("A")] })), options, install),
    code("VDOM_HIERARCHY"),
  );
  assert.throws(
    () => layout(doc([left(), h(Paragraph, { children: "A", keepTogether: true })]), options, install),
    code("VDOM_HIERARCHY"),
  );
  const icon = nativeInline({ advance: 1, ascent: 1, nodes: [] });
  assert.throws(
    () => layout(doc([left(), h(Paragraph, { children: icon })]), options, install),
    code("VDOM_HIERARCHY"),
  );
});
test("a fresh-page oversized rectangle and page budget errors identify the authored slice", () => {
  assert.throws(() => rectangle("short"), code("LAYOUT_OVERSIZED", /\/children\/1$/u));
  const authored = doc([h(Block, { style: { height: 50 }, children: null }), left(), para("A")], 140, 95);
  const limits: Limits = { pages: 1 };
  assert.throws(() => layout(authored, { ...options, limits }, install), code("LIMIT", /\/children\/1$/u));
});
test("the selected-work limit is not reset when a second paragraph starts", () => {
  const single = doc([left(), para("A")]);
  const multiple = doc([left(), para("A"), para("B")]);
  let low = 0;
  let high = 10_000;
  while (low < high) {
    const maxWork = Math.floor((low + high) / 2);
    try {
      layout(single, options, textFlow({ maxWork }));
      high = maxWork;
    } catch (error) {
      assert.ok(code("LIMIT")(error));
      low = maxWork + 1;
    }
  }
  assert.ok(layout(single, options, textFlow({ maxWork: low })).pageCount);
  assert.throws(() => layout(multiple, options, textFlow({ maxWork: low })), code("LIMIT"));
});
test("deferred tight lines share a background pass across authors and keep a split tail", () => {
  const colored = (key: string, children: string, backgroundColor: [number, number, number]) =>
    h(
      Paragraph,
      {
        style: { fontSize: 10, lineHeight: pt(2) },
        whiteSpace: "preserve",
        children: h(Span, { style: { backgroundColor }, children }),
      },
      key,
    );
  const before = h(Block, { style: { height: 94 }, children: null }, "before");
  const authored = doc([before, left(60, 4), colored("one", "A", [1, 0, 0]), colored("two", "B\nC", [0, 1, 0])]);
  const result = layout(authored, options, install);
  assert.deepEqual(
    result.placements.map((p) => [p.pageIndex, p.sourceKeys]),
    [
      [0, ["before"]],
      [1, ["float", "one", "two"]],
      [1, ["two"]],
    ],
  );
  const nodes = result.document.pages[1]!.children;
  const groups = nodes.filter((n) => n.type === "paintGroup").filter((n) => n.transform?.[4] === 68);
  assert.deepEqual(
    groups.map((g) => [g.children[0]?.type, g.transform?.[5]]),
    [
      ["rect", 16],
      ["rect", 18],
      ["richText", 16],
      ["richText", 18],
    ],
  );
  assert.deepEqual(
    directText(nodes).map((r) => [r.x, r.strings.join("")]),
    [
      [68, "A"],
      [68, "B"],
      [8, "C"],
    ],
  );
  assert.ok(render(result.document, options).length > 500);
});
