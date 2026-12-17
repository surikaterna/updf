import assert from "node:assert/strict";
import test from "node:test";
import { DocumentError, type NodeDefinition, render, type RichTextNode } from "@updf/core";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { Block, type BlockContent, Document, Flow, layout, PageBreak, Paragraph, paragraph, Span } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
import { createTextService } from "@updf/text";
import { fixtureFont } from "../../../tests/fixtures/fonts/font-fixture.js";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};
const Left = floatable(Block);
const story = h(Paragraph, { children: "Ordinary words wrap onto several repeatable lines." });
const marker = h(Left, { children: null, style: { width: 40, height: 12 } });
const sizedDoc = (width: number, children: BlockContent[]) =>
  h(Document, {
    children: h(Flow, {
      pageSize: { width, height: 100 },
      margins: { left: 10, right: 10, top: 10, bottom: 10 },
      children,
    }),
  });
const doc = (...children: BlockContent[]) => sizedDoc(100, children);
const ordinary = doc(story, h(PageBreak, {}), paragraph({ children: "Owned paragraph data." }));
const selected = doc(marker, story);
const diagnostic = (code: string, path: RegExp) => (error: unknown) =>
  error instanceof DocumentError && error.diagnostics[0]?.code === code && path.test(error.diagnostics[0]?.path ?? "");

function withPrototype<T>(key: string, descriptor: PropertyDescriptor, run: () => T): T {
  assert.equal(Object.getOwnPropertyDescriptor(Object.prototype, key), undefined);
  Object.defineProperty(Object.prototype, key, { configurable: true, ...descriptor });
  try {
    return run();
  } finally {
    Reflect.deleteProperty(Object.prototype, key);
  }
}

const inherited = {
  marker: 0,
  textFlow: { compile: () => assert.fail("ran inherited installation") },
  childRole: {},
  lookahead: { end: 100, extent: { advance: 0, left: 0, right: 0 } },
  provenance: { index: 19, path: "/wrong", keys: ["wrong"] },
  openInline: () => assert.fail("opened continuation"),
};
for (const [key, value] of Object.entries(inherited)) {
  test(`inherited ${key} cannot alter ordinary placement, PDF or diagnostics`, () => {
    const baseline = layout(ordinary, options);
    const bytes = render(baseline.document, options);
    const malformed = doc(h(Paragraph, { children: 1 as never }));
    const checkMalformed = () =>
      assert.throws(() => layout(malformed, options), diagnostic("TYPE", /\/children\/0\/children$/u));
    checkMalformed();
    for (const descriptor of [{ value }, { get: () => assert.fail(`read inherited ${key}`) }]) {
      withPrototype(key, descriptor, () => {
        assert.deepEqual(layout(ordinary, options), baseline);
        const installed = layout(ordinary, options, textFlow());
        assert.deepEqual(installed, baseline);
        assert.deepEqual(render(installed.document, options), bytes);
        assert.throws(() => layout(selected, options), diagnostic("VDOM_REGISTRY", /\/children\/0$/u));
        checkMalformed();
      });
    }
  });
}

test("selected flow requires stock identity; valid structural services still work when unused", () => {
  const { text: stock, ...withoutText } = options;
  const reject = diagnostic("FONT_RESOURCE", /\/children\/0$/u);
  const replacement = () => assert.fail("called a substituted text callback");
  assert.throws(() => layout(selected, withoutText, textFlow()), reject);
  assert.throws(() => layout(selected, { ...options, text: { ...stock, measure: replacement } }, textFlow()), reject);
  const wrapped = new Proxy(stock, { get: () => assert.fail("read wrapped service property") });
  const forged = Object.assign(Object.create(null), stock);
  withPrototype("openInline", { get: () => assert.fail("read inherited opener") }, () => {
    for (const text of [{ ...stock }, wrapped, forged]) {
      const custom = { ...options, text };
      assert.deepEqual(layout(ordinary, custom, textFlow()), layout(ordinary, options));
      assert.throws(() => layout(selected, custom, textFlow()), reject);
    }
    assert.ok(layout(selected, options, textFlow()).pageCount);
  });
  const ownAccessor = Object.defineProperty({ ...stock }, "openInline", {
    enumerable: true,
    get: () => assert.fail("invoked own opener accessor"),
  });
  assert.throws(
    () => layout(selected, { ...options, text: ownAccessor }, textFlow()),
    diagnostic("TYPE", /^\/options\/text\/openInline$/u),
  );
});

test("only explicit owned installation can select a rectangle", () => {
  for (const invalid of [null, 0, false, Object.create(textFlow())])
    assert.throws(() => layout(ordinary, options, invalid), diagnostic("VDOM_REGISTRY", /^\/layout$/u));
});

function richText(nodes: readonly NodeDefinition[]): RichTextNode[] {
  return nodes.flatMap((node) =>
    node.type === "richText" ? [node] : node.type === "paintGroup" ? richText(node.children) : [],
  );
}

