import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { DocumentError, render } from "@updf/core";
import { createDrawingLayoutOperation, claimInlineGrant, inlineResource } from "@updf/core/internal-drawing";
import { createOwnedResource, ownedResourceBytes } from "@updf/core/resources";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { createTextService } from "@updf/text";
import { Block, Document, Flow, layout, Paragraph, pt } from "@updf/layout";
import { bits, dyadic } from "@updf/layout-boxes/numeric";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
import { Image } from "@updf/layout/text-flow-png";
import { prepareFlowPng } from "@updf/png/alpha";
import { pngProvider, preparePng } from "@updf/png";
import { chunk, container, failure, header } from "../../png/test/helpers.js";

const mask = ["0100", "0010", "1000", "0100"];
function bytes(rows: string[]) {
  const raw = rows.flatMap((row) => [0, ...[...row].flatMap((bit) => [0, Number(bit) * 255])]);
  return container(header(4, 4, rows.length), chunk("IDAT", deflateSync(Buffer.from(raw))), chunk("IEND"));
}
const runtime = fontRuntime();
const image = await prepareFlowPng(bytes(mask));
const full = await prepareFlowPng(bytes(["1111"]));
const resources = { Helvetica: createHelvetica(), image, alias: image, full };
const options = {
  resources,
  providers: [fontProvider(runtime), pngProvider()],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};
const Float = floatable(Image);
const props = { resource: "image", width: 64, height: 64 };
const marker = (input: unknown = props) => h(Float, input as never, "image");
const story = (children = "A", key = "story") =>
  h(Paragraph, { children, whiteSpace: "preserve", style: { fontSize: 10, lineHeight: pt(12) } }, key);
const flow = (children: unknown[], top = 10) =>
  h(Flow, {
    pageSize: { width: 148, height: Math.max(top + 110, top * 2) },
    margins: { top, bottom: 10, left: 10, right: 10 },
    children,
  } as never);
const doc = (...children: ReturnType<typeof flow>[]) => h(Document, { children });
const one = (input: unknown = props) => doc(flow([marker(input), story()]));

const commands = [
  { type: "move", x: 0, y: 0 },
  { type: "line", x: 64, y: 0 },
  { type: "line", x: 64, y: 64 },
  { type: "close" },
] as const;
const shape = () => h(floatable(Path), { commands }, "path");

test("one installation admits all three roles across sections, never two in a Flow", () => {
  const rect = h(floatable(Block), { style: { width: 64, height: 64 }, children: null }, "rect");
  const block = doc(flow([rect, story()]));
  assert.deepEqual(layout(block, options, textFlow({ visuals: [] })), layout(block, options, textFlow()));
  for (const visuals of [
    [Path, Image],
    [Image, Path],
  ]) {
    const install = textFlow({ visuals });
    const nodes = [rect, ...visuals.map((token) => (token === Image ? marker() : shape()))];
    const input = doc(...nodes.map((node) => flow([node, story()])));
    const result = layout(input, options, install);
    assert.equal(result.document.pages.length, 3);
    assert.match(Buffer.from(render(result.document, options)).toString("latin1"), /\/SMask /u);
    failure(
      () => layout(doc(flow([shape(), story(), marker(), story("B", "other")])), options, install),
      "VDOM_HIERARCHY",
    );
  }
});

test("selection captures only dense own data and authenticated tokens", () => {
  const trap = { configurable: true, enumerable: true, get: () => assert.fail("getter invoked") };
  for (const token of [Path, Image]) {
    assert.equal(Object.getPrototypeOf(token), null);
    assert.deepEqual(Reflect.ownKeys(token), []);
    for (const fake of [Block, Object.create(token), { ...token }, new Proxy(token, {}), { strategy: trap.get }])
      failure(() => textFlow({ visuals: [fake] }), "VDOM_REGISTRY");
  }
  for (const visuals of [
    undefined,
    null,
    {},
    [Path, Path],
    [Image, Path, Image],
    Array(1),
    [undefined],
    Object.defineProperty([Image], 0, trap),
    Object.defineProperty([Image], 0, { enumerable: false }),
    Object.assign([Image], { extra: true }),
    Object.defineProperty([Image], Symbol.iterator, trap),
  ])
    assert.throws(() => textFlow({ visuals } as never), DocumentError);
  for (const input of [
    Object.defineProperty({}, "visuals", trap),
    Object.defineProperty({}, "visuals", { value: [Image] }),
  ])
    failure(() => textFlow(input), "TYPE");
  try {
    Object.defineProperty(Object.prototype, "visuals", trap);
    failure(() => layout(one(), options, textFlow()), "VDOM_REGISTRY");
  } finally {
    Reflect.deleteProperty(Object.prototype, "visuals");
  }
  const visuals = [Image];
  const install = textFlow({ visuals });
  visuals.length = 0;
  assert.ok(layout(one(), options, install));
  failure(() => layout(doc(flow([shape(), story()])), options, install), "VDOM_REGISTRY");
});

