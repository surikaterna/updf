import { fail, type NormalizedContent, semanticComponent } from "@updf/core/internal";
import type { createDrawingLayoutOperation } from "@updf/core/internal-drawing";
import type { CompilerScope } from "./block-compiler.js";
import { blockIdentity, Block } from "./content-data.js";
import type { BlockComponent, ContentBlockProps } from "./content-types.js";
import type { BlockStyle } from "./container-types.js";
import type { PlacementOrigin } from "./paginator.js";
import type { PreparedBlock } from "./protocol.js";
import type { TemplateGeometry } from "./template.js";

declare const installation: unique symbol;
/** Owned handle accepted only by explicit document layout. */
export interface TextFlowInstallation {
  readonly [installation]: true;
}
export type OpenInline = ReturnType<typeof createDrawingLayoutOperation>["openInline"];
export type CompiledFlow = readonly [blocks: readonly PreparedBlock[], origins?: readonly PlacementOrigin[]];
type CompileFlow = (
  nodes: readonly NormalizedContent[],
  marker: number,
  geometry: TemplateGeometry,
  root: string,
  scope: CompilerScope,
  openInline: OpenInline,
) => CompiledFlow;

const installations = new WeakMap<TextFlowInstallation, CompileFlow>();
export function ownTextFlow(compile: CompileFlow): TextFlowInstallation {
  const handle = Object.freeze({}) as TextFlowInstallation;
  installations.set(handle, compile);
  return handle;
}
export function installedTextFlow(handle: TextFlowInstallation): CompileFlow {
  return installations.get(handle) ?? fail("VDOM_REGISTRY", "/layout", "Expected one owned textFlow installation");
}

export const floatIdentity = Object.freeze({});
type FloatProps = Omit<ContentBlockProps, "style"> & {
  readonly style: Omit<BlockStyle, "width" | "height" | "marginTop"> & {
    readonly width: number;
    readonly height: number;
    readonly marginTop?: never;
  };
};
export function floatable(block: typeof Block): BlockComponent<FloatProps> {
  if (block !== Block) fail("VDOM_REGISTRY", "/floatable", "Expected the ordinary layout Block");
  return semanticComponent<Record<string, unknown>>(
    floatIdentity,
    false,
    undefined,
    blockIdentity,
  ) as unknown as BlockComponent<FloatProps>;
}
export function isFloat({ value }: NormalizedContent): boolean {
  return typeof value !== "string" && value.identity === floatIdentity;
}
