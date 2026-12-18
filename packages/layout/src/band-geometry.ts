import { fail, finite, number } from "@updf/core/internal";
import type { DerivedAxis } from "./axis.js";
import { bits, dyadic, floorDyadic, spacing, successor, value } from "./binary64.js";

export type Frame = { horizontal: DerivedAxis; vertical: DerivedAxis };
export type Side = "left" | "right";
export type Slot = {
  /** Compensated source endpoints, relative to the common admitted origin. */
  offset: number;
  end: number;
  height: number;
  /** Actual lineClip, relative to the rounded slot start. */
  clip: { y: number; height: number };
};
export const exact = (n: number) => dyadic(bits(n));
export const max = (a: bigint, b: bigint) => (a > b ? a : b);
export const min = (a: bigint, b: bigint) => (a < b ? a : b);

function floor(n: bigint): number {
  const encoded = floorDyadic(n);
  return encoded === undefined ? 0 : value(encoded);
}

function ceiling(n: bigint): number {
  if (n <= 0n) return 0;
  const lower = floorDyadic(n);
  if (lower === undefined) return Infinity;
  const upper = dyadic(lower) === n ? lower : successor(lower);
  return upper === undefined ? Infinity : value(upper);
}

// Invert both native additions inward, including when nominal capacity rounds up.
export function rightOffset(axis: DerivedAxis, width: number, path: string): number {
  if (axis.start + width > axis.end) fail("GEOMETRY", path, "Side box exceeds body");
  const start = floor(exact(axis.end) - exact(width));
  return floor(min(exact(start) - exact(axis.start), exact(axis.capacity) - exact(width)));
}

export function envelope(slot: Slot, axis: DerivedAxis, path: string) {
  const offset = exact(number(slot.offset, path));
  const end = exact(number(slot.end, path));
  const height = exact(number(slot.height, path));
  const top = finite(slot.clip.y, path);
  const clip = number(slot.clip.height, path);
  if (end < offset || top > 0) fail("GEOMETRY", path, "Invalid contour slot");
  const bottom = finite(top + clip, path);
  // In half-subnormal units, one half-step each for admitted vertex and row
  // translations. Clip additions can double operand magnitude at each step;
  // cover (start + y) + height as well as start + (y + height). The same
  // bound holds between vertices by convexity, even when native y collapses.
  const step = spacing(bits(Math.max(axis.end, -top, clip, slot.height)));
  const loss = (1n + 1n + 2n + 4n) * (step / 2n);
  const clipEnd = max(exact(clip) - exact(-top), exact(Math.max(0, bottom)));
  return {
    low: offset - exact(-top) - loss,
    high: max(end, offset + max(height, clipEnd)) + loss,
  };
}

export function interval(axis: DerivedAxis, side: Side, limit: bigint) {
  if (side === "left" && limit >= exact(axis.end)) return undefined;
  const start = exact(axis.start);
  const x = side === "left" ? ceiling(exact(ceiling(limit)) - start) : 0;
  const native = axis.start + x;
  if (native >= axis.end) return undefined;
  const stop = side === "left" ? axis.end : floor(-limit);
  const width = floor(min(exact(stop) - max(exact(native), start + exact(x)), exact(axis.capacity) - exact(x)));
  return width > 0 ? { x, width } : undefined;
}