for (const key of ["inline", "resolveStyle"] as const) {
  test(`stock ${key} ignores its own apply accessor in ordinary and selected text`, () => {
    const text = createTextService({ runtime, defaultFont: "Helvetica" });
    const config = { ...options, resources: { ...options.resources, Alternate: createHelvetica() }, text };
    const line = h(Paragraph, { children: "Wi" });
    const lines = (result: ReturnType<typeof layout>) => richText(result.document.pages[0]!.children);
    const ordinary = () => lines(layout(sizedDoc(60, [line]), config));
    const selected = () => lines(layout(doc(marker, line), config, textFlow()));
    const expected = ordinary();
    const [paragraph] = expected[0]!.paragraphs;
    assert.equal(paragraph?.runs[0]?.text, "Wi");
    assert.equal(paragraph?.runs[0]?.style?.font ?? paragraph?.defaultStyle.font, "Helvetica");
    assert.ok(Object.isFrozen(text));

    let reads = 0;
    Object.defineProperty(text[key], "apply", {
      get() {
        reads++;
        if (key === "inline") throw new Error("read inline.apply");
        return (receiver: unknown, [style, context, path]: Parameters<typeof text.resolveStyle>) =>
          Reflect.apply(text.resolveStyle, receiver, [{ ...style, font: "Alternate" }, context, path]);
      },
    });

    assert.deepEqual(selected(), expected);
    assert.equal(reads, 0);
    assert.deepEqual(ordinary(), expected);
    assert.equal(reads, 0);
  });
}

test("captured custom text callbacks receive their original service as this", () => {
  const stock = options.text;
  const calls = new Set<string>();
  const text = {
    ...stock,
    inline(...args: Parameters<typeof stock.inline>) {
      assert.equal(this, text);
      calls.add("inline");
      return stock.inline(...args);
    },
    resolveStyle(...args: Parameters<typeof stock.resolveStyle>) {
      assert.equal(this, text);
      calls.add("resolveStyle");
      return stock.resolveStyle(...args);
    },
  };
  assert.deepEqual(layout(doc(story), { ...options, text }), layout(doc(story), options));
  assert.deepEqual(calls, new Set(["inline", "resolveStyle"]));
});

test("independent stock services measure and paint the selected line with their own default and Span resources", async () => {
  const resources = { Prepared: await fixtureFont(), Helvetica: createHelvetica() };
  const configs = [
    { defaultFont: "Prepared", override: "Helvetica" },
    { defaultFont: "Helvetica", override: "Prepared" },
  ] as const;
  const services = configs.map(({ defaultFont, override }) => {
    let seen = new Set<string>();
    const runtime = fontRuntime();
    const measured = {
      ...runtime,
      measure(...args: Parameters<typeof runtime.measure>) {
        const [resource, value] = args;
        if (value === "W" || value === "i") {
          assert.equal(resource, resources[value === "W" ? defaultFont : override]);
          seen.add(value);
        }
        return runtime.measure(...args);
      },
    };
    const text = createTextService({ runtime: measured, defaultFont });
    const config = { resources, text, providers: [fontProvider(runtime)] };
    const line = h(Paragraph, { children: ["W", h(Span, { style: { font: override }, children: "i" })] });
    return () => {
      seen = new Set();
      const selected = layout(doc(marker, line), config, textFlow());
      assert.deepEqual(seen, new Set(["W", "i"]));
      const ordinary = layout(sizedDoc(60, [line]), config);
      const children = (result: typeof selected) => richText(result.document.pages[0]!.children);
      assert.deepEqual(children(selected), children(ordinary));
      assert.equal(children(selected).length, 2);
      assert.ok(render(selected.document, config).length > 500);
      return children(selected);
    };
  });
  const [first, second] = services;
  const before = first!();
  assert.notDeepEqual(second!(), before);
  assert.deepEqual(first!(), before);
});

test("work option defaults only when absent and never reads an inherited or accessor value", () => {
  const baseline = layout(selected, options, textFlow());
  for (const descriptor of [{ value: 0 }, { get: () => assert.fail("read inherited maxWork") }])
    withPrototype("maxWork", descriptor, () => {
      assert.deepEqual(layout(selected, options, textFlow({})), baseline);
      assert.deepEqual(layout(selected, options, textFlow(Object.create(null))), baseline);
    });
  for (const maxWork of [null, undefined, "1"])
    assert.throws(() => textFlow({ maxWork } as never), diagnostic("TYPE", /^\/textFlow\/maxWork$/u));
  for (const maxWork of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => textFlow({ maxWork }), diagnostic("LIMIT", /^\/textFlow\/maxWork$/u));
  const accessor = {
    get maxWork(): number {
      return assert.fail("invoked own maxWork accessor");
    },
  };
  assert.throws(() => textFlow(accessor), diagnostic("TYPE", /^\/textFlow\/maxWork$/u));
  assert.throws(() => layout(selected, options, textFlow({ maxWork: 0 })), diagnostic("LIMIT", /\/children\/0$/u));
});

