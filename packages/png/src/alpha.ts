import { DocumentError } from "@updf/core";
import type { OwnedResource } from "@updf/core/resources";
import { decode } from "./decode.js";
import { limit } from "./errors.js";
import { captureOptions, type PreparePngOptions } from "./options.js";
import { parse } from "./parser.js";
import { ownImage, type PngResource } from "./resource.js";
import { sourceBytes } from "./source.js";

export interface PrepareFlowPngOptions extends PreparePngOptions {
  readonly threshold?: number;
}

const silhouettes = new WeakMap<OwnedResource, Uint32Array>();

function extract(rows: Uint32Array, width: number, threshold: number, alpha?: Uint8Array): void {
  // Zero end marks an empty row; every occupied interval ends at column one or later.
  if (threshold === 1) return;
  for (let i = 0, offset = 0; i < rows.length; i += 2, offset += width) {
    let first = 0;
    let end = width;
    if (alpha) {
      while (first < width && alpha[offset + first]! / 255 <= threshold) first++;
      if (first === width) continue;
      while (alpha[offset + end - 1]! / 255 <= threshold) end--;
    }
    rows[i] = first;
    rows[i + 1] = end;
  }
}

/** Prepare ordinary PNG paint and an optional-layout row envelope from the same decoded samples. */
export async function prepareFlowPng(source: Uint8Array, options: PrepareFlowPngOptions = {}): Promise<PngResource> {
  const { signal, value } = captureOptions(options, "threshold");
  const threshold = value === undefined ? 0 : value;
  if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < 0 || threshold > 1)
    throw new DocumentError("TYPE", "/options/threshold", "Expected a finite threshold in [0, 1]");
  const bytes = sourceBytes(source);
  const info = parse(bytes);
  const entries = info.height * 2;
  if (entries * Uint32Array.BYTES_PER_ELEMENT > 8 * 1024 * 1024) limit("PNG row envelope exceeds 8 MiB");
  const rows = new Uint32Array(entries);
  const image = await decode(info, signal, (alpha) => extract(rows, info.width, threshold, alpha));
  const resource = ownImage(image, bytes.length, signal, rows.byteLength);
  silhouettes.set(resource, rows);
  return resource;
}

/** Half-open source-pixel bounds or null for a transparent row. */
export function flowPngRow(resource: OwnedResource, row: number): Readonly<{ first: number; end: number }> | null {
  const rows = silhouettes.get(resource);
  if (!rows) throw new DocumentError("RESOURCE", "/resource", "Expected a prepared flow PNG");
  if (!Number.isInteger(row) || row < 0 || row >= rows.length / 2)
    throw new DocumentError("TYPE", "/row", "Expected an in-range PNG row index");
  const end = rows[row * 2 + 1]!;
  return end === 0 ? null : Object.freeze({ first: rows[row * 2]!, end });
}
