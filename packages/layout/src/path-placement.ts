import { fail, type InlineLine } from "@updf/core/internal";
import { type DerivedAxis, materializedStart } from "./axis.js";
import type { Slot } from "./band-geometry.js";
import type { VariablePlacement } from "./flow-compiler.js";
import { candidateSlot, sideLine } from "./rectangle-lines.js";

export function pathPlacement(
  band: { readonly visualX: number; query(slot: Slot): { x: number; width: number } | undefined },
  axis: DerivedAxis,
  cursorWork: number,
): VariablePlacement {
  const slots = new Map<InlineLine, { x: number; width: number }>();
  return {
    cursorWork,
    visualX: band.visualX,
    select(owner, source, _available, operation, top, position) {
      const { path } = source.node;
      let slot = band.query({ offset: top, end: top, height: 0, clip: { y: 0, height: 0 } });
      // A narrower wrap can change the ink envelope. Never widen or consume a rejected row.
      for (let attempt = 0; slot && attempt < 4; attempt++) {
        const row = sideLine(owner, source, slot.width, operation);
        if (!row) return undefined;
        if (row.end <= row.start) fail("GEOMETRY", path, "Expected cursor progress");
        const candidate = candidateSlot(position, row);
        const needed = band.query(candidate);
        if (!needed || candidate.end <= top) return undefined;
        if (needed.width < slot.width) {
          slot = needed;
          continue;
        }
        // Both intervals share the same exterior edge. A narrower accepted width
        // stays safe at the rechecked inner edge, including equal-width ties.
        const x = materializedStart(axis, needed.x, row.width, path);
        slots.set(row.measured, { x, width: row.width });
        return row;
      }
      return undefined;
    },
    slots,
  };
}
