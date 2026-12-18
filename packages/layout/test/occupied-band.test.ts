import assert from "node:assert/strict";
import test from "node:test";
import { commands, DocumentError } from "@updf/core/internal";
import { bits, dyadic, value } from "@updf/layout-boxes/numeric";
import { derivedAxis } from "../src/axis.js";
import { occupiedBand } from "../src/occupied-band.js";

const path = "/band";
const frame = {
  horizontal: derivedAxis(19.3, 153.7, path),
  vertical: derivedAxis(10.1, 1500.2, path),
};
const box = { width: 96.7, height: 75.8 };
const sides = ["left", "right"] as const;
const exact = (n: number) => dyadic(bits(n));
const next = (n: number) => value(bits(n) + 1n);
const close = { type: "close" };
function polygon(...points: [number, number][]) {
  return [...points.map(([x, y], i) => ({ type: i ? "line" : "move", x, y })), close];
}
function row(offset: number, height = 0, y = 0, bottom = height) {
  return { offset, end: offset + height, height, clip: { y, height: bottom - y } };
}
const peak = 32.7;
const input = commands(
  [
    ...polygon([2.31, 0], [91.23, 0], [7.03, 30], [92.19, peak], [3, next(peak)], [72.43, 74.2], [0.53, 74.2]),
    ...polygon([36, 44], [36, 44], [87, 44], [87, 47]),
  ],
  path,
);

type Point = { x: number; y: number };
type Band = ReturnType<typeof occupiedBand>;
type Row = ReturnType<typeof row>;

// Independent separating-line oracle: no interpolation, projection loss estimate
// or quotient. Test both ends of each clipped segment by cross multiplication.
function separates(p: Point, q: Point, low: number, high: number, boundary: bigint, left: boolean) {
  const [a, b] = p.y <= q.y ? [p, q] : [q, p];
  if (high < a.y || low > b.y) return;
  const safe = (delta: bigint) => assert.ok(left ? delta <= 0n : delta >= 0n);
  if (a.y === b.y) {
    safe(exact(a.x) - boundary);
    safe(exact(b.x) - boundary);
    return;
  }
  for (const y of [Math.max(a.y, low), Math.min(b.y, high)]) {
    const upper = (exact(a.x) - boundary) * (exact(b.y) - exact(y));
    const lower = (exact(b.x) - boundary) * (exact(y) - exact(a.y));
    safe(upper + lower);
  }
}

function oracle(band: Band, slot: Row, origin: number, left: boolean, axes = frame) {
  const result = band.query(slot);
  assert.ok(result && result.width > 0);
  const { start, end } = axes.horizontal;
  const x = start + result.x;
  assert.ok(x >= start && x + result.width <= end);
  assert.ok(exact(x) + exact(result.width) <= exact(end));
  const boundary = left ? exact(x) : exact(x + result.width);
  const y = origin + slot.offset;
  const low = Math.min(y, y + slot.clip.y);
  const high = Math.max(
    origin + slot.end,
    y + slot.height,
    y + (slot.clip.y + slot.clip.height),
    y + slot.clip.y + slot.clip.height,
  );
  let first: Point | undefined;
  let last: Point | undefined;
  for (const command of input) {
    const current = command.type === "close" ? first! : { x: start + band.visualX + command.x, y: origin + command.y };
    if (command.type === "move") first = current;
    else {
      separates(last!, current, low, high, boundary, left);
      if (!left) separates(last!, current, low, high, exact(x) + exact(result.width), left);
    }
    last = current;
  }
}

test("translated slopes, adjacent vertices, collapsed y and both native clip associations", () => {
  const wide = { horizontal: derivedAxis(2 ** 35 + 0.1, 2 ** 36, path), vertical: frame.vertical };
  for (const axes of [frame, wide]) {
    for (const side of sides) {
      const band = occupiedBand(input, box, side, axes, 100000, path);
      challenge(band, side === "left", axes);
      assert.equal(band.commands, input);
    }
  }
});

function challenge(band: Band, left: boolean, axes: typeof frame) {
  for (const origin of [10.1, 19.3, 127.99999999999999, 511.1, 1024.2, 1400.09]) {
    for (const offset of [0, 4.23, 12.6, 30, value(bits(peak) - 1n), peak, next(peak), 41.8, 44, 74.2]) {
      oracle(band, row(offset), origin, left, axes);
      oracle(band, row(offset, 1.19, -0.07, 2.67), origin, left, axes);
      oracle(band, row(offset, 0.27, -4.5, 6.37), origin, left, axes);
    }
  }
}

