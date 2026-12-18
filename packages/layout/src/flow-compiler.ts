import {
  checkLimit,
  fail,
  type InlineCursorOwner,
  type InlineLine,
  type NormalizedContent,
  number,
  pointer,
} from "@updf/core/internal";
import { withInlineContinuation } from "@updf/text/internal-inline-continuation";
import { compile, type CompilerScope } from "./block-compiler.js";
import { blockIdentity } from "./content-data.js";
import { authorParagraph, convertBlocks } from "./content-normalize.js";
import { type PreparedRichLine, paragraphOutput, prepareRichLine } from "./content-paragraph.js";
import { contentProducer } from "./content-producer.js";
import { type CompiledFlow, ownTextFlow, type TextFlowInstallation } from "./flow-installation.js";
import { strategyOf } from "./flow-visual.js";
import { paragraphFragments } from "./paragraph-fragments.js";
import type { PlacementOrigin } from "./paginator.js";
import type { PreparedBlock } from "./protocol.js";
import type { RectangleClearance } from "./rectangle-clearance.js";
import { rectangleFragment } from "./rectangle-fragment.js";
import { planRectangleLines, type RectangleSource, rectangleSource, type SideSelection } from "./rectangle-lines.js";
import type { FlowBlock } from "./types.js";
import type { TemplateGeometry } from "./template.js";

export interface VariablePlacement {
  readonly translatedHeight?: boolean;
  readonly cursorWork: number;
  readonly visualX: number;
  readonly select: SideSelection;
  readonly slots: ReadonlyMap<InlineLine, { x: number; width: number }>;
}
interface FlowStrategy {
  readonly node: NormalizedContent;
  prepare(block: FlowBlock, path: string): FlowBlock;
  readonly placement: VariablePlacement | undefined;
}
export type Strategy = (
  marker: Omit<NormalizedContent, "value"> & { value: Exclude<NormalizedContent["value"], string> },
  geometry: TemplateGeometry,
  maxWork: number,
  pathCommands: number,
  grant: Parameters<typeof withInlineContinuation>[0],
  lifetime: CompilerScope["lifetime"],
) => FlowStrategy;

// Consume each descriptor once: a proxy can change it between validation and a second lookup.
function capture(options: object) {
  const path = "/textFlow";
  if (!options || typeof options !== "object" || Array.isArray(options))
    fail("TYPE", path, "Expected a plain data object");
  const proto: unknown = Object.getPrototypeOf(options);
  if (proto !== Object.prototype && proto !== null) fail("TYPE", path, "Expected a plain data object");
  const keys = Reflect.ownKeys(options);
  for (const key of keys)
    if (key !== "maxWork" && key !== "visuals") fail("KEY", `${path}/${pointer(key)}`, "Unsupported key");
  const read = (key: string): unknown => {
    const field = Object.getOwnPropertyDescriptor(options, key);
    if (!field?.enumerable || !Object.hasOwn(field, "value"))
      fail("TYPE", `${path}/${key}`, "Expected enumerable own data property");
    return field.value;
  };
  // Even observing the visuals descriptor can mutate the work limit.
  const maxWork = keys.includes("maxWork") ? read("maxWork") : 1_000_000;
  if (typeof maxWork !== "number") fail("TYPE", "/textFlow/maxWork", "Expected a nonnegative safe integer");
  checkLimit(maxWork, Number.MAX_SAFE_INTEGER, "/textFlow/maxWork", "Text flow work");
  return { maxWork, strategies: selected(keys.includes("visuals") ? read("visuals") : []) };
}

