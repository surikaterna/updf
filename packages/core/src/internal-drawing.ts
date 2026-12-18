/**
 * `@updf/core/internal-drawing`: unstable sibling-package drawing coordinator bridge.
 * Not a supported consumer API; no compatibility guarantee is introduced by these docs.
 * @module
 */
import { layoutOperation } from "./core/layout-operation.js";
import { fail } from "./core/error.js";
import { operation } from "./core/operation.js";
import { lowerDrawing } from "./vdom/lower.js";
import { operationState } from "./vdom/operation-state.js";
import type { State } from "./vdom/state.js";
import type { LowerOptions } from "./vdom/types.js";

export { isNativeNodeKind, nativeNodeKinds } from "./nodes/metadata.js";
export { isNativeNodeData, isNativeNodeDataArray, nativeNodeToVdom } from "./vdom/native-data.js";

declare const inlineGrant: unique symbol;
interface InlineGrant {
  readonly [inlineGrant]: true;
}
const grants = new WeakMap<InlineGrant, State>();

function checkOpen(state: State, path: string): void {
  if (state.closed) fail("MEASUREMENT_CONTEXT", path, "Lowering operation has closed");
}

function activeGrant(grant: InlineGrant, path: string) {
  const state = grants.get(grant);
  if (!state) fail("MEASUREMENT_CONTEXT", path, "Expected an active inline continuation grant");
  checkOpen(state, path);
  return state;
}

/** Resolve only the requested binding while the continuation grant is still live. */
export function inlineResource(grant: InlineGrant, id: string, path: string) {
  const { bindings } = activeGrant(grant, path).fonts;
  return bindings.get(id) ?? fail("RESOURCE", path, "Missing named XObject resource");
}

/** Only the private Text entry consumes this one-shot grant; layout sees an opaque handle. */
export function claimInlineGrant(grant: InlineGrant, path: string) {
  const state = activeGrant(grant, path);
  grants.delete(grant);
  const check = () => checkOpen(state, path);
  return { identity: state.fonts.identity, bindings: state.fonts.bindings, budget: state.budget, check };
}

/** Optional document coordinator entry; measurement and table entries do not import it. */
export function createDrawingLayoutOperation(options: LowerOptions) {
  const owned = operation(options, ["registry", "resourceMetadata"]);
  const state = operationState(owned.fonts, owned.budget, options);
  state.drawing = (input, width, height, path) => lowerDrawing(input, state, width, height, path);
  const adapter = layoutOperation(owned.fonts, owned.budget, () => !state.closed, state);
  return Object.freeze({
    ...adapter,
    openInline<T>(path: string, use: (grant: InlineGrant) => T): T {
      checkOpen(state, path);
      const grant = Object.freeze({}) as InlineGrant;
      grants.set(grant, state);
      try {
        return use(grant);
      } finally {
        grants.delete(grant);
      }
    },
    close() {
      state.closed = true;
    },
  });
}
