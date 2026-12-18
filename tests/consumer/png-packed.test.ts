import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { test } from "node:test";
import { absent, execute, install, pack } from "../../scripts/consumer/install.js";
import { fixture } from "../../packages/png/test/helpers.js";
import { typeConsumer } from "../../scripts/consumer/types.js";

test("clean async PNG consumers share ESM/CommonJS ownership and need only core/kernel", async () => {
  const destination = await mkdtemp("/tmp/opencode/updf-png-packs-");
  let directory: string | undefined;
  try {
    const tarballs = await Promise.all(
      ["layout-boxes", "core", "png"].map((name) => pack(`packages/${name}`, destination)),
    );
    directory = await install(tarballs);
    await absent(directory, ["@updf/jpeg", "@updf/fonts", "@updf/text", "fontkit", "fflate", "pako"]);
    await typeConsumer(directory, ["png-template.ts"], false, false);
    await typeConsumer(directory, ["png-template.ts"], true, false);
    const result = await execute(
      directory,
      `
      import assert from 'node:assert/strict'; import { createRequire } from 'node:module';
      import { render } from '@updf/core'; import { preparePng, png, pngProvider } from '@updf/png';
      import { prepareFlowPng, flowPngRow } from '@updf/png/alpha';
      const require = createRequire(import.meta.url); const cjs = require('@updf/png');
      assert.equal(cjs.preparePng, preparePng); assert.equal(cjs.pngProvider, pngProvider);
      const image = await cjs.preparePng(new Uint8Array(${JSON.stringify([...fixture()])}));
      const doc = {version:1,pages:[{width:100,height:100,children:[png('image',{x:10,y:20,width:60,height:40})]}]};
      const options = {resources:{image},providers:[pngProvider()]};
      const pdf = render(doc, options); assert.deepEqual(require('@updf/core').render(doc, options), pdf);
      const alpha = require('@updf/png/alpha');
      assert.equal(alpha.prepareFlowPng, prepareFlowPng);
      const flow = await alpha.prepareFlowPng(new Uint8Array(${JSON.stringify([...fixture()])}));
      assert.deepEqual(flowPngRow(flow, 1), {first:1,end:2});
      assert.deepEqual(render(doc, {...options,resources:{image:flow}}), pdf);
      assert.ok(Buffer.from(pdf).toString('latin1').includes('/SMask ')); console.log('packed PNG passed');
    `,
    );
    assert.match(result, /packed PNG passed/u);
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
    await rm(destination, { recursive: true, force: true });
  }
});
