import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { hasImage, hasPath, selectedSource, type Selection } from "./selected-fixture.js";

export function selectedInput(name: Selection, input: string) {
  const path = input.replaceAll("\\", "/");
  if (!hasImage(name)) assert.doesNotMatch(path, /@updf\/png\b|\/(?:text-flow-png|png-band)\b/u);
  if (!hasPath(name)) assert.doesNotMatch(path, /\/(?:text-flow-path|occupied-band)\b/u);
  if (name === "block") assert.doesNotMatch(path, /\/(?:band-geometry|path-placement)\b/u);
}

function checkGraph(name: Selection, paths: string[]) {
  for (const path of paths) {
    assert.match(
      path,
      /^node_modules\/@updf\/(?:core|fonts|text|layout|layout-boxes|png)\/dist\/(?!node\/|cjs\/).+\.js$/u,
    );
    selectedInput(name, path);
  }
  const required = ["text-flow", "flow-compiler", "rectangle-lines"];
  if (hasPath(name)) required.push("text-flow-path", "occupied-band");
  if (hasImage(name)) required.push("text-flow-png", "png-band", "png/dist/alpha");
  for (const file of required)
    assert.ok(
      paths.some((path) => path.endsWith(`/${file}.js`)),
      `${name}: missing ${file}`,
    );
}

export async function selectedBundle(directory: string, name: Selection, minify: boolean) {
  const attempts = new Set<string>();
  const { metafile, outputFiles, warnings } = await build({
    absWorkingDir: directory,
    stdin: { contents: selectedSource(name), resolveDir: directory, sourcefile: "selected.js" },
    bundle: true,
    minify,
    platform: "browser",
    conditions: ["browser"],
    nodePaths: [],
    target: "es2022",
    format: "iife",
    globalName: "selected",
    write: false,
    metafile: true,
    plugins: [
      {
        name: "resolution",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) => {
            attempts.add(path);
            return undefined;
          });
        },
      },
    ],
  });
  assert.deepEqual(warnings, []);
  assert.ok(attempts.has("@updf/layout/text-flow"));
  for (const path of attempts) selectedInput(name, path);
  const [file] = outputFiles;
  const [output] = Object.values(metafile.outputs);
  assert.ok(file && output && outputFiles.length === 1);
  assert.deepEqual(output.imports, []);
  checkGraph(
    name,
    Object.keys(metafile.inputs).filter((path) => path !== "selected.js"),
  );
  checkGraph(
    name,
    Object.keys(output.inputs).filter((path) => path !== "selected.js" && output.inputs[path]!.bytesInOutput > 0),
  );
  console.log(`${name} ${minify ? "min" : "raw"}: ${gzipSync(file.contents).length} gzip B`);
  return file.text;
}
