import assert from "node:assert/strict";
import test from "node:test";
import { DocumentError, type NodeDefinition, render } from "@updf/core";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { ellipse } from "@updf/geometry";
import { createTextService } from "@updf/text";
import { Block, Document, Flow, layout, Paragraph, pt, Span } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
import { cubicFlow } from "../../../tests/fixtures/cubic-flow.js";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};
const Left = floatable(Block);
const FloatPath = floatable(Path);
const triangle = (side: "left" | "right") =>
  [
    { type: "move", x: 0, y: 0 },
    { type: "line", x: 64, y: 0 },
    { type: "line", x: side === "left" ? 0 : 64, y: 64 },
    { type: "close" },
  ] as const;
const shape = (side: "left" | "right") =>
  h(FloatPath, { commands: triangle(side), side, paint: { fill: [0, 0, 1] } }, "shape");
const contour = (maxWork = 1000000) => textFlow({ visuals: [Path], maxWork });
function story(children: unknown, key = "story", fontSize = 10, leading = 12) {
  return h(Paragraph, { children, whiteSpace: "preserve", style: { fontSize, lineHeight: pt(leading) } } as never, key);
}
function run(body: unknown[], before = 0, install = contour(), marker = shape("left")) {
  const children = [before ? h(Block, { style: { height: before }, children: null }, "before") : null, marker, ...body];
  const flow = h(Flow, {
    pageSize: { width: 146, height: 130 },
    margins: { left: 8.1, right: 8.2, top: 10.3, bottom: 9.6 },
    children,
  } as never);
  const result = layout(h(Document, { children: flow }), options, install);
  const bytes = render(result.document, options);
  return { ...result, bytes, rows: result.document.pages.flatMap((page, i) => lines(page.children, i)) };
}
function lines(nodes: readonly NodeDefinition[], page: number) {
  return nodes.flatMap((node) => {
    if (node.type !== "paintGroup" || !node.transform || !node.clip) return [];
    const text = node.children
      .flatMap((n) => (n.type === "richText" ? n.paragraphs.flatMap((p) => p.runs.map((r) => r.text)) : []))
      .join("");
    const { clip, transform } = node;
    const top = transform[5] + clip.y;
    return [{ page, text, x: transform[4], y: transform[5], top, bottom: top + clip.height, width: clip.width }];
  });
}
function oracle(result: ReturnType<typeof run>, side: "left" | "right" = "left", copies = 1) {
  const page = result.placements.find((p) => p.sourceKeys?.includes("shape"))!.pageIndex;
  const group = result.document.pages[page]!.children.find(
    (n) => n.type === "paintGroup" && n.children[0]?.type === "path",
  );
  assert.ok(group?.type === "paintGroup" && group.transform);
  const path = group.children[0];
  assert.ok(path?.type === "path");
  assert.deepEqual(path.paint, { fill: [0, 0, 1], stroke: null });
  assert.deepEqual(path.commands, Array.from({ length: copies }, () => triangle(side)).flat());
  const [, , , , left, top] = group.transform;
  assert.equal(left, side === "left" ? 8.1 : 73.8);
  for (const row of result.rows.filter((r) => r.page === page)) {
    const dy = Math.min(row.y, row.top) - top;
    if (dy < 64) {
      if (side === "left") assert.ok(row.x - left >= 64 - Math.max(0, dy), JSON.stringify(row));
      else assert.ok(row.x + row.width <= left + Math.max(0, dy), JSON.stringify(row));
    }
    assert.ok(row.x + row.width <= 146 - 8.2);
  }
  assert.ok(Buffer.from(result.bytes).includes(Buffer.from("64 0 l")));
}
const words =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty.";
test("native triangle admits more text than its bounding box and defers the complete prefix", () => {
  const body = [story("Intro", "intro"), story(h(Span, { style: { color: [1, 0, 0] }, children: words }))];
  const result = run(body, 58.4);
  oracle(result);
  const rectangle = run(body, 58.4, textFlow(), h(Left, { style: { width: 64, height: 64 }, children: null }, "shape"));
  const narrow = (r: typeof result) => r.rows.filter((row) => row.x > 8.1);
  assert.ok(new Set(narrow(result).map((row) => row.width)).size >= 3);
  assert.ok(
    narrow(result)
      .map((r) => r.text)
      .join("").length >
      narrow(rectangle)
        .map((r) => r.text)
        .join("").length,
  );
  assert.equal(result.rows.map((row) => row.text).join(""), "Intro" + words);
  assert.deepEqual(
    result.placements.slice(0, 3).map((p) => [p.sourceIndex, p.pageIndex, p.sourceKeys]),
    [
      [0, 0, ["before"]],
      [1, 1, ["shape", "intro", "story"]],
      [3, 1, ["story"]],
    ],
  );
});
test("hard breaks, tight tall span and backwards ink at a fractional occupied origin", () => {
  const result = run(
    [
      story("A\nB", "first", 10, 12.4),
      story(h(Span, { style: { fontSize: 32 }, children: "M" }), "tight", 10, 3),
      story("C"),
    ],
    7.1,
  );
  oracle(result);
  assert.equal(result.placements[1]?.pageIndex, 0);
  assert.deepEqual(
    result.rows.map((r) => r.text),
    ["A", "B", "M", "C"],
  );
  const tall = result.rows[2]!;
  assert.ok(tall.top < tall.y && tall.x > 8.1 + 64 - 24.8);
});
const code = (expected: string) => (error: unknown) =>
  error instanceof DocumentError && error.diagnostics[0]?.code === expected;
