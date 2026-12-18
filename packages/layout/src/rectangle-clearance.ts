import { bits, dyadic, floorDyadic, spacing, successor, value } from "@updf/layout-boxes/numeric";
import type { DerivedAxis } from "./axis.js";

export type SideClip = {
  readonly offset: number;
  readonly top: number;
  readonly height: number;
  readonly containedInkBottom: number | undefined;
};
export interface RectangleClearance {
  readonly fresh: number | undefined;
  readonly advance: boolean;
  readonly at: (origin: number) => number | undefined;
}

const exact = (n: number) => dyadic(bits(n));
const max = (a: bigint, b: bigint) => (a > b ? a : b);
function ceiling(n: bigint): number | undefined {
  if (n <= 0n) return 0;
  const floor = floorDyadic(n);
  if (floor === undefined) return undefined;
  const upper = dyadic(floor) === n ? floor : successor(floor);
  return upper === undefined ? undefined : value(upper);
}

/** Lower bound on admitted suffix origins relative to the accepted prefix end. */
export function suffixReach(axis: DerivedAxis, base: number, protectedEnd: bigint) {
  const end = exact(axis.end);
  const first = base > axis.capacity ? end + 1n : exact(axis.start + base);
  const round = spacing(bits(axis.end)) / 2n;
  let distance = 0n;
  let reach = 0n;
  return {
    get reach() {
      return reach;
    },
    include(height: number, clipTop: number) {
      const earliest = max(first, protectedEnd + reach);
      if (earliest + distance > end) return;
      // Each accepted part starts at or after the preceding native slot end,
      // including across paragraph fragments. A rounded slot end on this page
      // can lose at most half the upward step at its body end.
      const increment = exact(height) - round;
      const next = distance + (increment > 0n ? increment : 0n);
      if (earliest + next <= end) reach = max(reach, exact(-clipTop) - distance);
      distance = next;
    },
  };
}

export function protectedBottom(
  origin: number,
  rectangle: number,
  clips: readonly SideClip[],
  terminal = false,
): bigint {
  const rectangleEnd = origin + rectangle;
  if (!Number.isFinite(rectangleEnd)) return exact(Number.MAX_VALUE) + 1n;
  let end = exact(rectangleEnd);
  for (const clip of clips) {
    const { offset, top, height } = clip;
    // The slot uses the generated allocation's rounded start.
    const start = origin + offset;
    const projected = start + (top + height);
    // An overflowing projection cannot fit any finite fresh body.
    if (!Number.isFinite(projected)) return exact(Number.MAX_VALUE) + 1n;
    // With no participating suffix, padded clip space inside the line slot
    // need only fit natively. Still reserve actual ink for later ordinary blocks.
    const ink = terminal ? clip.containedInkBottom : undefined;
    const bottom = ink === undefined ? exact(height) - exact(-top) : exact(ink);
    end = max(end, exact(start) + bottom);
    end = max(end, exact(projected));
  }
  return end;
}

/** Only the new clip can extend the accepted prefix beyond the fresh body. */
export function sideClipFits(axis: DerivedAxis, clip: SideClip): boolean {
  return protectedBottom(axis.start, 0, [clip], true) <= exact(axis.end);
}

function release(axis: DerivedAxis, origin: number, base: number, target: bigint): number | undefined {
  if (target > exact(axis.end) || origin + base > axis.end) return undefined;
  const reserved = origin + base;
  if (exact(reserved) >= target) return base;
  // Round the absolute endpoint out first, then its inverse translation.
  const edge = ceiling(target)!;
  const height = ceiling(exact(edge) - exact(origin));
  return height !== undefined && origin + height <= axis.end ? height : undefined;
}

export function rectangleClearance(
  axis: DerivedAxis,
  rectangle: number,
  sideHeight: number,
  clips: readonly SideClip[],
  protectedFresh: bigint,
  reach: bigint | undefined,
): RectangleClearance {
  const base = Math.max(rectangle, sideHeight);
  const terminal = reach === undefined;
  const overhang = reach ?? 0n;
  const at = (origin: number) =>
    origin + base <= axis.end
      ? release(axis, origin, base, protectedBottom(origin, rectangle, clips, terminal) + overhang)
      : undefined;
  const fresh = release(axis, axis.start, base, protectedFresh + overhang);
  if (fresh === undefined && !terminal && axis.start + base <= axis.end) {
    // Leave the complete prefix on its page; do not cut any suffix producer.
    return { fresh: base, advance: true, at: () => base };
  }
  return { fresh, advance: false, at };
}
