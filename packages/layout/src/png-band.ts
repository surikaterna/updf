import { checkLimit, fail, number } from "@updf/core/internal";
import { envelope, exact, type Frame, interval, rightOffset, type Side, type Slot } from "./band-geometry.js";

interface Pixels {
  readonly width: number;
  readonly height: number;
  row(index: number): Readonly<{ first: number; end: number }> | null;
}

// Closed cells: (j+1)h >= low*H and jh <= high*H. Subtract one integer
// numerator unit before division to retain the row ending exactly at low.
function rows(low: bigint, high: bigint, h: bigint, count: number) {
  if (low > h) return { first: 0, end: 0 };
  const scale = BigInt(count);
  const first = low <= 0n ? 0 : Number((low * scale - 1n) / h);
  const end = high >= h ? count : Number((high * scale) / h) + 1;
  return { first, end };
}

/**
 * Trusted captured pixels only. Place the zero-origin XObject in a translated
 * paint group at (horizontal.start + visualX, admitted origin). Its local
 * [w 0 0 -h 0 h] maps PDF image row zero to the top; no page-y subtraction.
 * The line shares that origin and must recheck its complete slot on every retry.
 */
export function pngBand(
  pixels: Pixels,
  box: { width: number; height: number },
  side: Side,
  { horizontal, vertical }: Frame,
  maxWork: number,
  chargeOperation: (amount: number) => void,
  path: string,
) {
  checkLimit(maxWork, Number.MAX_SAFE_INTEGER, path, "PNG band work");
  let used = 0;
  function charge(amount: number) {
    used = checkLimit(used + amount, maxWork, path, "PNG band work");
    chargeOperation(amount);
  }
  charge(1);
  const width = number(box.width, path, true);
  const height = number(box.height, path, true);
  if ((side !== "left" && side !== "right") || width > horizontal.capacity || height > vertical.capacity)
    fail("GEOMETRY", path, "Invalid side box");
  const visualX = side === "left" ? 0 : rightOffset(horizontal, width, path);
  const origin = exact(horizontal.start + visualX);
  const columns = BigInt(pixels.width);
  const w = exact(width);
  const h = exact(height);
  return Object.freeze({
    visualX,
    query(slot: Slot) {
      charge(1);
      const { low, high } = envelope(slot, vertical, path);
      const { first, end } = rows(low, high, h, pixels.height);
      if (end > first) charge(end - first);
      let edge: number | undefined;
      for (let j = first; j < end; j++) {
        const row = pixels.row(j);
        if (!row) continue;
        edge = side === "left" ? Math.max(edge ?? 0, row.end) : Math.min(edge ?? pixels.width, row.first);
      }
      if (edge === undefined)
        return interval(horizontal, side, side === "left" ? exact(horizontal.start) : -exact(horizontal.end));
      // Round the rational cell edge toward text before native interval certification.
      const delta = BigInt(edge) * w;
      const limit = side === "left" ? origin + (delta + columns - 1n) / columns : -origin - delta / columns;
      return interval(horizontal, side, limit);
    },
  });
}
