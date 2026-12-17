import type { PathCommand, RGB } from "@updf/core";
import { array, commands, dataRecord, fail, validateDataObject } from "@updf/core/internal";
import { legacyIdentity } from "./content-data.js";
import { visual } from "./flow-visual.js";
import { backgroundColor } from "./inline-background.js";
import { occupiedBand } from "./occupied-band.js";
import { pathPlacement } from "./path-placement.js";
import type { FixedBlock } from "./types.js";

interface PathProps {
  readonly commands: readonly PathCommand[];
  readonly side?: "left" | "right";
  readonly paint?: { readonly fill: RGB; readonly stroke?: null };
  readonly children?: never;
  readonly style?: never;
  readonly transform?: never;
}
function fill(props: Record<string, unknown>, path: string): RGB {
  if (!Object.hasOwn(props, "paint")) return [0, 0, 0];
  const paint = props.paint;
  validateDataObject(paint, ["fill", "stroke"], path);
  if (!Object.hasOwn(paint, "fill") || (Object.hasOwn(paint, "stroke") && paint.stroke !== null))
    fail("TYPE", path, "Expected RGB fill without stroke");
  return backgroundColor(paint.fill, `${path}/fill`);
}
function capture(value: unknown, limit: number, path: string) {
  array(value, limit, path);
  // Core accepts general paths. Require own operands before its property reads.
  for (const item of value) {
    dataRecord(item, path);
    if (
      !Object.hasOwn(item, "type") ||
      (item.type !== "close" && (!Object.hasOwn(item, "x") || !Object.hasOwn(item, "y"))) ||
      (item.type === "cubic" && !["x1", "y1", "x2", "y2"].every((key) => Object.hasOwn(item, key)))
    )
      fail("TYPE", path, "Expected own path operands");
  }
  const input = commands(value, path);
  let width = 0,
    height = 0,
    left = Infinity,
    top = Infinity;
  // Allocate the authored control hull, not the tighter painted extrema.
  function include(x: number, y: number) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    width = Math.max(width, x);
    height = Math.max(height, y);
  }
  for (const item of input) {
    if (item.type === "close") continue;
    include(item.x, item.y);
    if (item.type === "cubic") {
      include(item.x1, item.y1);
      include(item.x2, item.y2);
    }
  }
  if (left !== 0 || top !== 0) fail("GEOMETRY", path, "Bounds must start at (0,0)");
  return { input, box: { width, height } };
}
/** Visual identity, not a standalone JSX component. */
export const Path = visual<PathProps>((marker, geometry, maxWork, limit) => {
  const { value, path } = marker;
  const { props } = value;
  validateDataObject(props, ["commands", "paint", "side"], path);
  const side = Object.hasOwn(props, "side") ? props.side : "left";
  if (side !== "left" && side !== "right") fail("TYPE", path, "Expected left or right");
  if (!Object.hasOwn(props, "commands")) fail("TYPE", path, "Expected commands");
  const { input, box } = capture(props.commands, limit, `${path}/commands`);
  const projection = Math.floor(maxWork / 2);
  const band = occupiedBand(input, box, side, geometry, projection, path);
  const paint = { fill: fill(props, `${path}/paint`), stroke: null };
  const descriptor: FixedBlock = {
    type: "fixed",
    ...box,
    children: [{ type: "path", commands: band.commands, paint }],
  };
  return {
    node: { ...marker, value: { identity: legacyIdentity, props: { descriptor } } },
    prepare: (block) => block,
    placement: pathPlacement(band, geometry.horizontal, maxWork - projection),
  };
});
