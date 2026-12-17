# @updf/layout — native document authoring

Private/unreleased `2.0.0-poc.0`, MIT ©2026 Surikat AB. Depends on core, text and
layout-boxes; importing `@updf/core` never loads layout. Tables remain in the real,
separate `@updf/tables` package. Dated audit evidence is retained in `docs/evidence`.

Production Row and standalone Column geometry comes from the shared staged
`@updf/layout-boxes/boxes` engine also used synchronously by the portable TUI.
Layout retains document scheduling, atomic Row versus splittable Column pagination,
page controls and painting adapters. Generic fragment selection remains in the
separate `@updf/layout-boxes/fragmentation` subpath for document and non-document
providers; it does not pull document policy into box-only hosts.

## Public surface

The grouped [API inventory](API.md) maps root exports to their declaration owners
and states the limits of field-level hover coverage. The compiled
[`layout-documentation-examples.ts`](../../tests/integration/layout-documentation-examples.ts)
exercises data layout/measurement, paged tables and the kernel subpaths.

Import `Document`, `Page`, `Flow`, `Block`, `Paragraph`, `Span`, `Row`, `Column`, `PageSize`,
`PageContext`, `FragmentContext`, `layout`, `measure`, data constructors,
decorations and adapter contracts from the root. Use core's JSX runtime and renderer.
The transitional `/vdom`, `/tables`, `/tables/vdom`, `layoutFlow`,
`layoutFlowUnknown` and `Flow.Document` exports are removed without a facade.
See [migration](../../docs/authoring-migration.md).

Text composition belongs to the application, not layout. The examples below use
this explicit configuration; pass the same runtime/service/provider pairing to
`measure`, `layout`/`lower`, and final `render`:

```ts
import { createHelvetica, fontProvider, fontRuntime } from '@updf/fonts';
import { createTextService } from '@updf/text';
const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  text: createTextService({ runtime, defaultFont: 'Helvetica' }),
  providers: [fontProvider(runtime)],
};
```

Layout has no implicit font. Omitted author fonts select only the injected service's
explicit default; empty paragraphs and overridden styles still validate. Generic
owned resource handles retain identity through snapshots and deferred callbacks.

```tsx
/** @jsxImportSource @updf/core */
import { render } from '@updf/core';
import { lower } from '@updf/core/vdom';
import { Document, Flow, Paragraph, Span } from '@updf/layout';

const content = <Document><Flow pageSize={{ width: 200, height: 100 }}
  margins={{ top: 10, right: 10, bottom: 10, left: 10 }}>
  <Paragraph>{'Author text '}<Span style={{ color: [1, 0, 0] }}>styled text</Span></Paragraph>
</Flow></Document>;
const bytes = render(lower(content, options), options);
```

```ts
import { render } from '@updf/core';
import { document, flow, layout, measure, paragraph, span } from '@updf/layout';

const content = paragraph({ children: [
  'Author text ', span({ style: { color: [1, 0, 0] }, children: 'styled text' }),
] });
const metrics = measure(content, { width: 180 }, options);
const result = layout(document({ children: flow({
  pageSize: { width: 200, height: 100 },
  margins: { top: 10, right: 10, bottom: 10, left: 10 }, children: content,
}) }), options);
const bytes = render(result.document, options);
```

`layout` accepts core `LowerOptions`, including local registry/metadata. It returns
deeply frozen `{ document, pageCount, placements }`; serialize the ordinary fixed
core document explicitly. Pass the same resources/policy to layout/lower and render;
render accepts `RenderOptions`, not lowering-only registry/metadata fields.
Prepared resources are owned handles, never font bytes or implicit fallback.

## Semantics

Known native geometry needs no adapter: `fixed({ width?, height, children })`
returns canonical block data; positive finite explicit width reports that exact
width and validates children there, while omission fills the host region.
`nativeInline({ advance, ascent, descent?, nodes })` returns an owned paragraph
visual with host-computed ink. Advance is positive; ascent/descent are nonnegative
with positive total height, descent defaults to zero, and local top-left native
nodes have baseline at ascent. Deferred block/shared-edge recipes are not supported
inline. Both factories snapshot caller data and preserve ordinary validation/quotas.
Dynamic callback adapters remain available and require local extension installation.

### Block provider units

`MeasuredBlock.next` is synchronous and receives exactly the frozen readonly
`{ offset, extent, width }` request. Return `{ end, height, nodes }`: `end` must
advance within the measured extent, height is finite/nonnegative, and nodes are
unit-local native output. Atomic providers have extent one and consume it whole.
The host chooses a prefix using actual unit heights; natural size is not a fit
decision. Providers never receive remaining height or return defer/status results.
The removed `fragment`, `BlockFragmentRequest` and `BlockFragment` have no aliases.

