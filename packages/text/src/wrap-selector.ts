import { DocumentError } from "@updf/core/internal";
import { exceeds } from "./arithmetic.js";
import { horizontal, HorizontalMeasure, type HorizontalExtent, horizontalWidth, joined } from "./horizontal.js";
import { type WorkLedger, work } from "./ledger.js";
import type { ParagraphDefinition } from "./types.js";
import type { Atom, WrappedLine } from "./wrap.js";

interface Chunk {
  readonly end: number;
  readonly extent: HorizontalExtent;
}
export interface WrapCursor {
  readonly unit: number;
  readonly offset: number;
  readonly lookahead: Chunk | undefined;
}
interface VariableRows {
  readonly charge: (amount: number) => void;
  readonly extents: readonly HorizontalExtent[];
}
interface WrapSource {
  readonly units: readonly (readonly Atom[])[];
  readonly collapse: boolean;
  readonly split: boolean;
  readonly budget: WorkLedger;
  readonly path: string;
}

function units(input: readonly Atom[], collapse: boolean, index?: Map<Atom, number>): readonly (readonly Atom[])[] {
  const result: Atom[][] = [];
  let pending: Atom | undefined;
  let occupied = false;
  for (let offset = 0; offset < input.length; offset++) {
    const atom = input[offset]!;
    index?.set(atom, offset);
    if (atom.text === "\n") {
      result.push([atom]);
      pending = undefined;
      occupied = false;
    } else if (collapse && atom.text === " ") pending ??= atom;
    else {
      if (pending && occupied) result.push([pending]);
      pending = undefined;
      const last = result.at(-1);
      if (occupied && last && !last[0]?.atomic && !atom.atomic && (last[0]?.text === " ") === (atom.text === " "))
        last.push(atom);
      else result.push([atom]);
      occupied = true;
    }
  }
  result.push([]);
  return result;
}

function scalarExtent({ metrics: { advance, left, right, empty } }: Atom): HorizontalExtent {
  return {
    advance: 0 + advance,
    left: empty ? 0 : Math.min(0, left),
    right: empty ? 0 + advance : Math.max(0, advance, right),
  };
}
function splitPrefix(
  token: readonly Atom[],
  start: number,
  width: number,
  charge: ((amount: number) => void) | undefined,
  prefix: HorizontalExtent | undefined,
): Chunk | DocumentError | undefined {
  const measure = new HorizontalMeasure();
  let end = start;
  for (; end < token.length; end++) {
    charge?.(1);
    const atom = token[end]!;
    const scalar = scalarExtent(atom);
    if (exceeds(horizontalWidth(scalar), width)) {
      if (end === start) return overflow(atom, true);
      break;
    }
    if (end !== start && exceeds(horizontalWidth(joined(measure.extent, scalar)), width)) break;
    measure.add(atom.metrics, scalar.advance);
    // Ink and occupancy only grow as the chunk extends. Do not size the rest
    // of a speculative chunk once this row cannot take its measured prefix.
    if (prefix && exceeds(horizontalWidth(joined(prefix, measure.extent)), width)) return undefined;
  }
  return { end, extent: measure.extent };
}
function overflow(atom: Atom, scalar: boolean): DocumentError {
  return new DocumentError(
    "TOKEN_OVERFLOW",
    atom.path,
    scalar ? "A Unicode scalar exceeds rich text width" : "A token exceeds rich text width",
    { span: { start: atom.start, end: atom.end } },
  );
}
function append(target: Atom[], measure: HorizontalMeasure, items: readonly Atom[], start: number, end: number): void {
  // Fit uses the compensated prefix in scalar order, not rounded token totals.
  for (let i = start; i < end; i++) {
    const atom = items[i]!;
    target.push(atom);
    measure.add(atom.metrics);
  }
}
function sizeChunk(
  source: WrapSource,
  unit: number,
  offset: number,
  width: number,
  variable: VariableRows | undefined,
  prefix: HorizontalExtent | undefined,
): Chunk | DocumentError | undefined {
  const token = source.units[unit]!;
  if (!offset) {
    const extent = variable?.extents[unit] ?? horizontal(token);
    if (!exceeds(horizontalWidth(extent), width)) return { end: token.length, extent };
    if (!source.split || token[0]?.atomic) return overflow(token[0]!, false);
    // Stock discovers the first impossible scalar in an oversized token before
    // flushing even a preceding line. Variable rows defer it to its own cursor.
    if (!variable) {
      const blocked = token.find((atom) => exceeds(horizontalWidth(scalarExtent(atom)), width));
      if (blocked) return overflow(blocked, true);
    }
  }
  return splitPrefix(token, offset, width, variable?.charge, prefix);
}

export function beginWrap(
  input: readonly Atom[],
  paragraph: ParagraphDefinition,
  budget: WorkLedger,
  path: string,
  index?: Map<Atom, number>,
): WrapSource {
  const collapse = paragraph.whiteSpace === "collapse";
  return {
    units: units(input, collapse, index),
    collapse,
    split: paragraph.breakLongWords === "codePoint",
    budget,
    path,
  };
}

/** Stock resumes at its original width; variable rows never retain width-dependent lookahead. */
export function selectLine(
  source: WrapSource,
  width: number,
  from: WrapCursor = { unit: 0, offset: 0, lookahead: undefined },
  variable?: VariableRows,
) {
  let { unit, offset, lookahead } = from;
  const charge = variable?.charge;
  const atoms: Atom[] = [];
  const measure = new HorizontalMeasure();
  let pending: Atom | undefined;
  const finish = (breakReason: WrappedLine["breakReason"]) => {
    work(source.budget, 1, source.path);
    return { line: { atoms, breakReason }, cursor: { unit, offset, lookahead } };
  };
  for (;;) {
    const token = source.units[unit];
    if (!token) return undefined;
    charge?.(1);
    if (!token.length || token[0]?.text === "\n") {
      unit++;
      return finish(token.length ? "hard" : "paragraphEnd");
    }
    if (source.collapse && token[0]?.text === " ") {
      pending = token[0];
      unit++;
      continue;
    }
    const prefix = pending ? joined(measure.extent, scalarExtent(pending)) : measure.extent;
    const chunk =
      lookahead ?? sizeChunk(source, unit, offset, width, variable, variable && atoms.length ? prefix : undefined);
    if (!chunk || (chunk instanceof DocumentError && variable && atoms.length)) return finish("soft");
    if (chunk instanceof DocumentError) throw chunk;
    if (atoms.length && exceeds(horizontalWidth(joined(prefix, chunk.extent)), width)) {
      if (!charge) lookahead = chunk;
      return finish("soft");
    }
    charge?.(chunk.end - offset + (pending && atoms.length ? 1 : 0));
    if (pending && atoms.length) append(atoms, measure, [pending], 0, 1);
    append(atoms, measure, token, offset, chunk.end);
    pending = lookahead = undefined;
    offset = chunk.end;
    if (offset !== token.length) continue;
    unit++;
    offset = 0;
  }
}
