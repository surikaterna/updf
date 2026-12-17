import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { build, version } from "esbuild";

// Packed develop 244c0932c733accace68b7d8fb85cdc8f851d4e8, esbuild 0.28.2.
// Node 24.21.0 (CI) and 24.22.0 reproduce identical gzip sizes with
// zlib 1.3.2.1-motley-8002e91 and -285e94b respectively. Recheck both before rebasing.
const baseline = {
  box: {
    min: 163629,
    gzip: 52318,
    layout: 97050,
    source: "353f923d550d2913ebe7e7a5bd79bcd7496df111cd38fbe2ee8325e3131f56eb",
    output: "5182a27329d9a0d20acd01f77b4bf008f3194f11289398f7b71b0f6247cda67e",
  },
  rich: {
    min: 185363,
    gzip: 59795,
    layout: 97117,
    source: "32de462d4d6763a3d84c8e528547f39f6bd5c75c6cdd9e2536a8cc7f6245dd05",
    output: "d5ff2d1a2b80536c9e5619db1c6eee7af2d7b4a6b4494f1028c14802adcf4d51",
  },
  document: {
    min: 199100,
    gzip: 64465,
    source: "2fd954c66988f89186a06da61485f5ea0b80173307fdce9c60c1c036c89ea461",
    output: "16437c406795da5e12d3cbb1996b5dd5df41f73f81610205ebd649bd0e536947",
  },
};
type Fixture = keyof typeof baseline;

function fixture(file: string) {
  return readFile(new URL(`../../tests/fixtures/ordinary/${file}`, import.meta.url), "utf8");
}

function digest(value: string | Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}

// The ordinary graph needs flow-installation and wrap-selector, not the optional implementations.
const optional =
  /\/(?:flow-compiler|text-flow|rectangle-|band-|occupied-band|path-placement|png-|(?:internal-)?inline-(?:capture|continuation))/u;

export function ordinaryInput(graph: string, input: string): string {
  const path = input.replaceAll("\\", "/");
  assert.match(
    path,
    /^node_modules\/@updf\/(?:core|fonts|text|layout|layout-boxes)\/dist\/.+\.js$/u,
    `${graph}: ${path}`,
  );
  assert.doesNotMatch(path, /\/dist\/(?:node|cjs)\//u, `${graph}: native input ${path}`);
  assert.doesNotMatch(path, optional, `${graph}: optional input ${path}`);
  return path;
}

export function checkGrowth(metric: string, actual: number, develop: number) {
  const limit = develop + 1024;
  const report = `${metric}: ${actual} B (develop ${develop}, delta ${actual - develop}, limit ${limit})`;
  assert.ok(actual <= limit, report);
  console.log(report);
}

async function checkOutput(name: Fixture, bytes: Uint8Array) {
  // Execute the self-contained browser output, not the workspace's Node entry points.
  const app = await import(`data:text/javascript;base64,${Buffer.from(bytes).toString("base64")}`);
  let result: string | Uint8Array;
  if (name === "document") {
    const observations = (await fixture("observations.txt")).trim().replace(/\s+/gu, " ");
    result = app.pdf("Riverside Trail Inspection", observations);
  } else {
    result = JSON.stringify(app.run(name === "box" ? 24 : "This is a test. ".repeat(50)));
  }
  assert.equal(digest(result), baseline[name].output, `${name}: packed browser output changed`);
}

async function measure(directory: string, name: Fixture) {
  const sourcefile = `${name}.tsx`;
  const contents = (await fixture(sourcefile)).replaceAll("\r\n", "\n");
  const base = baseline[name];
  assert.equal(digest(contents), base.source, `${name}: changed benchmark fixture`);
  const { warnings, outputFiles, metafile } = await build({
    absWorkingDir: directory,
    stdin: { contents, sourcefile, loader: "tsx", resolveDir: directory },
    bundle: true,
    minify: true,
    platform: "browser",
    conditions: ["browser"],
    nodePaths: [],
    format: "esm",
    target: "es2022",
    metafile: true,
    write: false,
  });
  assert.deepEqual(warnings, []);
  const [file] = outputFiles;
  const [output] = Object.values(metafile.outputs);
  assert.ok(file && output && outputFiles.length === 1);
  assert.deepEqual(output.imports, []);
  for (const [path, input] of Object.entries(metafile.inputs)) {
    if (path !== sourcefile) ordinaryInput(`${name} visited`, path);
    assert.ok(input.format === undefined || input.format === "esm", path);
  }
  let layout = 0;
  for (const [path, { bytesInOutput }] of Object.entries(output.inputs)) {
    if (!bytesInOutput || path === sourcefile) continue;
    const id = ordinaryInput(`${name} retained`, path);
    if (id.startsWith("node_modules/@updf/layout/")) layout += bytesInOutput;
  }
  assert.ok(layout > 0, `${name}: missing retained Layout`);
  await checkOutput(name, file.contents);
  console.log(`${name} min: ${file.contents.length} B (develop ${base.min}, delta ${file.contents.length - base.min})`);
  checkGrowth(`${name} gzip9`, gzipSync(file.contents, { level: 9 }).length, base.gzip);
  if ("layout" in base) checkGrowth(`${name} Layout bytesInOutput`, layout, base.layout);
}

export async function ordinaryBundles(directory: string) {
  console.log(`Ordinary browser bundles: Node ${process.version}, zlib ${process.versions.zlib}, esbuild ${version}`);
  assert.equal(version, "0.28.2", "Reproduce develop baselines before changing esbuild");
  for (const name of ["box", "rich", "document"] as const) await measure(directory, name);
}
