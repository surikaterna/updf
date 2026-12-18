import { array, checkLimit, fail, finite, number, snapshotData, validateDataObject } from "@updf/core/internal";
import type { InlineCursor, InlineCursorOwner, InlineSelection } from "@updf/core/internal";
import { horizontal, type HorizontalExtent } from "./horizontal.js";
import { captureInlineData } from "./inline-capture.js";
import { measureInlineLine, prepareInlineAtoms } from "./inline.js";
import { type WorkLedger, work } from "./ledger.js";
import type { InlineLineHeights } from "./line-height.js";
import type { ResolvedTextResources } from "./text-resources.js";
import type { ParagraphDefinition } from "./types.js";
import type { Atom } from "./wrap.js";
import { beginWrap, selectLine, type WrapCursor } from "./wrap-selector.js";

interface Source {
  readonly paragraph: ParagraphDefinition;
  readonly path: string;
  readonly height: InlineLineHeights;
  readonly wrap: ReturnType<typeof beginWrap>;
  readonly extents: readonly HorizontalExtent[];
  readonly index: ReadonlyMap<Atom, number>;
  readonly length: number;
}
interface Position {
  readonly source: Source;
  readonly offset: number;
  readonly cursor: WrapCursor | undefined;
}
function captureSource(
  request: { paragraph: ParagraphDefinition; height: InlineLineHeights },
  width: number,
  fonts: ResolvedTextResources,
  budget: WorkLedger,
  path: string,
  charge: (amount: number) => void,
): Source {
  const { paragraph, height } = captureInlineData(request, budget, path, charge);
  validateDataObject(height, ["strut", "runs"], `${path}/height`);
  if ("runs" in height) array(height.runs, budget.policy.nodes, `${path}/height/runs`);
  checkSizingInput(paragraph, `${path}/paragraphs/0`);
  const atoms = prepareInlineAtoms(paragraph, () => [], width, height, fonts, budget, path);
  // Pay for grouping/indexing and width-independent extents once, before either pass.
  charge(2 * (atoms.length + 1));
  const index = new Map<Atom, number>();
  const wrap = beginWrap(atoms, paragraph, budget, path, index);
  return {
    paragraph,
    path,
    height,
    wrap,
    extents: wrap.units.map(horizontal),
    index,
    length: atoms.length,
  };
}

function finiteData(value: unknown, at: string): false {
  if (typeof value === "number") finite(value, at);
  return false;
}

function sizingRecord(value: unknown, path: string): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("TYPE", path, "Expected a plain data object");
}

function checkSizingInput(paragraph: ParagraphDefinition, path: string): void {
  // Auto-height sizing reads these fields before the ordinary schema validator runs.
  sizingRecord(paragraph, path);
  if (!Array.isArray(paragraph.runs)) fail("TYPE", `${path}/runs`, "Expected an ordinary array");
  finite(paragraph.lineHeight, `${path}/lineHeight`);
  sizingRecord(paragraph.defaultStyle, `${path}/defaultStyle`);
  finite(paragraph.defaultStyle.fontSize, `${path}/defaultStyle/fontSize`);
  for (const [index, run] of paragraph.runs.entries()) {
    sizingRecord(run, `${path}/runs/${index}`);
    if (run.style === undefined) continue;
    sizingRecord(run.style, `${path}/runs/${index}/style`);
    if (run.style.fontSize != null) finite(run.style.fontSize, `${path}/runs/${index}/style/fontSize`);
  }
}
function selectPosition(
  { source, cursor, offset }: Position,
  width: number,
  budget: WorkLedger,
  fonts: ResolvedTextResources,
  charge: (amount: number) => void,
  own: (position: Position) => InlineCursor,
): InlineSelection {
  // Pay for line-local planning and the prefix projections (fresh and at most one occupied origin).
  charge(3);
  const selected = selectLine(source.wrap, width, cursor, { charge, extents: source.extents })!;
  const measured = measureInlineLine(
    selected.line,
    source.paragraph,
    width,
    source.height,
    fonts,
    budget,
    source.path,
    0,
  );
  const owned = snapshotData(measured, source.path, (value, at) => {
    charge(1);
    if (typeof value === "string") charge(value.length);
    return finiteData(value, at);
  });
  const last = selected.line.breakReason === "paragraphEnd";
  const end = sourceEnd(source, selected);
  return Object.freeze({
    width,
    start: offset,
    end,
    extent: source.length + 1,
    measured: owned,
    continuation: last ? undefined : own({ source, offset: end, cursor: selected.cursor }),
  });
}

/** Text flow continuation counts raw scalars, hard breaks and one terminal unit. */
export function inlineContinuation(
  fonts: ResolvedTextResources,
  budget: WorkLedger,
  maxWork: number,
  path: string,
  check?: () => void,
): InlineCursorOwner {
  const charge = chargeWork(budget, maxWork, path);
  let handles: WeakMap<InlineCursor, Position> | undefined = new WeakMap();
  const active = () => {
    check?.();
    return handles ?? fail("MEASUREMENT_CONTEXT", path, "Inline continuation owner has closed");
  };
  const positionOf = (handle: InlineCursor) =>
    active().get(handle) ?? fail("MEASUREMENT_CONTEXT", path, "Expected an owned inline continuation");
  const own = (value: Position): InlineCursor => {
    const handle = Object.freeze({}) as InlineCursor;
    active().set(handle, value);
    return handle;
  };
  return Object.freeze({
    prepare(input: ParagraphDefinition, width: number, heights: InlineLineHeights, at = path) {
      active();
      number(width, `${at}/width`, true);
      return own({
        source: captureSource({ paragraph: input, height: heights }, width, fonts, budget, at, charge),
        offset: 0,
        cursor: undefined,
      });
    },
    select(handle: InlineCursor, width: number) {
      const position = positionOf(handle);
      number(width, `${path}/width`, true);
      const selected = selectPosition(position, width, budget, fonts, charge, own);
      active();
      return selected;
    },
    close() {
      handles = undefined;
    },
  });
}

function chargeWork(budget: WorkLedger, maxWork: number, path: string) {
  const unit = "Inline continuation work";
  checkLimit(maxWork, Number.MAX_SAFE_INTEGER, path, unit);
  let spent = 0;
  return (amount: number) => {
    spent = checkLimit(spent + amount, maxWork, path, unit);
    work(budget, amount, path);
  };
}

function sourceEnd(source: Source, selected: NonNullable<ReturnType<typeof selectLine>>): number {
  const { unit, offset } = selected.cursor;
  const { units } = source.wrap;
  // Soft breaks claim skipped separators; hard breaks stop exactly after LF.
  switch (selected.line.breakReason) {
    case "paragraphEnd":
      return source.length + 1;
    case "hard":
      return source.index.get(units[unit - 1]![0]!)! + 1;
    case "soft": {
      const next = units[unit]![offset]!;
      return source.index.get(next)!;
    }
  }
}
