import assert from "node:assert/strict";
import test from "node:test";
import { DocumentError, render } from "@updf/core";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { createTextService } from "@updf/text";
import { Block, Document, Flow, layout, Paragraph, nativeInline, Span } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
import { pathFlow } from "../../../tests/fixtures/path-flow.js";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};
const Shape = floatable(Path);
const commands = [
  { type: "move", x: 0, y: 0 },
  { type: "line", x: 80, y: 0 },
  { type: "line", x: 80, y: 80 },
  { type: "close" },
] as const;
const shape = (props: unknown) => h(Shape, props as never);
const marker = shape({ commands });
const story = h(Paragraph, { children: "Hello" });
const doc = (...children: unknown[]) =>
  h(Document, {
    children: h(Flow, {
      pageSize: { width: 100, height: 100 },
      margins: { top: 10, left: 10, right: 10, bottom: 10 },
      children,
    } as never),
  });
const code = (expected: string) => (error: unknown) =>
  error instanceof DocumentError && error.diagnostics[0]?.code === expected;
const run = (props: unknown) => layout(doc(shape(props), story), options, textFlow({ visuals: [Path] }));

test("only owned identities, installations and direct Flow siblings participate", () => {
  assert.ok(Object.isFrozen(Path));
  for (const fake of [{}, Object.create(Path), new Proxy(Path, {})])
    assert.throws(() => floatable(fake), code("VDOM_REGISTRY"));
  for (const install of [undefined, textFlow(), Object.create(textFlow({ visuals: [Path] }))])
    assert.throws(() => layout(doc(marker, story), options, install), code("VDOM_REGISTRY"));
  for (const body of [[marker], [marker, marker, story], [h(Block, { children: marker }), story]])
    assert.throws(() => layout(doc(...body), options, textFlow({ visuals: [Path] })), code("VDOM_HIERARCHY"));
});
test("full-body captured path defers text intact and ignores subsequent mutations", () => {
  const mutable = commands.map((c) => ({ ...c }));
  const fill = [0, 0, 0];
  const node = shape({ commands: mutable, paint: { fill, stroke: null } });
  Object.assign(mutable[1]!, { x: 1 });
  mutable.pop();
  fill[0] = 1;
  const result = layout(doc(node, story), options, textFlow({ visuals: [Path] }));
  assert.deepEqual(result, run({ commands }));
  assert.deepEqual(
    result.placements.map((p) => p.pageIndex),
    [0, 1],
  );
  const group = result.document.pages[0]!.children[0];
  assert.ok(group?.type === "paintGroup" && group.children[0]?.type === "path");
  assert.deepEqual(group.children[0].commands, commands);
  assert.deepEqual(group.children[0].paint, { fill: [0, 0, 0], stroke: null });
});
test("reject unsupported shape and paint grammar; command limit precedes operands", () => {
  for (const props of [
    {},
    { commands: [] },
    { commands: commands.slice(0, 3) },
    { commands: [...commands, { type: "close" }] },
    { commands: [{ type: "move", x: 1, y: 0 }, ...commands.slice(1)] },
    { commands: [{ type: "move", x: 0, y: -1 }, ...commands.slice(1)] },
    { commands: [commands[0], { type: "cubic", x: 2, y: 2, x1: 1, y1: 0, x2: 1 }, ...commands.slice(2)] },
    { commands, children: null },
    { commands, style: {} },
    { commands, side: undefined },
    { commands, side: "center" },
    { commands, transform: [] },
    { commands, d: "M0 0" },
    { commands, width: 1 },
    ...[
      {},
      undefined,
      { fill: null },
      { fill: [-1, 0, 1] },
      { fill: [0, 0, 1], stroke: [1, 0, 1] },
      { fill: [0, 0, 1], width: 1 },
    ].map((paint) => ({ commands, paint })),
  ])
    assert.throws(() => run(props), DocumentError);
  const invalid = shape({ commands: [{}, ...commands] });
  assert.throws(
    () => layout(doc(invalid, story), { ...options, limits: { pathCommands: 4 } }, textFlow({ visuals: [Path] })),
    code("LIMIT"),
  );
  assert.ok(layout(doc(marker, story), { ...options, limits: { pathCommands: 4 } }, textFlow({ visuals: [Path] })));
});
test("own fields only, no accessor invocation", () => {
  const trap = { get: () => assert.fail("read accessor"), enumerable: true };
  for (const props of [
    Object.create({ commands }),
    Object.defineProperty({}, "commands", trap),
    { commands, paint: Object.create({ fill: [0, 0, 1] }) },
    { commands: [Object.defineProperty({}, "type", trap)] },
  ])
    assert.throws(() => run(props), code("TYPE"));
  for (const key of ["commands", "side", "childRole"]) {
    Object.defineProperty(Object.prototype, key, { ...trap, configurable: true, enumerable: false });
    try {
      if (key === "commands") assert.throws(() => run({}), code("TYPE"));
      else assert.ok(run({ commands }));
    } finally {
      Reflect.deleteProperty(Object.prototype, key);
    }
  }
});
test("reject kept, visual and background participants; rectangle support stays unchanged", () => {
  const bg = h(Paragraph, { children: h(Span, { style: { backgroundColor: [1, 0, 0] }, children: "A" }) });
  for (const para of [
    bg,
    h(Paragraph, { keepTogether: true, children: "A" }),
    h(Paragraph, { children: nativeInline({ advance: 1, ascent: 1, nodes: [] }) }),
  ])
    assert.throws(
      () => layout(doc(marker, story, para), options, textFlow({ visuals: [Path] })),
      code("VDOM_HIERARCHY"),
    );
  const document = doc(h(floatable(Block), { style: { width: 10, height: 20 }, children: null }), bg);
  assert.deepEqual(layout(document, options, textFlow({ visuals: [Path] })), layout(document, options, textFlow()));
});
test("selected browser fixture renders both sides", () => {
  for (const side of ["left", "right"] as const) assert.ok(pathFlow(side).bytes.length > 500);
});

