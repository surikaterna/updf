import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fontsProof } from "./consumer/fonts.js";
import { installedGraph } from "./consumer/graphs.js";
import { dualProof } from "./consumer/dual.js";
import { absent, execute, install, pack, root } from "./consumer/install.js";
import { kernelProof } from "./consumer/kernel.js";
import { jpegProof } from "./consumer/jpeg.js";
import { ordinaryBundles } from "./consumer/ordinary-bundles.js";
import { selectedProof } from "./consumer/selected-proof.js";
import { svgPeerProof } from "./consumer/svg-layout.js";
import { coreRuntime, fontkitRuntime, geometryRuntime, svgRuntime } from "./consumer/runtime.js";
import { allTypes, coreTypes, typeConsumer } from "./consumer/types.js";
import { smokeFixture } from "./migration/legacy-smoke-fixture.js";

async function flowProof(directory: string, layout: readonly string[]): Promise<void> {
  await selectedProof(directory, false);

  const rectangles = await installedGraph(directory, "@updf/layout/text-flow");
  const paths = await installedGraph(directory, "@updf/layout/text-flow-path");
  await absent(directory, ["@updf/png"]);
  for (const graph of [layout, rectangles, paths])
    assert.ok(!graph.some((path) => /@updf\/png\/|png-band|text-flow-png/u.test(path)));
  for (const file of ["text-flow-path", "occupied-band", "path-placement"]) {
    const module = `@updf/layout/dist/${file}.js`;
    assert.ok(paths.includes(module));
    assert.ok(!rectangles.includes(module) && !layout.includes(module));
  }
  await execute(
    directory,
    `
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const png = '@updf/layout/text-flow-png';
await assert.rejects(import(png), /Cannot find module '@updf\\/png\\/alpha'/);
assert.throws(() => createRequire(import.meta.url)(png), /Cannot find module '@updf\\/png\\/alpha'/);
const entry = '@updf/layout/text-flow-path';
const shared = '@updf/layout/text-flow';
const require = createRequire(import.meta.url);
for(const [api, {Path}] of [[await import(shared), await import(entry)], [require(shared), require(entry)]]) {
  assert.ok(Object.isFrozen(Path));
  assert.equal(typeof api.floatable(Path), 'function');
  assert.ok(Object.isFrozen(api.textFlow({ visuals: [Path] })));
}`,
  );
}

async function coreProof(directory: string, graphs: Record<string, readonly string[]>): Promise<void> {
  await execute(directory, coreRuntime);
  await typeConsumer(directory, ["runtime-template.ts"]);
  await typeConsumer(directory, ["runtime-template.ts"], true);
  for (const entry of [
    "@updf/core",
    "@updf/core/resources",
    "@updf/core/pdf",
    "@updf/core/painting",
    "@updf/core/vdom",
    "@updf/core/jsx-runtime",
    "@updf/core/jsx-dev-runtime",
  ]) {
    graphs[entry] = await installedGraph(directory, entry);
  }
}

