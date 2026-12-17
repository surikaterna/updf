import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { render } from "@updf/core";
import { createOwnedResource, ownedResourceBytes } from "@updf/core/resources";
import { pngProvider, preparePng } from "@updf/png";
import { flowPngRow, prepareFlowPng } from "@updf/png/alpha";
import { chunk, container, document, failure, fixture, header, rejection } from "./helpers.js";

const full = { first: 0, end: 2 };
const left = { first: 0, end: 1 };
const right = { first: 1, end: 2 };

test("strict normalized opacity at equality and adjacent doubles, including opaque and empty rows", async () => {
  const equality = 128 / 255;
  const step = 2 ** -53;
  for (const threshold of [0, equality - step, equality, equality + step, 1]) {
    const image = await prepareFlowPng(fixture(), { threshold });
    assert.deepEqual(flowPngRow(image, 0), threshold === 1 ? null : threshold < equality ? full : left);
    assert.deepEqual(flowPngRow(image, 1), threshold === 1 ? null : right);
    const gray = await prepareFlowPng(fixture(0, [0, 0, 1, 2]), { threshold });
    assert.deepEqual(flowPngRow(gray, 0), threshold === 1 ? null : full);
  }
});

test("palette transparency with implicit opaque entries, gray-alpha and filtered rows with interior gaps", async () => {
  const palette = chunk("PLTE", Buffer.from([1, 2, 3, 4, 5, 6]));
  const indexed = fixture(3, [0, 1, 1, 0], [palette, chunk("tRNS", Buffer.from([64]))]);
  const image = await prepareFlowPng(indexed, { threshold: 64 / 255 });
  assert.deepEqual(flowPngRow(image, 0), right);
  assert.deepEqual(flowPngRow(image, 1), left);
  const gray = await prepareFlowPng(fixture(4, [1, 0, 2, 0, 3, 1, 4, 0]));
  assert.equal(flowPngRow(gray, 0), null);
  assert.deepEqual(flowPngRow(gray, 1), left);
  // Sub filter: reconstructed alpha is [0, 255, 0, 255, 0].
  const data = deflateSync(Buffer.from([1, 0, 0, 0, 255, 0, 1, 0, 255, 0, 1]));
  const filtered = await prepareFlowPng(container(header(4, 5, 1), chunk("IDAT", data), chunk("IEND")));
  assert.deepEqual(flowPngRow(filtered, 0), { first: 1, end: 4 });
});

test("one captured handle preserves paint and charges exact row storage once across aliases", async () => {
  const source = fixture();
  const options = { threshold: 128 / 255 };
  const pending = prepareFlowPng(source, options);
  source.fill(0);
  options.threshold = 1;
  const image = await pending;
  const plain = await preparePng(fixture());
  const size = ownedResourceBytes(plain) + 2 * 8;
  assert.equal(ownedResourceBytes(image), size);
  const input = { version: 1 as const, pages: [...document().pages, ...document("alias").pages] };
  const providers = [pngProvider()];
  const expected = render(input, { resources: { image: plain, alias: plain }, providers });
  assert.match(Buffer.from(expected).toString("latin1"), /\/SMask /u);
  const paint = (resourceBytes: number) =>
    render(input, { resources: { image, alias: image }, providers, limits: { resourceBytes } });
  assert.deepEqual(paint(size), expected);
  failure(() => paint(size - 1), "LIMIT");
  assert.deepEqual(paint(size), expected);
  assert.deepEqual(flowPngRow(image, 0), left);
  assert.ok(Object.isFrozen(flowPngRow(image, 0)));
  for (const other of [plain, createOwnedResource(image.metadata), new Proxy(image, {}), { ...image }])
    failure(() => flowPngRow(other, 0), "RESOURCE");
  for (const row of [-1, 0.1, 2, NaN, Infinity]) failure(() => flowPngRow(image, row), "TYPE");
});

test("options reject invalid domains, extra fields, inheritance and accessors without invoking them", async () => {
  const bad = [null, undefined, "1", false, NaN, Infinity, -Number.MIN_VALUE, 1 + Number.EPSILON];
  for (const options of [
    ...bad.map((threshold) => ({ threshold })),
    Object.create({ threshold: 1 }),
    Object.defineProperty({}, "threshold", { value: 0 }),
    {
      get threshold(): never {
        throw new Error("getter ran");
      },
    },
    { inspect: () => assert.fail() },
    { [Symbol()]: 0 },
  ])
    await rejection(() => prepareFlowPng(fixture(), options), "TYPE");
  await rejection(() => preparePng(fixture(), { threshold: 1 } as never), "TYPE");
});

test("PNG option accessors cannot inherit descriptor values", async () => {
  const source = fixture();
  for (const [key, value] of [
    ["threshold", 1],
    ["signal", new AbortController().signal],
  ] as const) {
    const options = Object.defineProperty({}, key, { enumerable: true, get: () => assert.fail("read option") });
    let reads = 0;
    assert.equal(Object.hasOwn(Object.prototype, "value"), false);
    Object.defineProperty(Object.prototype, "value", {
      configurable: true,
      get() {
        reads++;
        return value;
      },
    });
    let pending: ReturnType<typeof prepareFlowPng>;
    try {
      pending = prepareFlowPng(source, options);
    } finally {
      Reflect.deleteProperty(Object.prototype, "value");
    }
    await rejection(() => pending, "TYPE");
    assert.equal(reads, 0);
  }
});

test("abort, profile and exact row storage limits precede publication", async () => {
  const controller = new AbortController();
  const pending = prepareFlowPng(fixture(), { signal: controller.signal });
  controller.abort();
  await rejection(() => pending, "PNG_ABORT");
  await rejection(() => prepareFlowPng(fixture(), { signal: controller.signal }), "PNG_ABORT");
  const source = (height: number, depth = 8) =>
    container(header(0, 1, height, depth), chunk("IDAT", Buffer.from([0])), chunk("IEND"));
  await rejection(() => prepareFlowPng(source(1, 16)), "PNG_PROFILE");
  // Truncated zlib reaches decode at the exact limit, but never one row beyond.
  await rejection(() => prepareFlowPng(source(1_048_576)), "PNG_DATA");
  await rejection(() => prepareFlowPng(source(1_048_577)), "LIMIT");
  await rejection(() => prepareFlowPng(new Uint8Array(8 * 1024 * 1024 + 1)), "LIMIT");
});