function selected(list: unknown) {
  const strategies = new Map<unknown, Strategy>();
  const path = "/textFlow/visuals";
  if (!Array.isArray(list) || Object.getPrototypeOf(list) !== Array.prototype)
    fail("TYPE", path, "Expected an ordinary array");
  const size = Object.getOwnPropertyDescriptor(list, "length");
  if (!size || !Object.hasOwn(size, "value")) fail("TYPE", path, "Expected an ordinary array");
  const length: unknown = size.value;
  if (length !== 0 && length !== 1 && length !== 2) fail("TYPE", path, "Expected at most two visuals");
  const keys = Reflect.ownKeys(list);
  if (keys.length !== length + 1) fail("TYPE", path, "Expected only dense indexes");
  for (let index = 0; index < length; index++) {
    if (!keys.includes(String(index))) fail("TYPE", path, "Expected only dense indexes");
    const item = Object.getOwnPropertyDescriptor(list, index);
    if (!item?.enumerable || !Object.hasOwn(item, "value")) fail("TYPE", `${path}/${index}`, "Expected a data index");
    const token: unknown = item.value;
    const strategy = strategyOf(token);
    if (!strategy || strategies.has(token))
      fail("VDOM_REGISTRY", `${path}/${index}`, "Expected a distinct owned visual");
    strategies.set(token, strategy);
  }
  return strategies;
}