test("the grant resolves captured bindings only until claim or expiry", () => {
  const mutable = { ...resources };
  const op = createDrawingLayoutOperation({ ...options, resources: mutable });
  mutable.image = full;
  const expired = op.openInline("/", (grant) => {
    assert.equal(inlineResource(grant, "image", "/"), image);
    failure(() => inlineResource({ ...grant }, "image", "/"), "MEASUREMENT_CONTEXT");
    claimInlineGrant(grant, "/");
    failure(() => inlineResource(grant, "image", "/"), "MEASUREMENT_CONTEXT");
    return grant;
  });
  failure(() => inlineResource(expired, "image", "/"), "MEASUREMENT_CONTEXT");
  op.openInline("/", (grant) => {
    op.close();
    failure(() => inlineResource(grant, "image", "/"), "MEASUREMENT_CONTEXT");
  });
});

test("nominal installations and captured images only; ordinary rectangles remain compatible", async () => {
  assert.ok(Object.isFrozen(Image));
  for (const fake of [{}, Object.create(Image), new Proxy(Image, {}), { ...Image }])
    failure(() => floatable(fake), "VDOM_REGISTRY");
  for (const install of [
    undefined,
    textFlow(),
    textFlow({ visuals: [Path] }),
    Object.create(textFlow({ visuals: [Image] })),
  ])
    failure(() => layout(one(), options, install), "VDOM_REGISTRY");
  const path = h(floatable(Path), { commands: [] });
  failure(() => layout(doc(flow([path, story()])), options, textFlow({ visuals: [Image] })), "VDOM_REGISTRY");
  const rect = h(floatable(Block), { style: { width: 64, height: 64 }, children: null });
  const input = doc(flow([rect, story()]));
  assert.deepEqual(layout(input, options, textFlow({ visuals: [Image] })), layout(input, options, textFlow()));
  for (const other of [await preparePng(bytes(mask)), createOwnedResource(image.metadata), resources.Helvetica]) {
    const wrong = { ...options, resources: { ...resources, image: other } };
    failure(() => layout(one(), wrong, textFlow({ visuals: [Image], maxWork: 0 })), "RESOURCE");
  }
});

test("exact dimensions, named binding and strict own data snapshots", () => {
  const original = { ...props };
  const captured = one(original);
  Object.assign(original, { resource: "full", width: 128 });
  assert.deepEqual(
    layout(captured, options, textFlow({ visuals: [Image] })),
    layout(one(), options, textFlow({ visuals: [Image] })),
  );
  const trap = { get: () => assert.fail("getter invoked"), enumerable: true };
  for (const input of [
    {},
    Object.create(props),
    Object.defineProperty({ ...props }, "width", trap),
    ...["children", "mask", "style", "transform", "src", "onLoad"].map((key) => ({ ...props, [key]: null })),
    ...[undefined, "middle"].map((side) => ({ ...props, side })),
    ...["missing", "https://example.org", new Uint8Array()].map((resource) => ({ ...props, resource })),
    ...["width", "height"].flatMap((key) =>
      [0, -Number.MIN_VALUE, Infinity, NaN, "1", undefined].map((value) => ({ ...props, [key]: value })),
    ),
  ])
    assert.throws(() => layout(one(input), options, textFlow({ visuals: [Image] })), DocumentError);
});

test("render resolves the image name again without reflowing the fixed document", () => {
  const bound = { ...options, resources: Object.freeze({ ...resources }) };
  const { document } = layout(one(), bound, textFlow({ visuals: [Image] }));
  const original = render(document, bound);
  const swapped = render(document, { ...bound, resources: { ...bound.resources, image: full } });
  assert.notDeepEqual(swapped, original);
  assert.deepEqual(render(document, bound), original);
});

