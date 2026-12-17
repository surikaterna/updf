import { fail, semanticComponent } from "@updf/core/internal";
import { Block } from "./content-data.js";
import type { BlockComponent } from "./content-types.js";
import { installFlow } from "./flow-compiler.js";
import { floatable as blockFloat, floatIdentity, type TextFlowInstallation } from "./flow-installation.js";
import { strategyOf, type Visual } from "./flow-visual.js";

export function floatable(visual: typeof Block): ReturnType<typeof blockFloat>;
export function floatable<P extends object>(visual: Visual<P>): BlockComponent<P>;
export function floatable<P extends object>(visual: typeof Block | Visual<P>) {
  if (visual === Block) return blockFloat(Block);
  if (!strategyOf(visual)) fail("VDOM_REGISTRY", "/floatable", "Expected Block or an owned visual");
  return semanticComponent<P>(floatIdentity, true, undefined, visual);
}

/** Block is always available. Select additional visuals for this layout only. */
export function textFlow(
  options: { readonly maxWork?: number; readonly visuals?: readonly Visual<object>[] } = {},
): TextFlowInstallation {
  return installFlow(options);
}
