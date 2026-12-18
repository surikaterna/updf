import type { InlineLine } from "./inline.js";
import type { InlineLineHeights } from "./line-height.js";
import type { ParagraphDefinition } from "./types.js";

declare const cursorBrand: unique symbol;
export interface InlineCursor {
  readonly [cursorBrand]: true;
}
export interface InlineSelection {
  readonly width: number;
  readonly start: number;
  readonly end: number;
  readonly extent: number;
  readonly measured: InlineLine;
  readonly continuation: InlineCursor | undefined;
}
export interface InlineCursorOwner {
  prepare(input: ParagraphDefinition, width: number, heights: InlineLineHeights, path?: string): InlineCursor;
  select(cursor: InlineCursor, width: number): InlineSelection;
  close(): void;
}
