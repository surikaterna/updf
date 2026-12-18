import type { NodeDefinition } from "@updf/core";
import { fail } from "@updf/core/internal";
import { paragraphOutput, type PreparedRichLine } from "./content-paragraph.js";
import { contentProducer } from "./content-producer.js";
import { fragmentGeometry } from "./fragment-paint-preparation.js";
import type { ParagraphFragments } from "./paragraph-fragments.js";
import type { FragmentPaintContext, PaintCall, PreparedBlock } from "./protocol.js";
import { resolveFragment } from "./protocol-runtime.js";
import type { RectangleClearance } from "./rectangle-clearance.js";
import { frameFits, selectionContext } from "./selection-request.js";
import type { TemplateGeometry } from "./template.js";

export function rectangleFragment(
  visual: PreparedBlock,
  lines: readonly PreparedRichLine[],
  { body: { width }, vertical }: TemplateGeometry,
  clearance: RectangleClearance,
  path: string,
  fragments: ParagraphFragments,
  textX = visual.naturalSize.width,
  visualX = 0,
  textWidth = width - textX,
): PreparedBlock {
  const side = visual.naturalSize.width;
  const text = lines.length ? contentProducer(paragraphOutput(lines), textWidth, true, path, fragments) : undefined;
  return {
    naturalSize: { width, height: clearance.fresh ?? visual.naturalSize.height },
    fragmentation: "atomic",
    extent: 1,
    *fragmentSteps(request) {
      const height =
        request.mode === "complete" || request.atFreshRegion
          ? clearance.fresh
          : clearance.at(vertical.start + request.usedHeight);
      if (height === undefined || !frameFits(request, height)) return undefined;
      const drawing = yield { block: visual, request: { ...selectionContext(request, 0, side), mode: "complete" } };
      if (
        !drawing ||
        drawing.nextOffset !== visual.extent ||
        drawing.advance ||
        drawing.height !== visual.naturalSize.height
      )
        fail("GEOMETRY", path, "Float did not select its complete authored box");
      const children = [{ fragment: drawing, x: visualX, y: 0, frame: "relative" as const }];
      if (text) {
        const selected = yield {
          block: text,
          request: { ...selectionContext(request, 0, textWidth), mode: "complete" },
        };
        if (!selected) fail("MEASUREMENT_CONTEXT", path, "Expected the selected narrow text");
        children.push({ fragment: selected, x: textX, y: 0, frame: "relative" });
      }
      return prefixFragment(children, height, clearance.advance);
    },
    fragment(request) {
      return resolveFragment(this, request);
    },
  };
}
function prefixFragment(children: Parameters<typeof fragmentGeometry>[1], height: number, advance: boolean) {
  return { geometry: fragmentGeometry([], children), nextOffset: 1, height, advance, paint: () => [], paintSteps };
}
function* paintSteps(
  context: FragmentPaintContext,
): Generator<PaintCall, readonly NodeDefinition[], readonly NodeDefinition[]> {
  const output: NodeDefinition[] = [];
  for (const child of context.children) for (const node of yield child) output.push(node);
  return output;
}
