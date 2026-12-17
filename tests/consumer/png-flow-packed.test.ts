import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { test } from "node:test";
import { installedGraph } from "../../scripts/consumer/graphs.js";
import { dualProof } from "../../scripts/consumer/dual.js";
import { execute, install, pack } from "../../scripts/consumer/install.js";
import { fixture } from "../../packages/png/test/helpers.js";
import { typeConsumer } from "../../scripts/consumer/types.js";

test("selected PNG float tarballs share ESM/CJS identities without path projection", async () => {
  const destination = await mkdtemp("/tmp/opencode/updf-flow-png-");
  let directory: string | undefined;
  try {
    const packages = ["layout-boxes", "core", "png", "fonts", "text", "layout"];
    directory = await install(await Promise.all(packages.map((name) => pack(`packages/${name}`, destination))));
    await dualProof(directory, packages);
    for (const bundler of [false, true]) await typeConsumer(directory, ["text-flow-png.tsx"], bundler, false);
    const graph = await installedGraph(directory, "@updf/layout/text-flow-png");
    assert.ok(graph.includes("@updf/png/dist/alpha.js"));
    assert.ok(!graph.some((path) => /text-flow-path|occupied-band|@updf\/geometry/u.test(path)));
    await execute(
      directory,
      `
      import assert from 'node:assert/strict'; import { createRequire } from 'node:module';
      import { render } from '@updf/core'; import { h } from '@updf/core/vdom';
      import { Document, Flow, Paragraph, layout } from '@updf/layout';
      import { floatable } from '@updf/layout/text-flow';
      import { Image } from '@updf/layout/text-flow-png';
      import { createHelvetica, fontRuntime, fontProvider } from '@updf/fonts';
      import { createTextService } from '@updf/text'; import { pngProvider } from '@updf/png';
      const require = createRequire(import.meta.url);
      const api = require('@updf/layout/text-flow-png');
      assert.equal(api.Image, Image);
      const image = await require('@updf/png/alpha').prepareFlowPng(new Uint8Array(${JSON.stringify([...fixture()])}));
      const runtime = fontRuntime();
      const options = { resources:{image, Helvetica:createHelvetica()}, providers:[fontProvider(runtime),pngProvider()],
        text:createTextService({runtime,defaultFont:'Helvetica'}) };
      const doc = h(Document,{children:h(Flow,{pageSize:{width:100,height:100},
        margins:{top:10,left:10,bottom:10,right:10},children:[
        h(floatable(Image),{resource:'image',width:40,height:40}),h(Paragraph,{children:'a'})]})});
      const result = layout(doc,options,require('@updf/layout/text-flow').textFlow({ visuals: [api.Image] }));
      assert.match(Buffer.from(render(result.document,options)).toString('latin1'), /\\/SMask /);
    `,
    );
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
    await rm(destination, { recursive: true, force: true });
  }
});
