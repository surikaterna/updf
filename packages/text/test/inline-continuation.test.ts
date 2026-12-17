import assert from "node:assert/strict";
import test from "node:test";
import { DocumentError, type Limits } from "@updf/core";
import { ledger, policy } from "@updf/core/internal";
import { createPreparedFont, fontRuntime, type PreparedFont } from "@updf/fonts";
import { paragraph, span } from "@updf/layout";
import { fixtureFont, fontInput } from "../../../tests/fixtures/fonts/font-fixture.js";
import { createLayoutOperation } from "../../../tests/fixtures/text-options.js";
import { authorParagraph, normalizeBlocks } from "../../layout/dist/cjs/content-normalize.js";
import { inlineContinuation } from "../dist/cjs/inline-continuation.js";
import { ownRuntime } from "../dist/cjs/text-resources.js";

const path = "/continuation";
const diagnostic = (code: string) => (error: unknown) =>
  error instanceof DocumentError && error.diagnostics[0]?.code === code;

function text(row: ReturnType<ReturnType<typeof inlineContinuation>["select"]>): string {
  return row.measured.line.fragments.map((item) => item.text).join("");
}

function setup(font: PreparedFont, work = 100_000, limits: Limits = {}) {
  const budget = ledger(policy({ profile: "service", limits }));
  const fonts = { bindings: new Map([["Demo", font]]), runtime: ownRuntime(fontRuntime()) };
  return { flow: inlineContinuation(fonts, budget, work, path), budget };
}
function normalize(font: PreparedFont, source: Parameters<typeof paragraph>[0]) {
  const operation = createLayoutOperation({ resources: { Demo: font } });
  const [block] = normalizeBlocks(paragraph({ ...source, style: { font: "Demo" } }), operation, path);
  assert.ok(block);
  const authored = authorParagraph(block);
  assert.ok(authored);
  return { authored, operation };
}
async function supplementaryFont() {
  const input = await fontInput();
  const font = createPreparedFont(input);
  const glyph = font.metadata.glyphs.find((item) => item.codePoint === 65);
  assert.ok(glyph);
  // Use real prepared glyph metrics with the same supplementary alias as the font integration test.
  return createPreparedFont({ ...input, glyphs: [...font.metadata.glyphs, { ...glyph, codePoint: 0x1df00 }] });
}

test("emitted inline internals resume inside a normalized Span, separating raw scalars from UTF-16 spans", async () => {
  const font = await supplementaryFont();
  const { authored, operation } = normalize(font, {
    children: span({ style: { color: [0.2, 0.4, 0.6], lineHeight: 1.5 }, children: "A\u{1df00}BC" }),
    breakLongWords: "codePoint",
  });
  const { flow, budget } = setup(font, 100_000, { textCodePoints: 4 });
  const { definition, lineHeights } = authored;
  const start = flow.prepare(definition, 100, lineHeights);
  const narrow = flow.select(start, 15);
  const [fixed] = operation.measureInline(definition, () => [], 15, lineHeights, path);
  assert.deepEqual(narrow.measured, fixed);
  assert.deepEqual([narrow.width, narrow.start, narrow.end, narrow.extent], [15, 0, 2, 5]);
  assert.equal(narrow.measured.line.fragments[0]?.text, "A\u{1df00}");
  assert.deepEqual(narrow.measured.line.fragments[0]?.source, { start: 0, end: 3 });
  assert.ok(narrow.continuation);
  const full = flow.select(narrow.continuation, 100);
  const tail = full.measured.line.fragments[0];
  assert.deepEqual([full.width, full.start, full.end, full.continuation], [100, 2, 5, undefined]);
  assert.deepEqual(
    [tail?.text, tail?.runIndex, tail?.source, tail?.style.color],
    ["BC", 0, { start: 3, end: 5 }, [0.2, 0.4, 0.6]],
  );
  assert.equal(full.measured.line.height, 15);
  assert.equal(budget.chars, 4);
  operation.close();
});

