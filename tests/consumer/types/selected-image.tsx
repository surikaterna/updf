import { floatable, textFlow } from "@updf/layout/text-flow";
import { Image } from "@updf/layout/text-flow-png";
import { prepareFlowPng } from "@updf/png/alpha";

const Float = floatable(Image);
export const selected = [
  prepareFlowPng,
  textFlow({ visuals: [Image] }),
  <Float resource="image" width={64} height={64} />,
];
