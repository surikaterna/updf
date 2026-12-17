import { createOwnedResource, type OwnedResource } from "@updf/core/resources";
import type { Image, PngMetadata } from "./decode.js";
import { checkAbort, type PngSignal } from "./options.js";

export type PngResource = OwnedResource & { readonly metadata: PngMetadata };
export const images = new WeakMap<OwnedResource, Image>();

export function ownImage(image: Image, sourceSize: number, signal?: PngSignal, extraBytes = 0): PngResource {
  checkAbort(signal);
  const resource = createOwnedResource(image.metadata, {
    byteLength: sourceSize + image.pixels.length + (image.alpha?.length ?? 0) + extraBytes,
  });
  images.set(resource, image);
  return resource;
}