test("raw ownership accounts for collapsed versus preserved spaces, LF and its terminal empty line", async () => {
  const font = await fixtureFont();
  for (const whiteSpace of ["collapse", "preserve"] as const) {
    const { authored, operation } = normalize(font, { children: "  café   мир  \n", whiteSpace });
    const { flow } = setup(font);
    const start = flow.prepare(authored.definition, 100, authored.lineHeights);
    const first = flow.select(start, 36);
    assert.ok(first.continuation);
    assert.deepEqual([first.start, first.end, first.measured.line.breakReason], [0, 9, "soft"]);
    assert.equal(
      first.measured.line.fragments.map((item) => item.text).join(""),
      whiteSpace === "collapse" ? "café" : "  café   ",
    );
    const second = flow.select(first.continuation, 100);
    assert.ok(second.continuation);
    assert.deepEqual([second.start, second.end, second.measured.line.breakReason], [9, 15, "hard"]);
    assert.equal(second.measured.line.fragments[0]?.text, whiteSpace === "collapse" ? "мир" : "мир  ");
    const last = flow.select(second.continuation, 100);
    assert.deepEqual([last.start, last.end, last.extent, last.measured.line.breakReason], [15, 16, 16, "paragraphEnd"]);
    assert.deepEqual(last.measured.line.fragments, []);
    assert.equal(last.continuation, undefined);
    operation.close();
  }
});

test("blocked width never consumes source; fixed-width diagnostics and owner checks still apply", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: "a   WIDETOKEN" });
  const { definition, lineHeights } = authored;
  const { flow } = setup(font);
  const start = flow.prepare(definition, 100, lineHeights);
  assert.throws(
    () => operation.measureInline(definition, () => [], 10, lineHeights, path),
    diagnostic("TOKEN_OVERFLOW"),
  );
  const first = flow.select(start, 10);
  assert.ok(first.continuation);
  assert.deepEqual([first.end, first.measured.line.fragments[0]?.text], [4, "a"]);
  const blocked = first.continuation;
  assert.throws(() => flow.select(blocked, 10), diagnostic("TOKEN_OVERFLOW"));
  assert.throws(() => flow.select(blocked, NaN), diagnostic("GEOMETRY"));
  assert.throws(() => setup(font).flow.select(blocked, 100), diagnostic("MEASUREMENT_CONTEXT"));
  assert.throws(() => flow.select({ ...blocked }, 100), diagnostic("MEASUREMENT_CONTEXT"));
  const full = flow.select(blocked, 100);
  assert.deepEqual([full.start, full.measured.line.fragments[0]?.text], [4, "WIDETOKEN"]);
  flow.close();
  assert.throws(() => flow.select(blocked, 100), diagnostic("MEASUREMENT_CONTEXT"));
  assert.throws(() => flow.prepare(definition, 100, lineHeights), diagnostic("MEASUREMENT_CONTEXT"));
  operation.close();
});

test("private preparation owns data and enforces source and cumulative work quotas", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: "café" });
  const { definition, lineHeights } = authored;
  const limitedText = setup(font, 100_000, { textCodePoints: 3 }).flow;
  assert.throws(() => limitedText.prepare(definition, 100, lineHeights), diagnostic("LIMIT"));
  const limitedNodes = setup(font, 100_000, { nodes: 1 }).flow;
  assert.throws(() => limitedNodes.prepare(definition, 100, lineHeights), diagnostic("LIMIT"));
  const { flow } = setup(font, 5_000);
  const run = { text: "café" };
  const handle = flow.prepare({ ...definition, runs: [run] }, 100, lineHeights);
  run.text = "changed";
  assert.equal(flow.select(handle, 100).measured.line.fragments[0]?.text, "café");
  assert.throws(() => {
    for (let i = 0; i < 1_000; i++) flow.select(handle, 100);
  }, diagnostic("LIMIT"));
  operation.close();
});

