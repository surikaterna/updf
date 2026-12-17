import { Block } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
import { Image } from "@updf/layout/text-flow-png";
const FloatImage = floatable(Image);
const Left = floatable(Block);
const props = { resource: "eevee", width: 164, height: 164 };
export const valid = [
  <FloatImage {...props} />,
  <FloatImage {...props} side="right" />,
  <Left style={{ width: 12, height: 10 }}>{null}</Left>,
  textFlow({ visuals: [Image, Path] }),
];
// @ts-expect-error nominal identity
export const forged = floatable({});
// @ts-expect-error path props cannot be passed to an image
export const path = <FloatImage commands={[]} />;
// @ts-expect-error both dimensions required
export const missing = <FloatImage resource="eevee" width={1} />;
// @ts-expect-error resource name only
export const bytes = <FloatImage {...props} resource={new Uint8Array(0)} />;
// @ts-expect-error childless
export const child = <FloatImage {...props}>{null}</FloatImage>;
// @ts-expect-error no masks
export const mask = <FloatImage {...props} mask="other" />;
// @ts-expect-error no style
export const style = <FloatImage {...props} style={{}} />;
// @ts-expect-error no transforms
export const transform = <FloatImage {...props} transform={[]} />;
// @ts-expect-error left or right
export const side = <FloatImage {...props} side="center" />;