Zero-height progress units require `nodes: []`. Nonempty zero-height payloads,
including empty native groups, remain unsupported by the existing positive native
validation-region contract. `fixed` still requires positive height. Measured
decorations remain separate from units; empty tables retain those decorations.

Units are eagerly validated and snapshotted before selection, including one
lookahead unit. Cumulative generated-output and ancestor reservations are checked
before copying. Lookahead can intentionally fail quota even when a shorter prefix
fits; only the selected prefix adopts budget/state. Source work never rolls back.
Each nonempty unit emits one charged native placement group. Operation contexts
must not be retained after layout/measurement returns.

- Document contains ordered Page/Flow sections. Fixed Page children are positioned
  drawings; Flow children are block content. Each section begins a new page.
- Flow.Header/Footer reserve positive finite heights; use Flow.Body or direct body
  children, not both. Final callbacks see sealed PageContext/FragmentContext.
- Paragraphs split only at complete measured lines. Block/Paragraph `keepTogether`
  moves content intact once, then errors `LAYOUT_OVERSIZED` on a fresh body if too
  large. JSX Fragment is syntax grouping, not an atomic layout box.
- Hidden overflow clips an explicitly constrained Block, not arbitrary oversized
  atomic content. It is not redaction and does not bypass resource/text validation.
- Row/Column compose ordinary block content side by side without tables or manual
  coordinates. Fixed and bounded weighted border-box tracks resolve before Column
  descendants; Rows are always atomic and support top/middle/bottom/stretch alignment.
  Standalone Columns retain vertical fragmentation and optional `keepTogether`.
  See [Row/Column](../../docs/rows.md) for the complete width, clipping and error policy.
- Text uses `Paragraph.style`/`Span.style`: `font` is a resource ID, `fontSize`
  is points, `color` is RGB, and paragraph-only `textAlign` is left/center/right.
  `lineHeight: 1.2` is a positive font-size ratio; `pt(16)` is an absolute point
  length inherited unchanged. The default `normal` is font-aware (Helvetica10:
  10pt). Glyph ink may overflow tight line boxes, but must fit page bounds or an
  explicit clip. Zero is unsupported by the positive-progress contract.
  See [text styles](../../docs/text-styles.md); old top-level paragraph `align`,
  `lineHeight`, and `defaultStyle` reject, not compatibility aliases. Fixed core
  `ParagraphDefinition` retains its separate point-valued contract.
- Theme is explicitly read with core `useContext` and applied to props. Providers
  scope copied data; they do not create an implicit CSS cascade or box inheritance.
- Source and generated output have independent accounting under the same trusted/
  service operation policy. Callbacks are trusted synchronous code, not a sandbox.

## Derived-region numerical contract

Native boundaries are established from compensated source reservations. The private
capacity is the greatest finite binary64 extent whose translated endpoint rounds
at or before the region end. An exact dyadic certificate resolves the endpoint's
next-value midpoint, including ties-to-even. This is not quantization, decimal
recovery, iterative nudging or a page-scaled epsilon.

Both half the endpoint's upward spacing and capacity-versus-nominal difference must
be at most 32 ULPs of the local nominal extent. Ill-conditioned coordinates reject
with `GEOMETRY`, even for empty bodies. Actual materialized endpoints and region
separation must fit independently. Font sizes, advances, line heights and explicit
reservations are never shrunk or shifted. There is no public precision certificate.

Generated paragraph parts and stack pieces privately own endpoints from the same
`MetricSum` sequence. Container reservation comparisons admit these source edges
strictly before translating them. When native addition of the semantic extent
disagrees with the shared edge, only the **comparison allocation** uses a certified
native-fitting capacity, with an exact dyadic residual bounded by 32 local ULPs.
This is a conditioning/rejection ceiling, not overflow tolerance. Certificates
are bound to their actual fragment or stack piece; copied/foreign records and
mismatched semantic extents cannot borrow the allocation. Painted line heights,
transforms, glyph baselines, clips and source reservations remain unchanged.

Native page geometry still has to fit independently. In particular, two 12.6pt
lines inside 6pt padding fit a 37 × 37.2pt zero-margin page. Removing bottom
padding on a 37 × 31.2pt page leaves the second native transformed clip ending at
`18.6 + 12.6 = 31.200000000000003`; strict core `BOUNDS` rejection is retained.
This native-materialization constraint means not every mathematical fit is a
renderable fit. No clips, page dimensions or core bounds comparisons are adjusted.

See [content](../../docs/inline.md), [blocks](../../docs/blocks.md),
[documents](../../docs/documents.md), [tables](../../docs/tables.md) and
[JPEG native placement](../../docs/jpeg-images.md) for detailed contracts. No layout
`Image` component is exported from the layout root; native XObjects can use declared-height atomic
FixedBlock data and reserved/fixed drawing regions.

### Opt-in text flow

