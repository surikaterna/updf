import { checkLimit, fail, number, validateDataObject } from "@updf/core/internal";
import { inlineResource } from "@updf/core/internal-drawing";
import { flowPngRow, type prepareFlowPng } from "@updf/png/alpha";
import { legacyIdentity } from "./content-data.js";
import { visual } from "./flow-visual.js";
import { pathPlacement } from "./path-placement.js";
import { pngBand } from "./png-band.js";
import type { FixedBlock } from "./types.js";

interface ImageProps {
  readonly resource: string;
  readonly width: number;
  readonly height: number;
  readonly side?: "left" | "right";
  readonly children?: never;
  readonly style?: never;
  readonly transform?: never;
}
function capture(props: Record<string, unknown>, path: string) {
  validateDataObject(props, ["resource", "width", "height", "side"], path);
  if (!Object.hasOwn(props, "resource") || typeof props.resource !== "string")
    fail("TYPE", path, "Expected a named resource");
  if (!Object.hasOwn(props, "width") || !Object.hasOwn(props, "height"))
    fail("TYPE", path, "Expected explicit image dimensions");
  const width = number(props.width, `${path}/width`, true);
  const height = number(props.height, `${path}/height`, true);
  const side = Object.hasOwn(props, "side") ? props.side : "left";
  if (side !== "left" && side !== "right") fail("TYPE", path, "Expected left or right");
  return { resource: props.resource, box: { width, height }, side } as const;
}

/** Visual identity, not a standalone JSX component. */
export const Image = visual<ImageProps>((marker, geometry, maxWork, _limit, grant, lifetime) => {
  const { value, path } = marker;
  const { resource, side, box } = capture(value.props, path);
  const handle = inlineResource(grant, resource, `${path}/resource`);
  const row = (index: number) => flowPngRow(handle, index);
  // Authenticate before trusting immutable dimensions, even without any candidate lines.
  row(0);
  const { width, height } = (handle as Awaited<ReturnType<typeof prepareFlowPng>>).metadata;
  const projection = Math.floor(maxWork / 2);
  function charge(amount: number) {
    if (!Object.hasOwn(lifetime, "pngProjectionWork"))
      Object.defineProperty(lifetime, "pngProjectionWork", { value: 0, writable: true });
    const total = lifetime.pngProjectionWork! + amount;
    lifetime.pngProjectionWork = checkLimit(total, projection, path, "PNG operation projection work");
  }
  const band = pngBand({ width, height, row }, box, side, geometry, projection, charge, path);
  const descriptor: FixedBlock = {
    type: "fixed",
    ...box,
    children: [{ type: "xObject", resource, x: 0, y: 0, ...box }],
  };
  return {
    node: { ...marker, value: { identity: legacyIdentity, props: { descriptor } } },
    prepare: (block) => block,
    placement: { ...pathPlacement(band, geometry.horizontal, maxWork - projection), translatedHeight: true },
  };
});