test("a later wide scalar leaves the narrow prefix usable and blocked retries preserve the cursor", async () => {
  const font = await supplementaryFont();
  const { authored, operation } = normalize(font, { children: "iiiiWii", breakLongWords: "codePoint" });
  const input = {
    ...authored.definition,
    runs: [{ text: "iiiiWii", style: { color: [0.2, 0.3, 0.4] as const } }],
  };
  const { flow, budget } = setup(font);
  const start = flow.prepare(input, 100, authored.lineHeights);
  const first = flow.select(start, 5);
  assert.deepEqual([text(first), first.end], ["ii", 2]);
  assert.ok(first.continuation);
  const second = flow.select(first.continuation, 5);
  assert.deepEqual([text(second), second.end], ["ii", 4]);
  assert.ok(second.continuation);
  const blocked = second.continuation;
  const before = budget.units;
  for (let attempt = 0; attempt < 2; attempt++)
    assert.throws(
      () => flow.select(blocked, 5),
      (error) => overflowAt(error, 4, 5),
    );
  assert.ok(budget.units - before >= 4);
  assert.deepEqual([text(flow.select(blocked, 100)), text(flow.select(start, 100))], ["Wii", "iiiiWii"]);
  assert.throws(
    () => operation.measureInline(input, () => [], 5, authored.lineHeights, path),
    (error) => overflowAt(error, 4, 5),
  );
  operation.close();
});

function overflowAt(error: unknown, start: number, end: number, at = `${path}/paragraphs/0/runs/0/text`): boolean {
  if (!(error instanceof DocumentError)) return false;
  const first = error.diagnostics[0];
  return first?.code === "TOKEN_OVERFLOW" && first.path === at && first.span?.start === start && first.span.end === end;
}

test("full-width selection at a genuinely blocked scalar preserves its run-relative UTF-16 diagnostic", async () => {
  const font = await supplementaryFont();
  const { authored, operation } = normalize(font, { children: "ii", breakLongWords: "codePoint" });
  const input = { ...authored.definition, runs: [{ text: "ii" }, { text: "\u{1df00}W", style: { fontSize: 200 } }] };
  const { flow } = setup(font);
  const start = flow.prepare(input, 100, authored.lineHeights);
  const narrow = flow.select(start, 5);
  assert.equal(text(narrow), "ii");
  assert.ok(narrow.continuation);
  assert.throws(
    () => flow.select(narrow.continuation!, 100),
    (error) => overflowAt(error, 0, 2, `${path}/paragraphs/0/runs/1/text`),
  );
  const recovered = flow.select(narrow.continuation, 400);
  assert.deepEqual(recovered.measured.line.fragments[0]?.source, { start: 0, end: 3 });
  operation.close();
});

test("a long following word cannot spend a narrow preceding row's work budget", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: `ii ${"i".repeat(800)}`, breakLongWords: "codePoint" });
  const { flow, budget } = setup(font, 4_000);
  const start = flow.prepare(authored.definition, 100, authored.lineHeights);
  const before = budget.units;
  const row = flow.select(start, 5);
  assert.deepEqual([text(row), row.end], ["ii", 3]);
  assert.ok(budget.units - before < 100);
  assert.throws(() => flow.select(start, 3_000), diagnostic("LIMIT"));
  operation.close();
});

test("alternating exact widths and forked retries do not enumerate a long word's remaining suffix", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: "i", breakLongWords: "codePoint" });
  const { definition, lineHeights } = authored;
  const probe = (n: number) => {
    const { flow, budget } = setup(font, 100_000);
    const start = flow.prepare({ ...definition, runs: [{ text: "i".repeat(n) }] }, 100, lineHeights);
    let handle = start;
    const before = budget.units;
    for (let i = 0; i < 10; i++) {
      const width = i % 2 ? 6 : 5;
      const row = flow.select(handle, width);
      assert.deepEqual([text(row), row.start, row.end, row.width], ["ii", i * 2, (i + 1) * 2, width]);
      assert.ok(row.continuation);
      handle = row.continuation;
    }
    const fork = flow.select(start, 5 + Number.EPSILON * 4);
    assert.deepEqual([fork.width, text(fork), fork.start, fork.end], [5.000000000000001, "ii", 0, 2]);
    assert.equal(text(flow.select(start, 5)), "ii");
    const work = budget.units - before;
    assert.ok(work < 1_000);
    return work;
  };
  assert.equal(probe(10_000), probe(20_000));
  operation.close();
});

