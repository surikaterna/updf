import assert from "node:assert/strict";
import test from "node:test";
import { commands, DocumentError } from "@updf/core/internal";
import { ellipse } from "@updf/geometry";
import { bits, dyadic, value } from "@updf/layout-boxes/numeric";
import { derivedAxis } from "../src/axis.js";
import { occupiedBand } from "../src/occupied-band.js";

const path = "/curve";
const sides = ["left", "right"] as const;
const exact = (n: number) => dyadic(bits(n));
const next = (n: number) => value(bits(n) + 1n);
const box = { width: 100, height: 100 };
const frame = { horizontal: derivedAxis(0, 200, path), vertical: derivedAxis(0, 200, path) };
const move = { type: "move", x: 0, y: 0 };
const curve = { type: "cubic", x1: 100, y1: 100, x2: 100, y2: 100, x: 0, y: 0 };
const close = { type: "close" };
const row = (offset: number, height = 0, y = 0, clip = height) => ({
  offset,
  end: offset + height,
  height,
  clip: { y, height: clip },
});

test("four original cubics recover space at both poles, not across the center", () => {
  for (const height of [100, 4]) {
    const shape = ellipse(50, height / 2, 50, height / 2);
    for (const side of sides) {
      const band = occupiedBand(shape, { width: 100, height }, side, frame, 1000, path);
      assert.equal(band.commands, shape);
      assert.equal(shape.filter((c) => c.type === "cubic").length, 4);
      assert.ok(band.query(row(0, height / 10))!.width >= 110);
      assert.ok(band.query(row(height * 0.9, height / 10))!.width >= 110);
      assert.equal(band.query(row(height / 2))!.width, 100);
      assert.equal(band.query(row(height + 1))!.width, 200);
    }
  }
});

test("interior tangent is inclusive; asymmetric right artwork is translated, not reflected", () => {
  const shape = commands([move, curve, close], path);
  const left = occupiedBand(shape, box, "left", frame, 500, path);
  const right = occupiedBand(shape, box, "right", frame, 500, path);
  assert.deepEqual(left.query(row(75)), { x: 75, width: 125 });
  assert.deepEqual(right.query(row(75)), { x: 0, width: 175 - 75 / 64 });
  assert.equal(right.visualX, 100);
  assert.equal(right.commands, shape);
  assert.equal(left.query(row(75.01))!.width, 200);
  assert.equal(left.query(row(76, 1, -1, 2))!.width, 125);
});

test("closing chord survives subdivision and mixed subpaths", () => {
  const shape = commands(
    [
      { ...move, x: 100, y: 20 },
      { ...curve, x1: 0, x2: 0, x: 100, y: 100 },
      close,
      move,
      { type: "line", x: 70, y: 5 },
      { ...curve, x1: 0, y1: 0, x2: 0, y2: 0 },
      close,
    ],
    path,
  );
  const band = occupiedBand(shape, box, "left", frame, 500, path);
  assert.equal(band.query(row(50))!.x, 100);
  assert.equal(band.query(row(5))!.x, 70);
});

type Point = [number, number];
type Controls = [Point, Point, Point, Point];
type Band = ReturnType<typeof occupiedBand>;
type Slot = ReturnType<typeof row>;

// Evaluate the Bernstein polynomial at rational parameters without division.
function samples(points: Point[], x: (v: number) => bigint, y: (v: number) => bigint) {
  const controls = points.map(([u, v]) => ({ x: x(u), y: y(v) }));
  const denominator = 90n;
  const result = [];
  for (let i = 0n; i <= denominator; i++) {
    const j = denominator - i;
    const weights = [j ** 3n, 3n * j * j * i, 3n * j * i * i, i ** 3n];
    const numerator = (key: "x" | "y") => controls.reduce((sum, p, k) => sum + weights[k]! * p[key], 0n);
    result.push({ x: numerator("x"), y: numerator("y"), scale: denominator ** 3n });
  }
  return result;
}

function slotBounds(origin: number, slot: Slot) {
  const top = origin + slot.offset;
  const base = exact(origin) + exact(slot.offset);
  const low = base - exact(-slot.clip.y);
  const bottom = top + slot.clip.y + slot.clip.height;
  const highs = [
    exact(origin) + exact(slot.end),
    base + exact(slot.height),
    low + exact(slot.clip.height),
    exact(origin + slot.end),
    exact(top + slot.height),
    exact(bottom),
    exact(top + (slot.clip.y + slot.clip.height)),
  ];
  const rounded = exact(top + slot.clip.y);
  return { low: low < rounded ? low : rounded, high: highs.reduce((a, b) => (a > b ? a : b)) };
}