test("aliases share one image and soft mask per render and one resource charge", () => {
  const sections = ["image", "alias", "image"].map((resource) => flow([marker({ ...props, resource }), story()]));
  const size = ownedResourceBytes(image) + ownedResourceBytes(full) + ownedResourceBytes(resources.Helvetica);
  const limited = { ...options, limits: { resourceBytes: size } };
  const result = layout(doc(...sections), limited, textFlow({ visuals: [Image] }));
  failure(
    () => layout(doc(...sections), { ...options, limits: { resourceBytes: size - 1 } }, textFlow({ visuals: [Image] })),
    "LIMIT",
  );
  for (let i = 0; i < 2; i++) {
    const pdf = Buffer.from(render(result.document, limited)).toString("latin1");
    assert.equal(pdf.match(/\/SMask /gu)?.length, 1);
    assert.equal(pdf.match(/\/Subtype \/Image/gu)?.length, 2);
    assert.equal(pdf.match(/64 0 0 -64 0 64 cm/gu)?.length, 3);
  }
});

test("projection work accumulates across Flow sections, not repeated layout calls", async () => {
  const tall = await prepareFlowPng(bytes(Array<string>(16384).fill("0100")));
  const bound = { ...options, resources: { ...resources, image: tall } };
  const run = (count: number, install: ReturnType<typeof textFlow>) =>
    layout(doc(...Array.from({ length: count }, () => flow([marker(), story()]))), bound, install);
  const install = textFlow({ visuals: [Image, Path], maxWork: 8192 });
  const mixed = doc(flow([marker(), story()]), flow([shape(), story()]), flow([marker(), story()]));
  assert.throws(() => layout(mixed, bound, install), /PNG operation projection work/u);
  assert.ok(layout(mixed, bound, textFlow({ visuals: [Path, Image], maxWork: 16384 })));
  assert.ok(run(1, install));
  assert.throws(() => run(2, install), /PNG operation projection work/u);
  assert.ok(run(1, install));
  assert.ok(run(2, textFlow({ visuals: [Image], maxWork: 16384 })));
  assert.throws(() => run(1, textFlow({ visuals: [Image], maxWork: 4096 })), /PNG band work/u);
});

test("inherited projection counters and translated heights cannot affect a layout", () => {
  const trap = { configurable: true, get: () => assert.fail("inherited state read") };
  const path = doc(flow([h(floatable(Path), { commands }), story()]));
  try {
    Object.defineProperties(Object.prototype, { pngProjectionWork: trap, translatedHeight: trap });
    assert.ok(layout(path, options, textFlow({ visuals: [Path] })));
    assert.ok(layout(one(), options, textFlow({ visuals: [Image] })));
  } finally {
    Reflect.deleteProperty(Object.prototype, "pngProjectionWork");
    Reflect.deleteProperty(Object.prototype, "translatedHeight");
  }
});

function clippedRows(result: ReturnType<typeof layout>) {
  return result.document.pages.flatMap((page, index) =>
    page.children.flatMap((node) => {
      if (node.type !== "paintGroup" || !node.clip || !node.transform) return [];
      const { transform, clip } = node;
      const text = node.children
        .flatMap((child) =>
          child.type === "richText" ? child.paragraphs.flatMap((p) => p.runs.map((r) => r.text)) : [],
        )
        .join("");
      return [
        { index, text, x: transform[4] + clip.x, y: transform[5] + clip.y, width: clip.width, height: clip.height },
      ];
    }),
  );
}