type Shape = "left" | "right" | "rectangle";
const shortBody = { pageHeight: 120, margin: 40 };
function smallPage(
  side: Shape,
  width: number,
  height: number,
  body: unknown[],
  before = 0,
  page = { pageHeight: 100, margin: 10 },
) {
  const commands = [
    { type: "move", x: 0, y: 0 },
    { type: "line", x: width, y: 0 },
    { type: "line", x: 0, y: height },
    { type: "close" },
  ] as const;
  const marker =
    side === "rectangle"
      ? h(Left, { style: { width, height }, children: null }, "shape")
      : h(FloatPath, { commands, side }, "shape");
  const children = [before ? h(Block, { style: { height: before }, children: null }, "before") : null, marker, ...body];
  const flow = h(Flow, {
    pageSize: { width: 100, height: page.pageHeight },
    margins: { top: page.margin, bottom: page.margin, left: 10, right: 10 },
    children,
  } as never);
  const result = layout(h(Document, { children: flow }), options, side === "rectangle" ? textFlow() : contour());
  render(result.document, options);
  return {
    placements: result.placements.map((p) => [p.pageIndex, p.sourceKeys]),
    rows: result.document.pages.flatMap((page, i) => lines(page.children, i)),
  };
}
for (const side of ["left", "right", "rectangle"] as const) {
  for (const leading of [35, 36, 40]) {
    test(`${side}: fresh ink boundary after ${leading}pt prefix`, () => {
      const place = (size: number) =>
        smallPage(side, 20, 40, [story("A", "first", 10, leading), story("g", "tight", size, 5)], 0, shortBody);
      assert.deepEqual(
        place(75).rows.map((r) => [r.page, r.text, r.width, r.top]),
        [
          [0, "A", 60, 40],
          [1, "g", 80, 5],
        ],
      );
      assert.throws(() => place(78), code("LAYOUT_OVERSIZED"));
    });
  }
  test(`${side}: blocked and absent side slots cannot bypass fresh ink bounds`, () => {
    for (const width of [79, 80]) {
      assert.throws(
        () => smallPage(side, width, 40, [story("g", "tight", 78, 5)], 0, shortBody),
        code("LAYOUT_OVERSIZED"),
      );
    }
  });
  test(`${side}: a rounded-away increment releases the unconsumed row`, () => {
    const place = (leading: number) => smallPage(side, 20, 24, [story("A"), story("B", "tiny", 10, leading)]);
    const result = place(1e-300);
    assert.deepEqual(result.placements, [
      [0, ["shape", "story"]],
      [0, ["tiny"]],
    ]);
    assert.deepEqual(
      result.rows.map((r) => [r.text, r.width, r.top]),
      [
        ["A", 60, 10],
        ["B", 80, 34],
      ],
    );
    assert.ok(place(1).rows[1]!.width < 80);
  });
  test(`${side}: uncertifiable right-aligned ink clears without consuming the row`, () => {
    const style = { fontSize: 10, lineHeight: pt(12), textAlign: "right" } as const;
    const body = [h(Paragraph, { style, children: "Example" }, "story")];
    const control = smallPage(side, 16, 24, body);
    assert.deepEqual(control.placements, [[0, ["shape", "story"]]]);
    assert.deepEqual(
      control.rows.map((r) => [r.text, r.width, r.y]),
      [["Example", 64, 10]],
    );
    const fallback = smallPage(side, 17, 24, body);
    assert.deepEqual(fallback.placements, [
      [0, ["shape"]],
      [0, ["story"]],
    ]);
    assert.deepEqual(
      fallback.rows.map((r) => [r.text, r.width, r.y]),
      [["Example", 80, 34]],
    );
  });
  for (const height of [72, 73, 80]) {
    test(`${side}: ${height}pt shape leaves the seventh row for full-width continuation`, () => {
      for (const before of [0, 12]) {
        const page = before ? 1 : 0;
        const result = smallPage(side, 20, height, [story("A\nB\nC\nD\nE\nF\nG")], before);
        assert.deepEqual(result.placements.slice(page), [
          [page, ["shape", "story"]],
          [page + 1, ["story"]],
        ]);
        assert.equal(result.rows.map((r) => r.text).join(""), "ABCDEFG");
        assert.ok(result.rows.slice(0, 6).every((r) => r.page === page && r.width < 80));
        assert.deepEqual(
          result.rows.slice(6).map((r) => [r.page, r.text, r.width]),
          [[page + 1, "G", 80]],
        );
      }
    });
  }
  test(`${side}: tight final row fits by leading but its ink needs a fresh page`, () => {
    const result = smallPage(side, 20, 80, [story("A\nB\nC\nD\nE\nF"), story("g", "tight", 20, 5)]);
    assert.deepEqual(result.placements, [
      [0, ["shape", "story"]],
      [1, ["tight"]],
    ]);
    assert.equal(result.rows.map((r) => r.text).join(""), "ABCDEFg");
    assert.equal(result.rows.at(-1)?.width, 80);
  });
}
test("blocked token clears before full-width continuation, including later backwards ink", () => {
  const token = "MMMMMMMMMM";
  const result = run([story(token), story("A", "tight", 48, 2)]);
  oracle(result);
  assert.deepEqual(
    result.rows.map((r) => r.text),
    [token, "A"],
  );
  assert.ok(result.rows.every((row) => row.x === 8.1));
  assert.deepEqual(result.placements[0]?.sourceKeys, ["shape"]);
  assert.throws(() => run([story(token.repeat(3))]), code("TOKEN_OVERFLOW"));
});
test("bounded work is cumulative across sibling paragraphs", () => {
  const first = story("A", "first");
  let low = 0,
    high = 10000;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    try {
      run([first], 0, contour(mid));
      high = mid;
    } catch (error) {
      assert.ok(code("LIMIT")(error));
      low = mid;
    }
  }
  assert.equal(run([first], 0, contour(high)).rows.length, 1);
  assert.throws(() => run([first, story("B")], 0, contour(high)), code("LIMIT"));
});
test("backward ink forces a second projection from the same cursor before committing", () => {
  const body = [story("A", "first"), story("M", "tight", 32, 3)];
  // 200 coincident closed contours isolate projection work: 1601 setup + 601 per query.
  const marker = h(
    FloatPath,
    { commands: Array.from({ length: 200 }, () => triangle("left")).flat(), paint: { fill: [0, 0, 1] } },
    "shape",
  );
  assert.throws(() => run(body, 0, contour(9211), marker), code("LIMIT"));
  const result = run(body, 0, contour(9212), marker);
  oracle(result, "left", 200);
  assert.deepEqual(
    result.rows.map((row) => row.text),
    ["A", "M"],
  );
});