Pass one installation as the third argument to `layout(doc, options, textFlow())`.
Generic `lower` cannot activate wrapping. Marked Flows require the stock
`createTextService` from `@updf/text`, not a replacement measurement function.
Render `result.document` as in the [mixed example](#png-and-mixed-floats).

Use at most one `floatable` marker per Flow, directly in the body children
(not inside `Flow.Body` or a container). Follow it immediately with one or more
rich `Paragraph`s. The entire consecutive run must be splittable and contain
only text and styled `Span`s, not inline visuals. Text that cannot fit beside
the float resumes below it.

- `floatable(Block)` reserves a left rectangle with explicit positive `style.width`
  and `style.height` and no `marginTop`. It supports Span backgrounds in the text.
  Use `textFlow()` or `textFlow({ visuals: [] })`; do not list `Block`.
- To add contours, pass `textFlow({ visuals: [Path] })`, `[Image]` or both
  tokens once each in either order. Block stays available. Path and PNG reject
  Span background runs throughout the consecutive Paragraphs, even below the float.

#### Reading composed placements

The first placement for a float covers the full body width and the vertical
space reserved for the visual and any side lines, including clearance. Its
`sourceIndex` and `sourcePath` identify the authored marker. `sourceKeys` lists
the marker and contributing Paragraphs in order (`null` for missing keys).
This prefix is one atomic group: `sourceRange` is `[0, 1)` and `lines` is absent.

Each remaining full-width Paragraph suffix has its own producer. Its placements
identify the authored Paragraph, so its key can appear in the prefix and again
on every page of the suffix. Both `lines` and `sourceRange` count half-open
line intervals from zero in that suffix, not character offsets or line numbers
in the original Paragraph. Measured adapters and tables keep their own unit
ranges and keys; these composition rules do not reinterpret them.

### Opt-in path floats

Supply readonly core
`PathCommand[]`: start each contour with `move`, include at least one `cubic`
or two `line` commands, and end with `close`. For a circle use `ellipse(r, r, r)`.
All endpoints and controls must be finite and nonnegative. Their combined
minima must be (0, 0); both extents must be positive and fit the body. Controls
outside the ink reserve extra space. The path is never rebased or clamped.
Wrapping uses conservative bands; painting preserves the original curves.
Left is the default; right aligns without reflecting. Fill defaults to black;
no strokes, transforms, style or children. `maxWork` defaults to 1,000,000
per float; paths reserve half (rounded down) for contour queries and the rest
for text. Omit the Path import and selection for rectangles alone.

### PNG and mixed floats

Install the optional peer `@updf/png`. Given PNG `bytes` and the text
configuration above (named `textOptions` here), prepare the image before layout:

```tsx
/** @jsxImportSource @updf/core */
import { Block, Document, Flow, layout, Paragraph } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
import { ellipse } from "@updf/geometry";
import { Image } from "@updf/layout/text-flow-png";
import { prepareFlowPng } from "@updf/png/alpha";
import { pngProvider } from "@updf/png";
import { render } from "@updf/core";
const FloatBlock = floatable(Block);
const FloatPath = floatable(Path);
const FloatImage = floatable(Image);
const eevee = await prepareFlowPng(bytes);
const options = { ...textOptions, resources: Object.freeze({ ...textOptions.resources, eevee }),
  providers: [...textOptions.providers, pngProvider()] };
const page = { pageSize: { width: 480, height: 640 }, margins: { top: 24, bottom: 24, left: 24, right: 24 } };
const doc = <Document>
  <Flow {...page}>
    <FloatBlock style={{ width: 64, height: 48 }}>{null}</FloatBlock>
    <Paragraph>Text wraps beside a rectangle.</Paragraph>
  </Flow>
  <Flow {...page}>
    <FloatPath commands={ellipse(32, 24, 32, 24)} />
    <Paragraph>Text wraps beside a path.</Paragraph>
  </Flow>
  <Flow {...page}>
    <FloatImage resource="eevee" width={164} height={164} side="right" />
    <Paragraph>Text follows the image's alpha silhouette.</Paragraph>
  </Flow>
</Document>;
const result = layout(doc, options, textFlow({ visuals: [Path, Image] }));
const pdf = render(result.document, options);
```

For PNG alone, omit the path section and its imports and select `[Image]`.
Keep the same immutable resource bindings for layout and render. Layout wraps
against the prepared image's alpha mask, but the fixed document stores its name.
Reassigning that name can paint a different image over the text: generic render
resolves the name again without checking the mask or reflowing the text. Plain
`preparePng` handles have no flow data. Width and height are required positive
finite point extents. Left is the default; right aligns without mirroring.
No URLs, inline bytes, separate masks, callbacks, children, styles or transforms.
The same Flow and Paragraph restrictions as path floats apply.
Half of `maxWork` (default 1,000,000),
rounded down, bounds projection per image **and** cumulatively across all
Flows in one layout, including retries. The remainder is for text per float.
