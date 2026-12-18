import assert from "node:assert/strict";
import test from "node:test";
import { checkLimit, DocumentError } from "@updf/core/internal";
import { bits, dyadic, value } from "@updf/layout-boxes/numeric";
import { derivedAxis } from "../src/axis.js";
import { pngBand } from "../src/png-band.js";

const path = "/image";
const sides = ["left", "right"] as const;
const exact = (n: number) => dyadic(bits(n));
const axis = (start: number, end: number) => derivedAxis(start, end, path);
const frame = { horizontal: axis(8.25, 108.25), vertical: axis(10.1, 1500.2) };
const mask = ["..#..#.", ".......", "#......", "....#..", "......#"];
const box = { width: 42, height: 50 };
function source(lines = mask, reads: number[] = []) {
  return {
    width: lines[0]!.length,
    height: lines.length,
    row(index: number) {
      reads.push(index);
      const line = lines[index]!;
      const first = line.indexOf("#");
      return first < 0 ? null : { first, end: line.lastIndexOf("#") + 1 };
    },
  };
}
function operation(limit = 100000) {
  let work = 0;
  return (amount: number) => {
    work = checkLimit(work + amount, limit, path, "Operation");
  };
}
function slot(offset: number, height = 0, y = 0, bottom = height) {
  return { offset, end: offset + height, height, clip: { y, height: bottom - y } };
}

test("translated, not mirrored; islands, clear gaps, closed edges and rechecked ink", () => {
  for (const side of sides) {
    const band = pngBand(source(), box, side, frame, 100, operation(), path);
    const width = (line: ReturnType<typeof slot>) => band.query(line)!.width;
    assert.equal(band.visualX, side === "left" ? 0 : 58);
    assert.equal(width(slot(5)), side === "left" ? 64 : 70);
    assert.equal(width(slot(10)), width(slot(5)));
    assert.equal(width(slot(15, 2)), 100);
    assert.equal(width(slot(15, 2, -5)), width(slot(5)));
    assert.equal(width(slot(15, 2, 0, 5)), width(slot(25)));
    assert.equal(width({ ...slot(15, 2), end: 20 }), width(slot(25)));
    assert.equal(width(slot(25)), side === "left" ? 94 : 58);
    assert.equal(width(slot(50)), side === "left" ? 58 : 94);
    assert.equal(width(slot(51)), 100);
    const full = { ...box, width: 100 };
    assert.equal(pngBand(source(), full, side, frame, 20, operation(), path).query(slot(0, 50)), undefined);
    const clear = pngBand(source(["..."]), full, side, frame, 20, operation(), path);
    assert.deepEqual(clear.query(slot(0, 50)), { x: 0, width: 100 });
  }
});

// Brute force each opaque cell, without using row extrema, inverse projection,
// spacing allowances, or a rounded point-per-pixel scale.
function oracle(
  band: ReturnType<typeof pngBand>,
  line: ReturnType<typeof slot>,
  origin: number,
  side: (typeof sides)[number],
  axes: typeof frame,
  size: typeof box,
) {
  const result = band.query(line);
  assert.ok(result && result.width > 0);
  const { start, end } = axes.horizontal;
  const x = start + result.x;
  assert.ok(x >= start && x + result.width <= end && exact(x) + exact(result.width) <= exact(end));
  const image = exact(start + band.visualX);
  const y = origin + line.offset;
  const low = exact(y + line.clip.y) - exact(origin);
  const high =
    exact(
      Math.max(
        origin + line.end,
        y + line.height,
        y + line.clip.y + line.clip.height,
        y + (line.clip.y + line.clip.height),
      ),
    ) - exact(origin);
  const rows = BigInt(mask.length);
  for (const [j, pixels] of mask.entries()) {
    if (BigInt(j + 1) * exact(size.height) < low * rows || BigInt(j) * exact(size.height) > high * rows) continue;
    const columns = BigInt(pixels.length);
    for (const [i, pixel] of [...pixels].entries()) {
      if (pixel !== "#") continue;
      const cell = image * columns + BigInt(i) * exact(size.width);
      if (side === "left") assert.ok(exact(x) * columns >= cell + exact(size.width));
      else {
        assert.ok((exact(x) + exact(result.width)) * columns <= cell);
        assert.ok(exact(x + result.width) * columns <= cell);
      }
    }
  }
}