test("right alignment preserves the authored diagonal, clip envelope and trailing key", () => {
  const result = run(
    [story(words), h(Block, { style: { height: 4 }, children: null }, "after")],
    7.1,
    contour(),
    shape("right"),
  );
  oracle(result, "right");
  assert.ok(new Set(result.rows.map((r) => r.width)).size >= 4);
  assert.equal(result.rows.map((r) => r.text).join(""), words);
  assert.deepEqual(result.placements.at(-1)?.sourceKeys, ["after"]);
});

test("an expanding contour uses the bottom of the actual clip, not just the slot top or baseline", () => {
  const commands = [
    { type: "move", x: 0, y: 0 },
    { type: "line", x: 64, y: 64 },
    { type: "line", x: 0, y: 64 },
    { type: "close" },
  ] as const;
  const result = run(
    [story("A", "first", 10, 18), story("M", "second", 32, 3)],
    7.1,
    contour(),
    h(FloatPath, { commands }, "shape"),
  );
  const groups = result.document.pages[0]!.children.filter((n) => n.type === "paintGroup");
  const visual = groups.find((n) => n.children[0]?.type === "path")!.transform!;
  const clips = groups.filter((n) => n.clip);
  assert.equal(clips.length, 2);
  for (const group of clips) {
    const [, , , , x, y] = group.transform!;
    const clip = group.clip!;
    const bottom = y + clip.y + clip.height;
    assert.ok(x - visual[4] >= bottom - visual[5]);
    assert.ok(x < visual[4] + 64);
  }
  assert.ok(clips[1]!.clip!.height > 3);
});

