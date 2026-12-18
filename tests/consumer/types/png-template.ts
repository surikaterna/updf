import { preparePng, type PngResource, type PngSignal } from "@updf/png";
import { prepareFlowPng, flowPngRow } from "@updf/png/alpha";

export async function first(bytes: Uint8Array, signal: PngSignal): Promise<number | undefined> {
  const image: PngResource = await prepareFlowPng(bytes, { threshold: 0.5, signal });
  return flowPngRow(image, 0)?.first;
}

export function prepare(bytes: Uint8Array, signal?: PngSignal): Promise<PngResource> {
  return preparePng(bytes, signal ? { signal } : {});
}
