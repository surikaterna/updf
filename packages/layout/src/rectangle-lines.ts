import {
  DocumentError,
  fail,
  finite,
  type InlineCursor,
  type InlineCursorOwner,
  type InlineLine,
  type LayoutOperation,
  MetricSum,
  type NormalizedContent,
} from "@updf/core/internal";
import type { AuthorParagraph } from "./content-normalize.js";
import { lineClip, rethrowSource } from "./content-paragraph.js";
import {
  protectedBottom,
  type RectangleClearance,
  rectangleClearance,
  type SideClip,
  sideClipFits,
  suffixReach,
} from "./rectangle-clearance.js";
import type { TemplateGeometry } from "./template.js";

export interface RectangleSource {
  readonly author: AuthorParagraph;
  readonly node: NormalizedContent;
  cursor: InlineCursor | undefined;
  readonly narrow: InlineLine[];
  readonly full: InlineLine[];
}
export function rectangleSource(
  owner: InlineCursorOwner,
  node: NormalizedContent,
  author: AuthorParagraph,
  width: number,
  operation: LayoutOperation,
): RectangleSource {
  const cursor = inSource(node, author, operation, () =>
    owner.prepare(author.definition, width, author.lineHeights, author.path),
  );
  return { author, node, cursor, narrow: [], full: [] };
}
function inSource<T>(node: NormalizedContent, author: AuthorParagraph, operation: LayoutOperation, invoke: () => T): T {
  if (!node.scope) fail("MEASUREMENT_CONTEXT", node.path, "Expected normalized paragraph scope");
  try {
    return operation.scoped(node.scope, invoke);
  } catch (error) {
    rethrowSource(error, author, author.path);
  }
}
export function sideLine(owner: InlineCursorOwner, source: RectangleSource, width: number, operation: LayoutOperation) {
  try {
    return inSource(source.node, source.author, operation, () => owner.select(source.cursor!, width));
  } catch (error) {
    if (error instanceof DocumentError && error.diagnostics[0]?.code === "TOKEN_OVERFLOW") return undefined;
    throw error;
  }
}
export type SideSelection = (
  ...args: [...Parameters<typeof sideLine>, top: number, position: Pick<MetricSum, "fork" | "value">]
) => ReturnType<typeof sideLine>;

/** Speculation must not advance the compensated sequence used by the accepted prefix. */
export function candidateSlot(
  position: Pick<MetricSum, "fork" | "value">,
  row: NonNullable<ReturnType<typeof sideLine>>,
) {
  const { line } = row.measured;
  const { height } = line;
  return { offset: position.value, end: position.fork().add(height), height, clip: lineClip(line, row.width) };
}
export function planRectangleLines(
  sources: readonly RectangleSource[],
  owner: InlineCursorOwner,
  geometry: TemplateGeometry,
  rectangle: { readonly width: number; readonly height: number },
  operation: LayoutOperation,
  select: SideSelection = sideLine,
  translatedHeight = false,
): RectangleClearance {
  const {
    body: { width: fullWidth },
    vertical,
  } = geometry;
  const side = { position: new MetricSum(), clips: [] as SideClip[], vertical };
  const width = fullWidth - rectangle.width;
  let suffix: ReturnType<typeof suffixReach> | undefined;
  let protectedFresh: bigint | undefined;
  // Ordinary blocks also need the exact translated bottom when every line fits beside the visual.
  if (translatedHeight) side.clips.push({ offset: 0, top: 0, height: rectangle.height, containedInkBottom: undefined });
  for (const source of sources) {
    if (!suffix) takeSide(source, owner, width, rectangle.height, side, operation, select);
    if (!source.cursor) continue;
    protectedFresh ??= protectedBottom(vertical.start, rectangle.height, side.clips);
    suffix ??= suffixReach(vertical, Math.max(rectangle.height, side.position.value), protectedFresh);
    takeTail(source, owner, geometry, operation, suffix);
  }
  protectedFresh ??= protectedBottom(vertical.start, rectangle.height, side.clips, true);
  return rectangleClearance(vertical, rectangle.height, side.position.value, side.clips, protectedFresh, suffix?.reach);
}
function takeTail(
  source: RectangleSource,
  owner: InlineCursorOwner,
  geometry: TemplateGeometry,
  operation: LayoutOperation,
  suffix: ReturnType<typeof suffixReach>,
): void {
  const { width } = geometry.body;
  const { path } = source.node;
  while (source.cursor) {
    const row = inSource(source.node, source.author, operation, () => owner.select(source.cursor!, width));
    const { line } = row.measured;
    // Reselection can change the ink envelope, even when no side slot was available.
    const clip = rowClip(line, width, 0, path);
    if (clip && !sideClipFits(geometry.vertical, clip))
      fail("LAYOUT_OVERSIZED", path, "Line ink cannot fit a fresh body");
    suffix.include(line.height, clip?.top ?? 0);
    source.full.push(row.measured);
    source.cursor = row.continuation;
  }
}
function rowClip(line: InlineLine["line"], width: number, offset: number, path: string): SideClip | undefined {
  if (line.inkBounds.empty) return undefined;
  const clip = lineClip(line, width);
  const bottom = finite(line.inkBounds.bottom - line.top, path);
  return {
    offset,
    top: finite(clip.y, path),
    height: finite(clip.height, path),
    containedInkBottom: bottom <= line.height ? Math.max(0, bottom) : undefined,
  };
}
function takeSide(
  source: RectangleSource,
  owner: InlineCursorOwner,
  available: number,
  clear: number,
  state: { readonly position: MetricSum; readonly clips: SideClip[]; readonly vertical: TemplateGeometry["vertical"] },
  operation: LayoutOperation,
  select: SideSelection,
): void {
  const { position } = state;
  if (select === sideLine && available <= 0) return;
  while (source.cursor && position.value < clear) {
    const row = select(owner, source, available, operation, position.value, position);
    if (!row) return;
    const { width } = row;
    const { line } = row.measured;
    const { inkBounds, height } = line;
    // A speculative row must certify both its exact interval and a fresh prefix.
    // An occupied page can still defer that entire prefix to the next page.
    if (!inkBounds.empty && (inkBounds.left < 0 || inkBounds.right > width)) return;
    const top = position.value;
    const end = finite(position.fork().add(height), source.node.path);
    if (end <= top || end > state.vertical.capacity) return;
    const candidate = rowClip(line, width, top, source.node.path);
    if (candidate) {
      if (!sideClipFits(state.vertical, candidate)) return;
      state.clips.push(candidate);
    }
    position.add(height);
    source.narrow.push(row.measured);
    source.cursor = row.continuation;
  }
}