// Each quadrant is monotone. Invert its Bernstein ordinate at the closest
// point of the actual clip to the equator, without using projection hulls.
function reach(distance: number, rx: number, ry: number) {
  const k = (4 * (Math.sqrt(2) - 1)) / 3;
  const ordinate = (t: number) => 3 * (1 - t) ** 2 * t * k + 3 * (1 - t) * t ** 2 + t ** 3;
  let low = 0,
    high = 1;
  for (let i = 0; i < 60; i++) {
    const t = (low + high) / 2;
    if (ry * ordinate(t) < distance) low = t;
    else high = t;
  }
  return rx * ordinate(1 - low);
}
for (const side of ["left", "right"] as const) {
  for (const rx of [32, 44]) {
    test(`${side} cubic rx=${rx}: whole clips clear ink across deferral and exact continuation`, () => {
      const commands = rx === 32 ? ellipse(rx, rx, rx) : ellipse(rx, 32, rx, 32);
      const marker = h(FloatPath, { side, commands }, "shape");
      const source = "a b c d e f g h i j k l m n o p q r s t u v w x y z ".repeat(5);
      const body = [story(source)];
      const result = run(body, 58.4, contour(), marker);
      const box = h(Left, { style: { width: 2 * rx, height: 64 }, children: null }, "shape");
      const rect = run(body, 58.4, textFlow(), box);
      const prefix = (r: typeof result) =>
        r.rows
          .filter((row) => row.page === 1 && row.y < 74.3)
          .map((row) => row.text)
          .join("");
      assert.ok(prefix(result).length > prefix(rect).length);
      assert.equal(result.rows.map((row) => row.text).join(""), source);
      assert.ok(result.rows.at(-1)!.page > 1);
      const tall = run([story("A", "first", 10, 18), story("M", "tight", 32, 3)], 58.4, contour(), marker);
      assert.ok(tall.rows[1]!.top < tall.rows[1]!.y && tall.rows[1]!.bottom > tall.rows[1]!.y + 3);
      for (const r of [result, tall]) {
        assert.equal(r.placements[1]?.pageIndex, 1);
        const visual = r.document.pages[1]!.children[0];
        assert.ok(visual?.type === "paintGroup" && visual.transform && visual.children[0]?.type === "path");
        assert.deepEqual(visual.children[0].commands, commands);
        const cx = visual.transform[4] + rx,
          cy = visual.transform[5] + 32;
        for (const row of r.rows.filter((row) => row.page === 1)) {
          const dy = Math.max(0, row.top - cy, cy - row.bottom);
          if (dy > 32) continue;
          const dx = reach(dy, rx, 32);
          assert.ok(side === "left" ? row.x >= cx + dx : row.x + row.width <= cx - dx);
        }
      }
    });
  }
  test(`${side} browser fixture retains four PDF cubics`, () => {
    const pdf = Buffer.from(cubicFlow(side).bytes).toString("latin1");
    assert.equal(pdf.match(/ c\n/g)?.length, 4);
  });
}
test("circle projection charges setup and all three queries at the split work boundary", () => {
  // Coincident contours isolate projection from cursor work: 2721 setup + 3 × 1301.
  const commands = Array.from({ length: 20 }, () => ellipse(32, 32, 32)).flat();
  const marker = h(FloatPath, { commands }, "shape");
  const place = (work: number) => run([story("A")], 0, contour(work), marker);
  assert.throws(() => place(13247), code("LIMIT"));
  assert.equal(place(13248).rows[0]?.text, "A");
});