test("descriptor prototypes cannot supply installation data", () => {
  const trap = { enumerable: true, get: () => assert.fail("read accessor") };
  const list = Object.defineProperty([Path], 0, trap);
  for (const [input, path, value] of [
    [Object.defineProperty({}, "visuals", trap), /^\/textFlow\/visuals$/u, [Path]],
    [Object.defineProperty({}, "maxWork", trap), /^\/textFlow\/maxWork$/u, 0],
    [{ visuals: list }, /^\/textFlow\/visuals\/0$/u, Path],
  ] as const) {
    let reads = 0;
    const get = () => {
      reads++;
      return value;
    };
    withPrototype("value", { get }, () => {
      assert.throws(() => textFlow(input), diagnostic("TYPE", path));
    });
    assert.equal(reads, 0);
  }
});

test("work is validated before observing the visuals descriptor regardless of key order", () => {
  for (const maxWork of [0, -1]) {
    const seen: PropertyKey[] = [];
    const input = new Proxy(
      { visuals: [Path], maxWork },
      {
        getOwnPropertyDescriptor(target, key) {
          seen.push(key);
          if (key === "visuals") target.maxWork = 1_000_000;
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      },
    );
    if (maxWork === 0) {
      const install = textFlow(input);
      assert.throws(() => layout(selected, options, install), diagnostic("LIMIT", /\/children\/0$/u));
      assert.deepEqual(seen, ["maxWork", "visuals"]);
    } else {
      assert.throws(() => textFlow(input), diagnostic("LIMIT", /^\/textFlow\/maxWork$/u));
      assert.deepEqual(seen, ["maxWork"]);
    }
  }
});

test("visual list traps cannot erase the captured work limit", () => {
  const input = {
    maxWork: 0,
    visuals: new Proxy([Path], {
      ownKeys(target) {
        Reflect.deleteProperty(input, "maxWork");
        return Reflect.ownKeys(target);
      },
    }),
  };
  const install = textFlow(input);
  assert.equal(Object.hasOwn(input, "maxWork"), false);
  assert.throws(() => layout(selected, options, install), diagnostic("LIMIT", /\/children\/0$/u));
});

test("installation consumes each validated option descriptor once", () => {
  const seen = new Set<PropertyKey>();
  const input = new Proxy(
    { visuals: [Path], maxWork: 0 },
    {
      getOwnPropertyDescriptor(target, key) {
        if (seen.has(key)) return undefined;
        seen.add(key);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      get: () => assert.fail("read option directly"),
    },
  );
  const install = textFlow(input);
  assert.deepEqual(seen, new Set(["visuals", "maxWork"]));
  assert.throws(() => layout(selected, options, install), diagnostic("LIMIT", /\/children\/0$/u));
  const missing = new Proxy({ maxWork: 0 }, { getOwnPropertyDescriptor: () => undefined });
  assert.throws(() => textFlow(missing), diagnostic("TYPE", /^\/textFlow\/maxWork$/u));
});

test("installation retains plain object, key and dense index diagnostics", () => {
  for (const input of [null, [], 1, Object.create({ visuals: [Path] })])
    assert.throws(() => textFlow(input), diagnostic("TYPE", /^\/textFlow$/u));
  assert.throws(() => textFlow({ "a/b~": 1 } as never), diagnostic("KEY", /^\/textFlow\/a~1b~0$/u));
  assert.throws(() => textFlow({ [Symbol("x")]: 1 } as never), diagnostic("KEY", /^\/textFlow\/Symbol\(x\)$/u));
  const visuals = new Proxy([Path], { ownKeys: () => ["length", "extra"] });
  assert.throws(() => textFlow({ visuals }), diagnostic("TYPE", /^\/textFlow\/visuals$/u));
});

test("float dimensions must be explicit, finite and positive; ordinary auto margins remain supported", () => {
  for (const style of [undefined, {}, { width: 40 }, { height: 12 }])
    assert.throws(
      () => layout(doc(h(Left, { children: null, style } as never), story), options, textFlow()),
      diagnostic("VDOM_HIERARCHY", /\/children\/0$/u),
    );
  for (const style of [
    { width: 0, height: 12 },
    { width: 40, height: 0, minHeight: 8 },
    { width: 40, height: Infinity },
  ])
    assert.throws(
      () => layout(doc(h(Left, { children: null, style }), story), options, textFlow()),
      diagnostic("GEOMETRY", /\/children\/0\/style\/(?:width|height)$/u),
    );
  const style = { width: 40, height: 12, marginTop: "auto" } as const;
  assert.throws(
    () => layout(doc(h(Left, { children: null, style, keepTogether: true } as never), story), options, textFlow()),
    diagnostic("VDOM_HIERARCHY", /\/children\/0\/style\/marginTop$/u),
  );
  assert.ok(layout(doc(story, h(Block, { children: null, style, keepTogether: true })), options).pageCount);
});
