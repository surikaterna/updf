import { fail } from "@updf/core/internal";
import { MetricSum, sum } from "./arithmetic.js";
import type { WorkLedger } from "./ledger.js";
import { type InlineLineHeights, inlineEnvelope, validateLineHeight } from "./line-height.js";
import { line } from "./lines.js";
import { type RunMetrics, richMetrics } from "./metrics.js";
import type { ResolvedTextResources as ResolvedFonts } from "./text-resources.js";
import type { ParagraphDefinition, TextLineMeasurement } from "./types.js";
import { validateInput } from "./validate.js";
import { type Atom, atoms, wrap, type WrappedLine } from "./wrap.js";

export interface InlineMetric {
  readonly runIndex: number;
  readonly path: string;
  readonly metrics: RunMetrics;
}
export interface InlineLine {
  readonly line: TextLineMeasurement;
  readonly nativeTops: readonly number[];
  readonly nativeHeights: readonly number[];
  readonly nativeWidths: readonly number[];
  readonly nativePads: readonly number[];
}
/** Adapt atomic metrics at the token boundary, retaining the audited scalar wrapper. */
export function measureInline(
  paragraph: ParagraphDefinition,
  visuals: () => readonly InlineMetric[],
  width: number,
  autoHeight: boolean | InlineLineHeights,
  fonts: ResolvedFonts,
  budget: WorkLedger,
  path: string,
): readonly InlineLine[] {
  const input = prepareInlineAtoms(paragraph, visuals, width, autoHeight, fonts, budget, path);
  const result: InlineLine[] = [];
  const height = new MetricSum();
  for (const wrapped of wrap(input, width, paragraph, budget, path)) {
    const measured = measureInlineLine(wrapped, paragraph, width, autoHeight, fonts, budget, path, height.value);
    height.add(measured.line.height);
    result.push(measured);
  }
  return Object.freeze(result);
}
export function prepareInlineAtoms(
  paragraph: ParagraphDefinition,
  visuals: () => readonly InlineMetric[],
  width: number,
  autoHeight: boolean | InlineLineHeights,
  fonts: ResolvedFonts,
  budget: WorkLedger,
  path: string,
): readonly Atom[] {
  if (typeof autoHeight !== "boolean") {
    validateLineHeight(autoHeight.strut, `${path}/lineHeight`);
    for (const [index, value] of (autoHeight.runs ?? []).entries())
      validateLineHeight(value, `${path}/runs/${index}/lineHeight`);
  }
  const validation = autoHeight
    ? {
        __proto__: null,
        ...paragraph,
        lineHeight: paragraph.runs.reduce(
          (height, run) => Math.max(height, run.style?.fontSize ?? paragraph.defaultStyle.fontSize),
          paragraph.lineHeight,
        ),
      }
    : paragraph;
  validateInput({ __proto__: null, width, paragraphs: [validation] }, fonts, budget, path);
  return inlineAtoms(paragraph, visuals(), fonts, path);
}
export function measureInlineLine(
  wrapped: WrappedLine,
  paragraph: ParagraphDefinition,
  width: number,
  height: boolean | InlineLineHeights,
  fonts: ResolvedFonts,
  budget: WorkLedger,
  path: string,
  top: number,
): InlineLine {
  const layout = typeof height === "boolean" ? undefined : inlineEnvelope(wrapped, paragraph, height, fonts, path);
  return nativeLine(
    line(wrapped, paragraph, 0, top, width, fonts, budget, path, !!height, layout).publicLine,
    width,
    fonts,
    path,
  );
}
function nativeLine(measured: TextLineMeasurement, width: number, fonts: ResolvedFonts, path: string): InlineLine {
  const nativeHeights: number[] = [];
  const nativeWidths: number[] = [],
    nativePads: number[] = [];
  const nativeTops = measured.fragments.map((fragment) => {
    const metrics = richMetrics(fragment.text, fragment.style, fonts, path);
    const nativeHeight = Math.max(fragment.style.fontSize, sum([metrics.ascent, metrics.descent]));
    nativeHeights.push(nativeHeight);
    const pad = Math.max(0, -metrics.left, metrics.right - fragment.advance);
    nativePads.push(pad);
    const nativeWidth = sum([fragment.advance, pad, pad]);
    nativeWidths.push(nativeWidth > 0 ? nativeWidth : width);
    return measured.baseline - metrics.ascent - (nativeHeight - sum([metrics.ascent, metrics.descent])) / 2;
  });
  return Object.freeze({
    line: measured,
    nativeTops: Object.freeze(nativeTops),
    nativeHeights: Object.freeze(nativeHeights),
    nativeWidths: Object.freeze(nativeWidths),
    nativePads: Object.freeze(nativePads),
  });
}
function inlineAtoms(
  paragraph: ParagraphDefinition,
  visuals: readonly InlineMetric[],
  fonts: ResolvedFonts,
  path: string,
): readonly Atom[] {
  const text = atoms(paragraph, fonts, `${path}/paragraphs/0`);
  const byRun = new Map(visuals.map((visual) => [visual.runIndex, visual]));
  const result: Atom[] = [];
  let cursor = 0;
  paragraph.runs.forEach((run, runIndex) => {
    const visual = byRun.get(runIndex);
    if (visual) {
      if (run.text !== "") fail("TYPE", visual.path, "Visual runs cannot contain text");
      result.push({
        text: "",
        start: 0,
        end: 0,
        runIndex,
        style: paragraph.defaultStyle,
        path: visual.path,
        metrics: visual.metrics,
        atomic: true,
      });
    }
    while (cursor < text.length && text[cursor]!.runIndex === runIndex) {
      const atom = text[cursor++];
      if (atom) result.push(atom);
    }
  });
  return result;
}