test("the optional cap precedes input traversal without weakening descriptor checks", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: "ii" });
  const { definition, lineHeights } = authored;
  let indices = 0;
  let lengthReads = 0;
  let enumerations = 0;
  const runs = new Proxy(Array(12).fill({ text: "" }), {
    get(target, key, receiver) {
      if (key === "length") return 0;
      return Reflect.get(target, key, receiver);
    },
    getOwnPropertyDescriptor(target, key) {
      if (key === "length") lengthReads++;
      else indices++;
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    ownKeys(target) {
      enumerations++;
      return Reflect.ownKeys(target);
    },
  });
  for (const cap of [0, 80]) {
    const { flow, budget } = setup(font, cap);
    assert.throws(() => flow.prepare({ ...definition, runs }, 5, lineHeights), diagnostic("LIMIT"));
    assert.deepEqual([lengthReads, indices, enumerations], [cap === 0 ? 0 : 1, 0, 0]);
    assert.ok(budget.units <= cap);
  }
  const run = Object.defineProperty({}, "text", {
    enumerable: true,
    get() {
      assert.fail("Source accessor executed");
    },
  }) as { text: string };
  const { flow } = setup(font);
  assert.throws(() => flow.prepare({ ...definition, runs: [run] }, 5, lineHeights), diagnostic("TYPE"));
  operation.close();
});

test("private capture copies just the keys, length and descriptors it observed once", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: "ii" });
  let lengthReads = 0;
  let enumerations = 0;
  let descriptors = 0;
  const run = new Proxy(
    { text: "ii", extra: true },
    {
      ownKeys: () => (++enumerations === 1 ? ["text"] : ["text", "extra"]),
      getOwnPropertyDescriptor(target, key) {
        descriptors++;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      get: () => assert.fail("Source value read outside its descriptor"),
    },
  );
  const runs = new Proxy([run], {
    getOwnPropertyDescriptor(target, key) {
      if (key === "length") lengthReads++;
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    get: () => assert.fail("Source array read outside its descriptor"),
  });
  const { flow } = setup(font);
  const handle = flow.prepare({ ...authored.definition, runs }, 5, authored.lineHeights);
  assert.equal(text(flow.select(handle, 5)), "ii");
  assert.deepEqual([lengthReads, enumerations, descriptors], [1, 1, 1]);
  operation.close();
});

test("private capture pays for the diagnostic path before inspecting a key's descriptor", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: "ii" });
  const key = "~/".repeat(96);
  let reads = 0;
  const input = new Proxy(
    { [key]: true, ...authored.definition },
    {
      getOwnPropertyDescriptor(target, key) {
        reads++;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    },
  );
  const { flow, budget } = setup(font, 400);
  assert.throws(() => flow.prepare(input, 5, authored.lineHeights), diagnostic("LIMIT"));
  assert.equal(reads, 0);
  assert.ok(budget.units > 0 && budget.units < 400);
  assert.throws(() => setup(font).flow.prepare(input, 5, authored.lineHeights), diagnostic("KEY"));
  operation.close();
});

test("private capture rejects null runs and invalid lengths with structured diagnostics", async () => {
  const font = await fixtureFont();
  const { authored, operation } = normalize(font, { children: "ii" });
  const { definition, lineHeights } = authored;
  const { flow } = setup(font);
  const nullRuns = [null] as unknown as typeof definition.runs;
  assert.throws(() => flow.prepare({ ...definition, runs: nullRuns }, 5, lineHeights), diagnostic("TYPE"));
  const runs = new Proxy([{ text: "ii" }], {
    getOwnPropertyDescriptor(target, key) {
      if (key !== "length") assert.fail("Invalid length reached an index");
      return { ...Reflect.getOwnPropertyDescriptor(target, key), value: 0x1_0000_0000 };
    },
  });
  assert.throws(() => flow.prepare({ ...definition, runs }, 5, lineHeights), diagnostic("TYPE"));
  const cyclic = { ...definition, runs: [{ text: "ii", style: {} }] };
  cyclic.runs[0]!.style = cyclic;
  assert.throws(() => flow.prepare(cyclic, 5, lineHeights), diagnostic("TYPE"));
  assert.throws(() => flow.prepare({ ...definition, lineHeight: Infinity }, 5, lineHeights), diagnostic("GEOMETRY"));
  operation.close();
});
