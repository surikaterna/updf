import assert from "node:assert/strict";
import test from "node:test";
import { DocumentError, type ParagraphDefinition } from "@updf/core";
import type { InlineCursor, InlineCursorOwner, InlineLineHeights } from "@updf/core/internal";
import { createDrawingLayoutOperation } from "@updf/core/internal-drawing";
import { createHelvetica, fontRuntime } from "@updf/fonts";
import { createTextService } from "@updf/text";
import { withInlineContinuation } from "@updf/text/internal-inline-continuation";

const path = "/marker";
const text = createTextService({ runtime: fontRuntime(), defaultFont: "Helvetica" });
const options = { resources: { Helvetica: createHelvetica() }, text };
const input: ParagraphDefinition = {
  defaultStyle: { font: "Helvetica", fontSize: 10, color: [0, 0, 0] },
  runs: [{ text: "A" }],
  align: "left",
  whiteSpace: "preserve",
  breakLongWords: "error",
  lineHeight: 12,
};
const heights: InlineLineHeights = { strut: { unit: "pt", value: 12 } };
type Grant = Parameters<typeof withInlineContinuation>[0];
const diagnostic = (code: string) => (error: unknown) =>
  error instanceof DocumentError && error.diagnostics[0]?.code === code;
const expired = diagnostic("MEASUREMENT_CONTEXT");
const open = (grant: Grant, use: (owner: InlineCursorOwner) => void, maxWork = 10_000) =>
  withInlineContinuation(grant, maxWork, path, use);

test("private grants are opaque, single-use, and expire when opening returns or throws", () => {
  const operation = createDrawingLayoutOperation(options);
  const noop = () => {};
  const escaped = operation.openInline(path, (grant) => {
    assert.deepEqual(Reflect.ownKeys(grant), []);
    assert.throws(() => open({ ...grant }, noop), expired);
    open(grant, () => assert.throws(() => open(grant, noop), expired));
    return grant;
  });
  assert.throws(() => open(escaped, noop), expired);
  assert.throws(
    () =>
      open(
        operation.openInline(path, (grant) => grant),
        noop,
      ),
    expired,
  );
  let thrown: Grant | undefined;
  const sentinel = new Error("grant callback failed");
  assert.throws(
    () =>
      operation.openInline(path, (grant) => {
        thrown = grant;
        throw sentinel;
      }),
    (error) => error === sentinel,
  );
  assert.throws(() => open(thrown!, noop), expired);
  operation.close();
  assert.throws(() => operation.openInline(path, noop), expired);
});

for (const mode of ["success", "budget failure", "callback failure", "operation close"] as const) {
  test(`cursor owner and handles expire after ${mode}`, () => {
    const operation = createDrawingLayoutOperation(options);
    let escaped: InlineCursorOwner | undefined;
    let handle: InlineCursor | undefined;
    const sentinel = new Error("owner callback failed");
    const use = (owner: InlineCursorOwner) => {
      escaped = owner;
      handle = owner.prepare(input, 40, heights);
      assert.equal(owner.select(handle, 40).measured.line.fragments[0]?.text, "A");
      if (mode === "callback failure") throw sentinel;
      if (mode === "operation close") {
        operation.close();
        assert.throws(() => owner.select(handle!, 40), expired);
      }
    };
    const run = () => operation.openInline(path, (grant) => open(grant, use, mode === "budget failure" ? 0 : 10_000));
    if (mode === "budget failure") assert.throws(run, diagnostic("LIMIT"));
    else if (mode === "callback failure") assert.throws(run, (error) => error === sentinel);
    else run();
    const owner = escaped;
    assert.ok(owner);
    assert.throws(() => owner.prepare(input, 40, heights), expired);
    if (handle) assert.throws(() => owner.select(handle!, 40), expired);
    operation.close();
  });
}

test("private continuation rejects run accessors without reading inherited descriptor values", () => {
  const operation = createDrawingLayoutOperation(options);
  const run = {
    get text(): string {
      return assert.fail("read run accessor");
    },
  };
  let reads = 0;
  const use = (owner: InlineCursorOwner) => {
    assert.equal(Object.hasOwn(Object.prototype, "value"), false);
    Object.defineProperty(Object.prototype, "value", {
      configurable: true,
      get() {
        reads++;
        return "X";
      },
    });
    try {
      assert.throws(() => owner.prepare({ ...input, runs: [run] }, 40, heights), diagnostic("TYPE"));
    } finally {
      Reflect.deleteProperty(Object.prototype, "value");
    }
  };
  try {
    operation.openInline(path, (grant) => open(grant, use));
    assert.equal(reads, 0);
  } finally {
    operation.close();
  }
});

