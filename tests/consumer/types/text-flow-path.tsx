import type { PathCommand } from "@updf/core";
import { Block, Paragraph } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
const Shape = floatable(Path);
const Left = floatable(Block);
const commands = [
  { type: "move", x: 0, y: 0 },
  { type: "line", x: 64, y: 0 },
  { type: "line", x: 64, y: 64 },
  { type: "close" },
] as const;
const curved: readonly PathCommand[] = [
  commands[0],
  { type: "cubic", x: 0, y: 8, x1: 4, y1: 0, x2: 8, y2: 6 },
  { type: "close" },
];
export const valid = [
  <Shape commands={curved} />,
  <Shape commands={commands} />,
  <Shape commands={commands} side="right" paint={{ fill: [0, 0, 1], stroke: null }} />,
  <Left style={{ width: 12, height: 10 }}>{null}</Left>,
  textFlow({ visuals: [Path] }),
];
// @ts-expect-error not the nominal identity
export const forged = floatable({});
// @ts-expect-error no other components
export const wrong = floatable(Paragraph);
// @ts-expect-error Block is implicit, not a selectable visual
export const unavailable = textFlow({ visuals: [Block] });
// @ts-expect-error required commands
export const missing = <Shape />;
// @ts-expect-error childless
export const child = <Shape commands={commands}>{null}</Shape>;
// @ts-expect-error missing second control ordinate
export const curve = <Shape commands={[{ type: "cubic", x: 0, y: 0, x1: 0, y1: 1, x2: 2 }]} />;
// @ts-expect-error no stroke
export const stroke = <Shape commands={commands} paint={{ fill: [0, 0, 0], stroke: [0, 0, 1] }} />;
// @ts-expect-error explicit fill required
export const empty = <Shape commands={commands} paint={{}} />;
// @ts-expect-error no style
export const style = <Shape commands={commands} style={{ width: 12 }} />;
// @ts-expect-error no transforms
export const transform = <Shape commands={commands} transform={[1, 0, 0, 1, 1, 1]} />;
// @ts-expect-error no SVG
export const svg = <Shape commands={commands} d="M0 0" />;
// @ts-expect-error no other sides
export const side = <Shape commands={commands} side="middle" />;