const curve = { type: "cubic", x1: 0, y1: 48, x2: 60, y2: 0, x: 24, y: 32 } as const;
const closed = (segment: unknown) => [{ type: "move", x: 8, y: 8 }, segment, { type: "close" }];
test("control hull determines allocation, not ink; authored asymmetric cubic survives both translations", () => {
  for (const side of ["left", "right"]) {
    const mutable = { ...curve };
    const node = shape({ side, commands: closed(mutable) });
    Object.assign(mutable, { x1: 42, y2: -1 });
    const result = layout(doc(node, story), options, textFlow({ visuals: [Path] }));
    const group = result.document.pages[0]!.children[0];
    assert.ok(group?.type === "paintGroup" && group.children[0]?.type === "path");
    assert.deepEqual(group.transform, [1, 0, 0, 1, side === "left" ? 10 : 30, 10]);
    const captured = group.children[0].commands;
    assert.deepEqual(captured, closed(curve));
    assert.ok(Object.isFrozen(captured) && Object.isFrozen(captured[1]));
    assert.equal(result.placements[0]?.box.height, 48);
    const pdf = Buffer.from(render(result.document, options)).toString("latin1");
    assert.ok(pdf.includes("8 8 m\n0 48 60 0 24 32 c\nh\nf\n"));
  }
});
test("exact hull domain, positive extents, explicit closure and command quota", () => {
  for (const field of ["x1", "x2", "y1", "y2"]) {
    for (const value of [-Number.MIN_VALUE, NaN, Infinity, 80.00000000000001, "0"])
      assert.throws(() => run({ commands: closed({ ...curve, [field]: value }) }), DocumentError);
  }
  for (const input of [
    closed({ ...curve, x1: Number.MIN_VALUE }),
    closed({ ...curve, y2: 1 }),
    closed(curve).slice(0, 2),
    [...closed(curve), commands[0], commands[1], commands[3]],
    [commands[0], { ...curve, x: 0, x2: 0 }, commands[3]],
    [commands[0], { ...curve, y: 0, y1: 0 }, commands[3]],
  ])
    assert.throws(() => run({ commands: input }), code("GEOMETRY"));
  const limited = (segment: unknown, pathCommands: number) =>
    layout(
      doc(shape({ commands: closed(segment) }), story),
      { ...options, limits: { pathCommands } },
      textFlow({ visuals: [Path] }),
    );
  assert.throws(() => limited({ ...curve, x2: NaN }, 2), code("LIMIT"));
  assert.ok(limited({ ...curve, x2: 80, y1: 80 }, 3));
});
test("control operands must be own data, never inherited or read through accessors", () => {
  const trap = { get: () => assert.fail("control getter invoked"), configurable: true };
  for (const key of ["x1", "y1", "x2", "y2"]) {
    const incomplete = { ...curve };
    Reflect.deleteProperty(incomplete, key);
    assert.throws(() => run({ commands: closed(Object.defineProperty({ ...curve }, key, trap)) }), code("TYPE"));
    Object.defineProperty(Object.prototype, key, trap);
    try {
      assert.throws(() => run({ commands: closed(incomplete) }), code("TYPE"));
    } finally {
      Reflect.deleteProperty(Object.prototype, key);
    }
  }
});