test("nonmonotone widths recover without whole-point rounding; either clip overhang can narrow", () => {
  const right = commands(
    [
      ...polygon([96, 0], [5.47, 0], [89.67, 30], [4.51, peak], [93.7, next(peak)], [24.27, 74.2], [96, 74.2]),
      ...polygon([60, 44], [9.7, 44], [9.7, 47]),
    ],
    path,
  );
  for (const side of sides) {
    const authored = side === "left" ? input : right;
    const band = occupiedBand(authored, box, side, frame, 1000, path);
    const width = (slot: Row) => band.query(slot)!.width;
    const full = frame.horizontal.nominalExtent;
    assert.ok(width(row(30)) > full - 7.031);
    assert.ok(width(row(31, 0.1)) > width(row(31, 0.1, 0, 2)));
    assert.ok(width(row(34, 0.1)) > width(row(34, 0.1, -2)));
    assert.ok(width(row(30, 5)) <= full - 92);
    assert.ok(width({ ...row(30, 1), end: 33 }) <= full - 92);
    assert.ok(width(row(44)) <= full - 86.99);
    assert.ok(width(row(75)) > full - 0.001);
    assert.ok(Object.isFrozen(band.commands) && band.commands.every(Object.isFrozen));
    const origin = frame.horizontal.start + band.visualX;
    assert.ok(origin + box.width <= frame.horizontal.end);
    assert.equal(band.commands, authored);
    if (side === "right") assert.ok(origin + box.width > frame.horizontal.end - 0.001);
  }
});

test("asymmetric artwork translates without reflection; opposite edges constrain text", () => {
  const shape = commands(polygon([1.25, 0], [12.5, 0], [12.5, 20], [1.25, 20]), path);
  const axes = { ...frame, horizontal: derivedAxis(8.25, 108.25, path) };
  for (const side of sides) {
    const band = occupiedBand(shape, { width: 40.5, height: 20 }, side, axes, 100, path);
    assert.equal(band.visualX, side === "left" ? 0 : 59.5);
    assert.deepEqual(band.query(row(5, 10)), side === "left" ? { x: 12.5, width: 87.5 } : { x: 0, width: 60.75 });
    assert.equal(band.commands, shape);
  }
});

test("full-width obstruction blocks; subnormal depth is not erased", () => {
  const axes = { ...frame, horizontal: derivedAxis(0, 100, path) };
  for (const side of sides) {
    const [edge, opposite] = side === "left" ? [0, 100] : [100, 0];
    const tiny = Number.MIN_VALUE;
    const shape = commands(polygon([edge, 0], [opposite, 0], [tiny, 10], [tiny, 20], [edge, 20]), path);
    const band = occupiedBand(shape, { width: 100, height: 20 }, side, axes, 100, path);
    assert.equal(band.query(row(0)), undefined);
    const result = band.query(row(15))!;
    if (side === "left") assert.equal(result.x, Number.MIN_VALUE);
    else assert.equal(result.width, Number.MIN_VALUE);
  }
});

test("closed contour grammar and exact domains reject malformed inputs", () => {
  const move = { type: "move", x: 0, y: 0 };
  const line = { type: "line", x: 1, y: 1 };
  const curve = { ...line, type: "cubic", x1: 1, x2: 1, y1: 1, y2: 1 };
  for (const invalid of [
    [],
    [move],
    [move, close],
    [move, line, close],
    [move, line, line],
    [move, move, line, line, close],
    [move, line, curve, close, move, line, close],
    [...input, close],
    [...input, line, close],
    polygon([0, 0], [next(box.width), 0], [0, 1]),
    polygon([0, 0], [1, next(box.height)], [0, 1]),
    polygon([0, 0], [-Number.MIN_VALUE, 0], [0, 1]),
    polygon([0, 0], [NaN, 0], [0, 1]),
  ])
    assert.throws(() => occupiedBand(commands(invalid, path), box, "left", frame, 100, path), DocumentError);
  for (const width of [0, -1, NaN, Infinity, next(frame.horizontal.capacity)])
    assert.throws(() => occupiedBand(input, { ...box, width }, "right", frame, 100, path), DocumentError);
  const band = occupiedBand(input, box, "left", frame, 1000, path);
  for (const slot of [row(-1), row(NaN), row(1, Infinity), row(1, 1, 0, -1), { ...row(1), end: 0 }])
    assert.throws(() => band.query(slot), DocumentError);
});

test("preparation and every speculative scan share one exact work limit", () => {
  const prepare = (limit: number) => occupiedBand(input, box, "right", frame, limit, path);
  const limited = (e: unknown) => e instanceof DocumentError && e.diagnostics[0]?.code === "LIMIT";
  const setup = 1 + 2 * input.length;
  const scan = 1 + input.length - 2;
  for (const limit of [-1, 1.5, Infinity, setup - 1]) assert.throws(() => prepare(limit), limited);
  const band = prepare(setup + 2 * scan);
  assert.ok(band.query(row(0)));
  assert.ok(band.query(row(76)));
  assert.throws(() => band.query(row(1)), limited);
  assert.throws(() => prepare(setup + scan - 1).query(row(1)), limited);
});