const words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen ".repeat(3);
const exact = (n: number) => dyadic(bits(n));
for (const side of ["left", "right"] as const) {
  for (const occupied of [false, true]) {
    test(`${side}: terminal image clears ordinary paint on a ${occupied ? "used" : "fresh"} page`, () => {
      for (const [origin, height, end] of [
        [16, 16, 32],
        [16, 16.000000000000004, 32.00000000000001],
        [2 ** 53, 13, 2 ** 53 + 14],
      ] as const) {
        const before = h(Block, { style: { height: 8 }, children: null }, "before");
        const after = h(
          Block,
          { style: { width: 128, height: 20, backgroundColor: [1, 0, 0] }, children: null },
          "after",
        );
        const children = [marker({ resource: "full", width: 64, height, side }), story(), after];
        if (occupied) children.unshift(before);
        const result = layout(
          doc(flow(children, occupied ? origin - 8 : origin)),
          options,
          textFlow({ visuals: [Image] }),
        );
        assert.equal(result.document.pages.length, 1);
        const [visual, line, block] = result.document.pages[0]!.children.slice(-3);
        assert.ok(visual?.type === "paintGroup" && visual.transform);
        assert.ok(line?.type === "paintGroup" && line.transform);
        assert.ok(block?.type === "paintGroup" && block.transform);
        const image = visual.children[0];
        const rect = block.children[0];
        assert.ok(image?.type === "xObject" && rect?.type === "rect");
        assert.equal(visual.transform[5], origin);
        assert.equal(line.transform[5], origin);
        assert.equal(image.height, height);
        const next = exact(block.transform[5]) + exact(rect.y);
        assert.ok(next >= exact(visual.transform[5]) + exact(image.y) + exact(image.height));
        assert.equal(next, exact(end));
      }
    });
  }

  test(`${side}: deferred image, full line clips against source cells and exact continuation`, () => {
    const before = h(Block, { style: { height: 52 }, children: null }, "before");
    const input = doc(flow([before, marker({ ...props, side }), story("Hi", "intro"), story(words)]));
    const result = layout(input, options, textFlow({ visuals: [Image] }));
    const pdf = Buffer.from(render(result.document, options)).toString("latin1");
    assert.match(pdf, /64 0 0 -64 0 64 cm/u);
    assert.deepEqual(
      result.placements.slice(0, 3).map((p) => [p.pageIndex, p.sourceKeys]),
      [
        [0, ["before"]],
        [1, ["image", "intro", "story"]],
        [1, ["story"]],
      ],
    );
    const group = result.document.pages[1]!.children[0];
    const left = side === "left" ? 10 : 74;
    assert.ok(group?.type === "paintGroup");
    assert.deepEqual(group.transform, [1, 0, 0, 1, left, 10]);
    assert.deepEqual(group.children[0], { type: "xObject", x: 0, y: 0, ...props });
    const rows = clippedRows(result);
    assert.equal(rows.map((r) => r.text).join(""), "Hi" + words);
    checkComposition(result.placements, rows);
    const prefix = rows.filter((r) => r.index === 1 && r.y < 74);
    assert.ok(prefix.length >= 4);
    for (const row of prefix) {
      const cells = mask.flatMap((bits, j) =>
        row.y <= 10 + 16 * (j + 1) && row.y + row.height >= 10 + 16 * j
          ? [...bits].flatMap((bit, i) => (bit === "1" ? [left + 16 * i] : []))
          : [],
      );
      if (side === "left") assert.equal(row.x, Math.max(...cells) + 16);
      else assert.equal(row.x + row.width, Math.min(...cells));
    }
  });
}

function checkComposition(placements: ReturnType<typeof layout>["placements"], rows: ReturnType<typeof clippedRows>) {
  const prefix = placements[1]!;
  assert.equal(prefix.sourceIndex, 1);
  assert.match(prefix.sourcePath, /\/children\/1$/u);
  assert.deepEqual(prefix.box, { x: 10, y: 10, width: 128, height: 72 });
  assert.deepEqual(prefix.sourceRange, { start: 0, end: 1 });
  assert.ok(!Object.hasOwn(prefix, "lines"));
  const suffix = placements.slice(2);
  assert.ok(suffix.length > 1);
  let start = 0;
  for (const part of suffix) {
    assert.equal(part.sourceIndex, 3);
    assert.equal(part.sourcePath, prefix.sourcePath.replace(/1$/u, "3"));
    assert.deepEqual(part.sourceKeys, ["story"]);
    const count = rows.filter((row) => row.index === part.pageIndex && row.width === 128).length;
    assert.ok(count > 0);
    assert.deepEqual(part.lines, { start, end: start + count });
    assert.deepEqual(part.sourceRange, part.lines);
    start += count;
  }
}

test("zero side space and blocked token resume below exact translated bottom", () => {
  for (const top of [10, 2 ** 53]) {
    for (const width of [127, 128]) {
      const input = doc(flow([marker({ resource: "full", width, height: 1 }), story("Hello")], top));
      const result = layout(input, options, textFlow({ visuals: [Image] }));
      assert.deepEqual(
        result.placements.map((p) => p.sourceKeys),
        [["image"], ["story"]],
      );
      assert.ok(result.placements[1]!.box.y > top);
      assert.ok(render(result.document, options).length);
    }
  }
});