function separate(band: Band, left: boolean, axes: typeof frame, slot: Slot, points: ReturnType<typeof samples>) {
  const result = band.query(slot);
  assert.ok(result && result.width > 0);
  const { start, end } = axes.horizontal;
  const native = start + result.x;
  assert.ok(native + result.width <= end);
  const offset = exact(start) + exact(result.x);
  const boundaries = left ? [offset, exact(native)] : [offset + exact(result.width), exact(native + result.width)];
  const { low, high } = slotBounds(axes.vertical.start, slot);
  for (const { x, y, scale } of points) {
    if (y < low * scale || y > high * scale) continue;
    for (const edge of boundaries) assert.ok(left ? x <= edge * scale : x >= edge * scale);
  }
}

function challenge(points: Controls, axes: typeof frame, left: boolean) {
  const [[x, y], [x1, y1], [x2, y2], end] = points;
  const shape = commands([{ ...move, x, y }, { ...curve, x1, y1, x2, y2, x: end[0], y: end[1] }, close], path);
  const band = occupiedBand(shape, box, left ? "left" : "right", axes, 10000, path);
  const start = axes.horizontal.start;
  const origin = axes.vertical.start;
  const visual = start + band.visualX;
  const translated = samples(
    points,
    (v) => exact(start) + exact(band.visualX) + exact(v),
    (v) => exact(origin) + exact(v),
  );
  const native = samples(
    points,
    (v) => exact(visual + v),
    (v) => exact(origin + v),
  );
  const associated = samples(
    points,
    (v) => exact(visual) + exact(v),
    (v) => exact(origin) + exact(v),
  );
  const all = [...translated, ...native, ...associated];
  for (const offset of [0, Number.MIN_VALUE, 0.1, 1.7, 17.12, 32, 49.9, 50, 67, 75, next(75), 89.9, 100]) {
    separate(band, left, axes, row(offset), all);
    separate(band, left, axes, row(offset, 10.1, -0.07, 12.3), all);
    separate(band, left, axes, row(offset, 0.1, -4.5, 5), all);
  }
}

test("rational Bernstein separation for loops, reversed controls, fractions and collapsed translations", () => {
  const fractional = { horizontal: derivedAxis(19.3, 153.7, path), vertical: derivedAxis(10.1, 1500.2, path) };
  const large = derivedAxis(2 ** 35 + 0.1, 2 ** 36, path);
  const curves: Controls[] = [
    [
      [5.1, 0],
      [91.7, 99.3],
      [0.01, 100],
      [5.1, 0],
    ],
    [
      [99.9, 0],
      [0.3, 100],
      [0.1, 0],
      [95.3, 100],
    ],
    [
      [0, 50],
      [100, 50],
      [100, 50],
      [0, 50],
    ],
    [
      [0, 0],
      [0.1, Number.MIN_VALUE],
      [100, 0],
      [0, 0],
    ],
  ];
  for (const axes of [frame, fractional, { horizontal: large, vertical: large }]) {
    for (const points of curves) {
      for (const side of sides) {
        challenge(points, axes, side === "left");
        challenge([points[3], points[2], points[1], points[0]], axes, side === "left");
      }
    }
  }
});

test("subnormal control hulls round outward even on the signed right", () => {
  const tiny = Number.MIN_VALUE;
  const axes = { ...frame, horizontal: derivedAxis(0, 100, path) };
  for (const side of sides) {
    const x = side === "left" ? 0 : 2 * tiny;
    const shape = commands([{ ...move, x }, { ...curve, x1: tiny, x2: tiny, x }, close], path);
    const result = occupiedBand(shape, box, side, axes, 100, path).query(row(75))!;
    assert.equal(side === "left" ? result.x : result.width, tiny);
  }
});

test("explicit closure and exact box domains include both controls and endpoints", () => {
  const reject = (input: unknown[]) =>
    assert.throws(() => occupiedBand(commands(input, path), box, "left", frame, 1000, path), DocumentError);
  for (const input of [
    [curve, close],
    [move, curve],
    [move, curve, move, curve, close],
    [move, curve, close, curve, close],
  ])
    reject(input);
  for (const key of ["x1", "y1", "x2", "y2", "x", "y"]) {
    for (const bad of [undefined, -Number.MIN_VALUE, next(100), NaN, Infinity])
      reject([move, { ...curve, [key]: bad }, close]);
  }
});

test("precharge each split and leaf; all leaves and chords count on every scan, even misses", () => {
  const shape = commands([move, curve, close, move, curve, curve, close], path);
  const prepare = (limit: number) => occupiedBand(shape, box, "right", frame, limit, path);
  const limited = (e: unknown) => e instanceof DocumentError && e.diagnostics[0]?.code === "LIMIT";
  const setup = 1 + 2 * shape.length + 3 * (15 + 16);
  const scan = 1 + 3 * 16 + 2;
  assert.throws(() => prepare(setup - 1), limited);
  assert.throws(() => prepare(setup).query(row(0)), limited);
  assert.throws(() => prepare(setup + scan - 1).query(row(101)), limited);
  const band = prepare(setup + 2 * scan);
  assert.ok(band.query(row(101)));
  assert.ok(band.query(row(0)));
  assert.throws(() => band.query(row(0)), limited);
});