function challenge(scale: number) {
  const axes = { horizontal: axis(19.3 * scale, 153.7 * scale), vertical: axis(10.1 * scale, 1500.2 * scale) };
  const size = { width: 96.7 * scale, height: 75.8 * scale };
  for (const side of sides) {
    const band = pngBand(source(), size, side, axes, 100000, operation(), path);
    for (const origin of [10.1, 127.99999999999999, 511.1, 1400.09]) {
      for (const offset of offsets(size.height)) {
        oracle(band, slot(offset), origin * scale, side, axes, size);
        oracle(band, slot(offset, 1.3 * scale, -2.7 * scale, 5.2 * scale), origin * scale, side, axes, size);
      }
    }
  }
}
function offsets(height: number) {
  return [
    0,
    ...[1, 2, 3, 4, 5].flatMap((i) => {
      const edge = bits((height / 5) * i);
      return [value(edge - 1n), value(edge), value(edge + 1n)];
    }),
  ];
}
test("fractional nonuniform cells, neighboring ULPs and native origins at extreme scales", () => {
  for (const scale of [Number.MIN_VALUE, 1, 2 ** 1010]) challenge(scale);
});

test("subnormal rational edge rounds outward, never through an occupied cell", () => {
  const tiny = Number.MIN_VALUE;
  const axes = { ...frame, horizontal: axis(0, 10 * tiny) };
  for (const side of sides) {
    const band = pngBand(source([".#."]), { ...box, width: 4 * tiny }, side, axes, 10, operation(), path);
    assert.deepEqual(band.query(slot(0)), { x: side === "left" ? 3 * tiny : 0, width: 7 * tiny });
  }
});

const limited = (e: unknown) => e instanceof DocumentError && e.diagnostics[0]?.code === "LIMIT";
test("setup, speculation, retries and every intersecting row are precharged before lookup", () => {
  const reads: number[] = [];
  const make = (work: number) => pngBand(source(mask, reads), box, "left", frame, work, operation(), path);
  for (const work of [0, -1, 1.5, Infinity, 2 ** 53]) assert.throws(() => make(work), limited);
  assert.throws(() => make(3).query(slot(20)), limited);
  assert.deepEqual(reads, []);
  const band = make(1 + 2 * 3 + 1);
  band.query(slot(20));
  band.query(slot(20));
  band.query(slot(51));
  assert.throws(() => band.query(slot(51)), limited);
  assert.deepEqual(reads, [1, 2, 1, 2]);
});

test("a narrow late slot visits only the intersecting row, even in a tall source", () => {
  const reads: number[] = [];
  const pixels = {
    width: 7,
    height: 1000000,
    row(index: number) {
      reads.push(index);
      return null;
    },
  };
  const band = pngBand(pixels, box, "right", frame, 3, operation(3), path);
  assert.deepEqual(band.query(slot(49.999975)), { x: 0, width: 100 });
  assert.deepEqual(reads, [999999]);
});

test("one cumulative operation across floats fails closed before any partial scan", () => {
  const shared = operation(1 + 2 + 1 + 3 + 1);
  const reads: number[] = [];
  const make = () => pngBand(source(mask, reads), box, "right", frame, 100, shared, path);
  make().query(slot(15));
  const second = make();
  second.query(slot(40));
  assert.throws(() => second.query(slot(0, 50)), limited);
  assert.throws(make, limited);
  assert.deepEqual(reads, [1, 3, 4]);
});
