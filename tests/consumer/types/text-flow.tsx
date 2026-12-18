import { Block, Paragraph } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";

const Left = floatable(Block);
const margin = { width: 40, height: 12, marginTop: "auto" } as const;
export const valid = [
  <Left style={{ width: 40, height: 12 }}>{null}</Left>,
  <Block>{null}</Block>,
  textFlow({ maxWork: 0 }),
];

// @ts-expect-error a rectangle requires style
export const noStyle = <Left>{null}</Left>;
// @ts-expect-error a rectangle requires explicit width
export const noWidth = <Left style={{ height: 12 }}>{null}</Left>;
// @ts-expect-error a rectangle requires explicit height
export const noHeight = <Left style={{ width: 40 }}>{null}</Left>;
// @ts-expect-error auto margin is unsupported, even via a variable
export const autoMargin = <Left style={margin}>{null}</Left>;
// @ts-expect-error only the ordinary Block is accepted
export const wrongComponent = floatable(Paragraph);
// @ts-expect-error omit maxWork to use its default
export const undefinedWork = () => textFlow({ maxWork: undefined });
// @ts-expect-error omit visuals to use the default
export const undefinedVisuals = () => textFlow({ visuals: undefined });
// @ts-expect-error structural copies are not visual identities
export const invalidVisuals = () => textFlow({ visuals: [{}] });