export function installFlow(options: object): TextFlowInstallation {
  const { maxWork, strategies } = capture(options);
  return ownTextFlow((nodes, index, geometry, root, scope, open) => {
    const marker = nodes[index]!;
    const { path, value } = marker;
    if (typeof value === "string") fail("VDOM_HIERARCHY", path, "Expected a float marker");
    const field = Object.getOwnPropertyDescriptor(value, "childRole");
    const role: unknown = field && Object.hasOwn(field, "value") ? field.value : undefined;
    const strategy = role === blockIdentity ? rectangle : strategies.get(role);
    if (!strategy) fail("VDOM_REGISTRY", path, "Visual not selected for this layout");
    return open(path, (grant) => {
      const plan = strategy(
        { ...marker, value },
        geometry,
        maxWork,
        scope.operation.policy.pathCommands,
        grant,
        scope.lifetime,
      );
      const work = plan.placement ? checkLimit(plan.placement.cursorWork, maxWork, path, "Text flow work") : maxWork;
      return withInlineContinuation(grant, work, path, (owner) =>
        compileFlow(nodes, index, geometry, root, scope, owner, plan),
      );
    });
  });
}
const rectangle: Strategy = (node) => {
  return {
    node: { ...node, value: { ...node.value, identity: blockIdentity } },
    prepare: validateRectangle,
    placement: undefined,
  };
};
type ComposedBlock = readonly [block: PreparedBlock, origin: PlacementOrigin];
function withSource(
  block: PreparedBlock,
  nodes: readonly NormalizedContent[],
  index: number,
  end = index + 1,
): ComposedBlock {
  const keys = nodes.slice(index, end).map((node) => (Object.hasOwn(node, "key") ? (node.key ?? null) : null));
  return [block, { index, path: nodes[index]!.path, keys }];
}
function validateRectangle(block: FlowBlock, path: string): FlowBlock {
  const style = block?.type === "block" && Object.hasOwn(block, "style") ? block.style : undefined;
  if (!style || !Object.hasOwn(style, "width") || !Object.hasOwn(style, "height"))
    fail("VDOM_HIERARCHY", path, "A rectangular float requires an explicit positive Block width and height");
  if (Object.hasOwn(style, "marginTop"))
    fail("VDOM_HIERARCHY", `${path}/style/marginTop`, "A rectangular float cannot use auto top margin");
  number(style.width, `${path}/style/width`, true);
  number(style.height, `${path}/style/height`, true);
  return block;
}
function compileFlow(
  nodes: readonly NormalizedContent[],
  index: number,
  geometry: TemplateGeometry,
  root: string,
  scope: CompilerScope,
  owner: InlineCursorOwner,
  strategy: FlowStrategy,
): CompiledFlow {
  const width = geometry.body.width;
  const marker = nodes[index]!;
  const body = convertBlocks(
    nodes.map((node, at) => (at === index ? strategy.node : node)),
    scope.operation,
  );
  const ordinary = (at: number) => compile([body[at]], width, `${root}/${at}`, scope, true)[0]!;
  body[index] = strategy.prepare(body[index]!, marker.path);
  const visual = ordinary(index);
  if (!(visual.naturalSize.height > 0) || visual.fragmentation !== "atomic")
    fail("GEOMETRY", marker.path, "Expected a positive atomic float");
  const first = index + 1;
  let end = first;
  while (body[end] && authorParagraph(body[end]!)) end++;
  if (end === first) fail("VDOM_HIERARCHY", marker.path, "A float must be followed by a rich Paragraph");
  const result = nodes.slice(0, index).map((_, at) => withSource(ordinary(at), nodes, at));
  for (const block of compose(nodes, body, index, end, geometry, visual, scope, owner, strategy.placement))
    result.push(block);
  for (let at = end; at < nodes.length; at++) result.push(withSource(ordinary(at), nodes, at));
  return [result.map(([block]) => block), result.map(([, origin]) => origin)];
}
function compose(
  nodes: readonly NormalizedContent[],
  body: readonly FlowBlock[],
  index: number,
  end: number,
  geometry: TemplateGeometry,
  visual: PreparedBlock,
  scope: CompilerScope,
  owner: InlineCursorOwner,
  placement: VariablePlacement | undefined,
): readonly ComposedBlock[] {
  const width = geometry.body.width;
  const sources = body.slice(index + 1, end).map((block, at) => {
    const author = authorParagraph(block)!;
    if (placement && author.backgrounds.size)
      fail("VDOM_HIERARCHY", author.path, "Contour text cannot have backgrounds");
    if ((block.type === "paragraph" && block.keepTogether) || author.visuals.size)
      fail("VDOM_HIERARCHY", author.path, "Float text must be splittable and contain no inline visuals");
    return rectangleSource(owner, nodes[index + 1 + at]!, author, width, scope.operation);
  });
  const clearance = planRectangleLines(
    sources,
    owner,
    geometry,
    visual.naturalSize,
    scope.operation,
    placement?.select,
    placement && Object.hasOwn(placement, "translatedHeight") && placement.translatedHeight,
  );
  return produce(sources, nodes, index, geometry, clearance, visual, scope, placement);
}
function produce(
  sources: readonly RectangleSource[],
  nodes: readonly NormalizedContent[],
  index: number,
  geometry: TemplateGeometry,
  clearance: RectangleClearance,
  visual: PreparedBlock,
  scope: CompilerScope,
  placement: VariablePlacement | undefined,
) {
  const width = geometry.body.width;
  const fragments = paragraphFragments(scope.lifetime);
  const prefix: PreparedRichLine[] = [];
  const relative = { width: width - visual.naturalSize.width, x: undefined };
  const suffix = [];
  let prefixEnd = index + 1;
  for (const [at, source] of sources.entries()) {
    const { author, narrow, full } = source;
    const sourceIndex = index + at + 1;
    if (narrow.length) {
      prefixEnd = sourceIndex + 1;
      for (const line of narrow) {
        // Contour starts are already materialized; rectangle starts come from the relative child frame.
        const { width: selectedWidth, x } = placement ? placement.slots.get(line)! : relative;
        prefix.push(prepareRichLine(author, line, selectedWidth, scope.operation, author.path, undefined, x));
      }
    }
    if (!full.length) continue;
    const measured = paragraphOutput(
      full.map((line) => prepareRichLine(author, line, width, scope.operation, author.path)),
    );
    suffix.push(withSource(contentProducer(measured, width, false, author.path, fragments), nodes, sourceIndex));
  }
  const block = rectangleFragment(
    visual,
    prefix,
    geometry,
    clearance,
    nodes[index]!.path,
    fragments,
    placement ? 0 : visual.naturalSize.width,
    placement?.visualX,
  );
  return [withSource(block, nodes, index, prefixEnd), ...suffix];
}