const packs = await mkdtemp("/tmp/opencode/updf-tarballs-");
const directories: string[] = [];
const graphs: Record<string, readonly string[]> = {};
try {
  const tarballs = new Map<string, string>();
  for (const name of [
    "assets",
    "layout-boxes",
    "core",
    "jpeg",
    "png",
    "fonts",
    "text",
    "layout",
    "tables",
    "geometry",
    "svg",
    "fontkit",
    "legacy",
  ])
    tarballs.set(name, await pack(`packages/${name}`, packs));
  tarballs.set("cmr", await pack("apps/cmr", packs));
  for (const names of [
    ["core", "layout-boxes", "fonts", "text", "layout", "png"],
    ["layout-boxes"],
    ["layout-boxes", "core"],
    ["layout-boxes", "core", "jpeg"],
    ["layout-boxes", "core", "jpeg", "fonts", "text"],
    ["layout-boxes", "core", "text"],
    ["layout-boxes", "core", "fonts", "text", "cmr"],
    ["core", "layout-boxes", "fonts", "text", "layout"],
    ["core", "layout-boxes", "fonts", "text", "layout", "tables"],
    ["layout-boxes", "core", "geometry"],
    ["layout-boxes", "core", "fonts", "text", "geometry", "svg", "cmr"],
    ["layout-boxes", "core", "geometry", "svg"],
    ["layout-boxes", "core", "geometry", "svg", "text", "layout", "tables"],
    ["layout-boxes", "core", "fonts", "text", "assets", "fontkit"],
    ["legacy"],
  ]) {
    const paths = names.map((name) => {
      const path = tarballs.get(name);
      assert.ok(path);
      return path;
    });
    const directory = await install(paths);
    directories.push(directory);
    await absent(directory, ["fontkit", "react", "react-dom"]);
    await absent(
      directory,
      ["assets", "layout-boxes", "jpeg", "fonts", "text", "layout", "tables", "geometry", "svg", "fontkit", "legacy"]
        .filter((name) => !names.includes(name))
        .map((name) => `@updf/${name}`),
    );
    if (names.includes("png")) {
      await selectedProof(directory, true);
      await dualProof(directory, names);
      continue;
    }
    if (names.includes("core")) await coreProof(directory, graphs);
    if (names.includes("jpeg")) {
      await jpegProof(directory, names.includes("fonts"));
      graphs.jpeg = await installedGraph(directory, "@updf/jpeg");
      await typeConsumer(directory, ["jpeg-template.tsx"]);
      await typeConsumer(directory, ["jpeg-template.tsx"], true);
    }
    if (names.includes("text")) graphs.text = await installedGraph(directory, "@updf/text");
    if (names.includes("text") && !names.includes("fonts")) {
      await typeConsumer(directory, ["host-metrics-template.ts"]);
      await typeConsumer(directory, ["host-metrics-template.ts"], true);
    }
    if (names.includes("fonts")) {
      await fontsProof(directory);
      graphs.fonts = await installedGraph(directory, "@updf/fonts");
      await typeConsumer(directory, ["measurement-template.tsx", "fonts-template.ts"]);
      await typeConsumer(directory, ["measurement-template.tsx", "fonts-template.ts"], true);
    }
    if (names.length === 1 && names.includes("layout-boxes")) graphs.kernel = await kernelProof(directory);
    if (names.includes("layout") && !names.includes("tables")) await ordinaryBundles(directory);
    if (names.includes("layout") && names.includes("fonts")) {
      await typeConsumer(directory, [
        "content-template.tsx",
        "mixed-template.tsx",
        "text-style-template.tsx",
        "rows-template.tsx",
        "auto-margin-template.tsx",
        "native-visuals-template.tsx",
      ]);
      await typeConsumer(
        directory,
        [
          "content-template.tsx",
          "mixed-template.tsx",
          "text-style-template.tsx",
          "rows-template.tsx",
          "auto-margin-template.tsx",
          "native-visuals-template.tsx",
        ],
        true,
      );
      await typeConsumer(directory, ["flow-template.tsx", "page-break-template.tsx"]);
      await typeConsumer(directory, ["flow-template.tsx", "page-break-template.tsx"], true);
      graphs.layout = await installedGraph(directory, "@updf/layout");
      await flowProof(directory, graphs.layout);
      await execute(
        directory,
        `
        import assert from 'node:assert/strict';
        const layout = await import('@updf/layout');
        const { createHelvetica, fontRuntime } = await import('@updf/fonts');
        const { createTextService } = await import('@updf/text');
        const options = { resources: { Helvetica: createHelvetica() }, text: createTextService({runtime: fontRuntime(), defaultFont: 'Helvetica'}) };
        assert.deepEqual(layout.pt(16), { unit: 'pt', value: 16 });
        assert.ok(Object.isFrozen(layout.pt(16)));
        assert.ok(Math.abs(layout.measure(layout.paragraph({ style: { fontSize: 12, lineHeight: 1.2 }, children: 'A' }), { width: 200 }, options).size.height - 14.4) < 1e-12);
        for (const key of ['align', 'lineHeight', 'defaultStyle'])
          assert.throws(() => layout.paragraph({ [key]: 16 }));
        for (const name of ['layoutFlow', 'layoutFlowUnknown']) assert.equal(name in layout, false);
        assert.equal('Document' in layout.Flow, false);
        for (const entry of ['@updf/layout/vdom', '@updf/layout/tables', '@updf/layout/tables/vdom'])
          await assert.rejects(import(entry), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
      `,
      );
      assert.ok(
        !graphs.layout.some((path) =>
          /^(?:@updf\/(?:tables|geometry|svg|fontkit)\/|react(?:-dom)?(?:\/|$))/u.test(path),
        ),
      );
    }
    if (names.includes("geometry")) {
      await execute(directory, geometryRuntime);
      graphs.geometry = await installedGraph(directory, "@updf/geometry");
      await typeConsumer(directory, ["geometry-template.ts"]);
      await typeConsumer(directory, ["geometry-template.ts"], true);
    }
    if (names.includes("tables") && names.includes("fonts")) {
      await typeConsumer(directory, ["tables-template.tsx"]);
      await typeConsumer(directory, ["tables-template.tsx"], true);
      await typeConsumer(directory, ["composable-tables-template.tsx"]);
      await typeConsumer(directory, ["composable-tables-template.tsx"], true);
      graphs.composableTables = await installedGraph(directory, "@updf/tables");
      assert.ok(graphs.composableTables.some((path) => /\/tables\/dist\/adapter\.js$/u.test(path)));
      assert.ok(!graphs.composableTables.some((path) => /\/layout\/dist\/tables\//u.test(path)));
    }
    if (names.includes("svg")) {
      await svgPeerProof(directory, names.includes("layout"));
      await execute(directory, svgRuntime);
      graphs.svg = await installedGraph(directory, "@updf/svg");
      graphs.tree = await installedGraph(directory, "@updf/svg/tree");
    }
    if (names.includes("cmr")) {
      const types = names.includes("svg") ? allTypes : coreTypes;
      await typeConsumer(directory, types);
      await typeConsumer(directory, types, true);
    }
    if (!names.includes("svg") && names.includes("cmr")) {
      await absent(directory, ["@updf/geometry", "@updf/svg", "@updf/fontkit", "@updf/legacy"]);
    }
    if (names.includes("fontkit")) {
      await assert.rejects(execute(directory, "await import('@updf/fontkit');"), /MODULE_NOT_FOUND/u);
      await assert.rejects(
        execute(
          directory,
          "import {createRequire} from 'node:module'; createRequire(import.meta.url)('@updf/fontkit');",
        ),
        /MODULE_NOT_FOUND/u,
      );
      await typeConsumer(directory, ["fontkit-template.ts"], false, false);
      await typeConsumer(directory, ["fontkit-template.ts"], true, false);
      execFileSync("npm", ["install", "fontkit@2.0.4", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund"], {
        cwd: directory,
        stdio: "pipe",
      });
      await writeFile(
        join(directory, "fixture.ttf"),
        await readFile(join(root, "tests/fixtures/fonts/LiberationSans-Regular.ttf")),
      );
      await execute(directory, fontkitRuntime);
      graphs.fontkit = await installedGraph(directory, "@updf/fontkit", true);
    }
    await dualProof(directory, names);
    if (names.includes("legacy")) {
      await writeFile(join(directory, "legacy.cjs"), smokeFixture("@updf/legacy", "@updf/legacy/lib"));
      const result: unknown = JSON.parse(
        execFileSync(process.execPath, ["legacy.cjs"], { cwd: directory, encoding: "utf8" }),
      );
      const baseline: { installed: unknown } = JSON.parse(
        await readFile(join(root, "docs/evidence/legacy-tarball-baseline.json"), "utf8"),
      );
      assert.deepEqual(result, baseline.installed);
    }
  }
  await mkdir(join(root, "artifacts"), { recursive: true });
  await writeFile(join(root, "artifacts/installed-graphs.json"), `${JSON.stringify(graphs, null, 2)}\n`);
  console.log(
    "Fifteen clean external tarball closures passed, including SVG without optional layout and SVG/layout/tables; NodeNext/Bundler declarations without source aliases.",
  );
} finally {
  for (const directory of directories) await rm(directory, { recursive: true, force: true });
  await rm(packs, { recursive: true, force: true });
}
