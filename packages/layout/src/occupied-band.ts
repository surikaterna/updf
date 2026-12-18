import type { PathCommand } from "@updf/core";
import { checkLimit, fail, number } from "@updf/core/internal";
import type { DerivedAxis } from "./axis.js";
import { envelope, exact, type Frame, interval, max, min, rightOffset, type Side, type Slot } from "./band-geometry.js";

type Point = { x: bigint; y: bigint };
type Edge = readonly [Point, Point];

function vertex(axis: DerivedAxis, side: Side, offset: number, command: { x: number; y: number }) {
  const origin = axis.start + offset;
  const native = exact(origin + command.x);
  // Bound both origin associations and the rounded native vertex. Negate only
  // page coordinates on the right so both sides maximize toward text.
  const inward = side === "left" ? exact(origin) : min(exact(origin), exact(axis.start) + exact(offset));
  const translated = inward + exact(command.x);
  const x = side === "left" ? max(native, translated) : -min(native, translated);
  return { x, y: exact(command.y) };
}

const levels = 4;
const leaves = 2 ** levels;
// Three exact midpoint stages per level, even for half-subnormal inputs.
const shift = BigInt(3 * levels);
const lift = ({ x, y }: Point): Point => ({ x: x << shift, y: y << shift });
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) >> 1n, y: (a.y + b.y) >> 1n });
const roundUp = (n: bigint) => -(-n >> shift);

function cubic(edges: Edge[], a: Point, b: Point, c: Point, d: Point, depth: number) {
  if (!depth) {
    // The control hull encloses the curve. Only the text-facing vertical
    // edge matters to an inclusive band maximum, including for negative x.
    const x = roundUp(max(max(a.x, b.x), max(c.x, d.x)));
    const low = min(min(a.y, b.y), min(c.y, d.y)) >> shift;
    const high = roundUp(max(max(a.y, b.y), max(c.y, d.y)));
    edges.push([
      { x, y: low },
      { x, y: high },
    ]);
    return;
  }
  const ab = midpoint(a, b);
  const bc = midpoint(b, c);
  const cd = midpoint(c, d);
  const abc = midpoint(ab, bc);
  const bcd = midpoint(bc, cd);
  const center = midpoint(abc, bcd);
  cubic(edges, a, ab, abc, center, depth - 1);
  cubic(edges, center, bcd, cd, d, depth - 1);
}

function outline(
  input: readonly PathCommand[],
  project: (x: number, y: number) => Point,
  charge: (amount: number) => void,
  path: string,
) {
  const edges: Edge[] = [];
  let first: Point | undefined;
  let last: Point | undefined;
  let lines = 0;
  let curved = false;
  for (const command of input) {
    if (command.type === "close") {
      if (!first || !last || (!curved && lines < 2)) fail("GEOMETRY", path, "Incomplete closed contour");
      edges.push([last, first]);
      first = last = undefined;
      lines = 0;
      curved = false;
      continue;
    }
    if (command.type === "cubic") charge(leaves - 1 + leaves);
    const point = project(command.x, command.y);
    if (command.type === "move") {
      if (first) fail("GEOMETRY", path, "Open contour");
      first = point;
    } else {
      if (!last) fail("GEOMETRY", path, "Expected contour move");
      if (command.type === "cubic") {
        const b = project(command.x1, command.y1);
        const c = project(command.x2, command.y2);
        cubic(edges, lift(last), lift(b), lift(c), lift(point), levels);
        curved = true;
      } else if (command.type === "line") {
        edges.push([last, point]);
        lines++;
      } else fail("GEOMETRY", path, "Unknown contour command");
    }
    last = point;
  }
  if (first || !edges.length) fail("GEOMETRY", path, "Expected nonempty closed contours");
  return edges;
}

function extreme([p, q]: Edge, low: bigint, high: bigint): bigint | undefined {
  const [a, b] = p.y <= q.y ? [p, q] : [q, p];
  if (a.y > high || b.y < low) return undefined;
  if (a.y === b.y) return max(a.x, b.x);
  // Start at the lesser x so integer division always rounds a nonnegative rise up.
  const [from, to] = a.x <= b.x ? [a, b] : [b, a];
  const distance = from === a ? min(high, b.y) - a.y : b.y - max(low, a.y);
  const span = b.y - a.y;
  return from.x + ((to.x - from.x) * distance + span - 1n) / span;
}

/**
 * Input is core.commands' immutable capture in authored local coordinates.
 * Paint returned commands, fill only, at (horizontal.start + visualX, origin).
 * Paint the line at (horizontal.start + x, origin + offset), without regrouping.
 * An initial point query is only speculative: recheck the complete selected slot.
 */
export function occupiedBand(
  input: readonly PathCommand[],
  box: { width: number; height: number },
  side: Side,
  { horizontal, vertical }: Frame,
  maxWork: number,
  path: string,
) {
  checkLimit(maxWork, Number.MAX_SAFE_INTEGER, path, "Contour work");
  let used = 0;
  function charge(amount: number) {
    used = checkLimit(used + amount, maxWork, path, "Contour work");
  }
  charge(1 + 2 * input.length);
  const width = number(box.width, path, true);
  const height = number(box.height, path, true);
  if ((side !== "left" && side !== "right") || width > horizontal.capacity || height > vertical.capacity)
    fail("GEOMETRY", path, "Invalid side box");
  const visualX = side === "left" ? 0 : rightOffset(horizontal, width, path);
  function project(x: number, y: number) {
    if (number(x, path) > width || number(y, path) > height) fail("GEOMETRY", path, "Contour exceeds side box");
    return vertex(horizontal, side, visualX, { x, y });
  }
  const edges = outline(input, project, charge, path);
  return Object.freeze({
    commands: input,
    visualX,
    query(slot: Slot) {
      charge(1 + edges.length);
      const { low, high } = envelope(slot, vertical, path);
      let limit = side === "left" ? exact(horizontal.start) : -exact(horizontal.end);
      for (const edge of edges) limit = max(limit, extreme(edge, low, high) ?? limit);
      return interval(horizontal, side, limit);
    },
  });
}