function withGetter(key: string, value: (reads: number) => unknown, use: () => void, proto = Object.prototype) {
  let reads = 0;
  assert.equal(Object.hasOwn(proto, key), false);
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      return value(++reads);
    },
  });
  try {
    use();
  } finally {
    Reflect.deleteProperty(proto, key);
    assert.equal(reads, 0, `read inherited ${key}`);
  }
}

function limitedOwner(use: (owner: InlineCursorOwner) => void) {
  const operation = createDrawingLayoutOperation({ ...options, limits: { textCodePoints: 1 } });
  try {
    operation.openInline(path, (grant) => open(grant, use));
  } finally {
    operation.close();
  }
}

for (const proto of [Object.prototype, null]) {
  test(`continuation counts only own text (${proto ? "ordinary" : "null"} prototype)`, () => {
    limitedOwner((owner) => {
      const prepare = (fields: object) => {
        const run = Object.create(
          proto,
          Object.getOwnPropertyDescriptors(fields),
        ) as ParagraphDefinition["runs"][number];
        return owner.prepare({ ...input, runs: [run] }, 40, heights);
      };
      withGetter(
        "text",
        (reads) => (reads <= 2 ? "X" : "XXXX"),
        () => {
          assert.throws(() => prepare({}), diagnostic("TYPE"));
          assert.throws(() => prepare({ text: "XXXX" }), diagnostic("LIMIT"));
          assert.equal(owner.select(prepare({ text: "A" }), 40).measured.line.fragments[0]?.text, "A");
        },
      );
    });
  });
}

test("continuation rejects missing required fields and non-record sizing inputs without inherited reads", () => {
  limitedOwner((owner) => {
    const reject = (key: string, value: unknown, paragraph: unknown, height: unknown = heights) =>
      withGetter(
        key,
        () => value,
        () => {
          assert.throws(
            () => owner.prepare(paragraph as ParagraphDefinition, 40, height as InlineLineHeights),
            DocumentError,
          );
        },
      );
    const missing = { ...input };
    Reflect.deleteProperty(missing, "align");
    reject("align", "left", missing);
    reject("runs", input.runs, []);
    reject("style", {}, { ...input, runs: [[]] });
    reject("fontSize", 10, { ...input, defaultStyle: [] });
    reject("fontSize", 10, { ...input, runs: [{ text: "A", style: [] }] });
    reject("font", "Helvetica", { ...input, defaultStyle: { fontSize: 10, color: [0, 0, 0] } });
    reject("unit", "pt", input, { strut: { value: 12 } });
    reject("strut", 1, input, {});
  });
});

for (const key of ["height", "style", "color", "runs", "atomic"]) {
  test(`stock continuation ignores inherited ${key} when omitted`, () => {
    limitedOwner((owner) => {
      withGetter(
        key,
        () => undefined,
        () => {
          const line = owner.select(owner.prepare(input, 40, heights), 40).measured.line;
          assert.equal(line.height, 12);
          assert.deepEqual(line.fragments[0]?.style, input.defaultStyle);
        },
      );
    });
  });
}

test("short run heights use the strut rather than an inherited array index", () => {
  limitedOwner((owner) => {
    const runs = Array.from({ length: 64 }, () => ({ text: "" }));
    runs.push({ text: "A" });
    const handle = owner.prepare({ ...input, runs }, 40, { ...heights, runs: [] });
    withGetter(
      "64",
      () => 10,
      () => assert.equal(owner.select(handle, 40).measured.line.height, 12),
      Array.prototype,
    );
  });
});

test("stock continuation charges the same operation ledger as ordinary inline measurement", () => {
  const operation = createDrawingLayoutOperation({ ...options, limits: { textCodePoints: 1 } });
  try {
    operation.measureInline(input, () => [], 40, heights, "/ordinary");
    assert.throws(
      () => operation.openInline(path, (grant) => open(grant, (owner) => owner.prepare(input, 40, heights))),
      diagnostic("LIMIT"),
    );
  } finally {
    operation.close();
  }
});
