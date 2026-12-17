import assert from "node:assert/strict";
import type { DocumentDefinition } from "@updf/core";

export const selections = ["block", "path", "image", "mixed"] as const;
export type Selection = (typeof selections)[number];
export const hasPath = (name: Selection) => name === "path" || name === "mixed";
export const hasImage = (name: Selection) => name === "image" || name === "mixed";

// 2x2 grayscale + alpha: opaque left cell above two opaque cells.
const mask = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAQAAADYv8WvAAAAEklEQVR4nGNg+M/AwMDwn+E/AAv+Av6gR2SsAAAAAElFTkSuQmCC";
const cubic = { type: "cubic", x1: 64, y1: 9, x2: 17, y2: 48, x: 0, y: 64 };
const story = "Start " + "one two three four five six seven eight nine ten. ".repeat(5) + "End";

// Generate distinct static import graphs, not runtime switches over a common barrel.
export function selectedSource(name: Selection, crossLoader = false) {
  const path = hasPath(name);
  const image = hasImage(name);
  const block = name === "block" || name === "mixed";
  return `
import { render } from '@updf/core';
import { h } from '@updf/core/vdom';
import { createHelvetica, fontProvider, fontRuntime } from '@updf/fonts';
import { createTextService } from '@updf/text';
import { Document, Flow, Paragraph, Span, layout, pt ${block ? ", Block" : ""} } from '@updf/layout';
import { floatable, textFlow } from '@updf/layout/text-flow';
${crossLoader ? "const { Path } = require('@updf/layout/text-flow-path');" : path ? "import { Path } from '@updf/layout/text-flow-path';" : ""}
${
  image
    ? `import { Image } from '@updf/layout/text-flow-png';
import { prepareFlowPng } from '@updf/png/alpha';
import { pngProvider } from '@updf/png';`
    : ""
}
export async function run() {
  const runtime = fontRuntime();
  ${image ? `const image = await prepareFlowPng(Uint8Array.from(atob('${mask}'), c => c.charCodeAt(0)));` : ""}
  const options = {
    resources: { Helvetica: createHelvetica() ${image ? ", image" : ""} },
    providers: [fontProvider(runtime) ${image ? ", pngProvider()" : ""}],
    text: createTextService({ runtime, defaultFont: 'Helvetica' }),
  };
  const markers = [
    ${block ? `h(floatable(Block), {style:{width:64,height:64},children:null}, 'block'),` : ""}
    ${path ? `h(floatable(Path), {commands:[{type:'move',x:0,y:0},{type:'line',x:64,y:0},${JSON.stringify(cubic)},{type:'close'}]}, 'path'),` : ""}
    ${image ? `h(floatable(Image), {resource:'image',width:64,height:64}, 'image'),` : ""}
  ];
  const children = markers.map((marker,i) => h(Flow, {
    pageSize:{width:148,height:130}, margins:{left:10,right:10,top:10,bottom:10},
    children:[marker,h(Paragraph,{whiteSpace:'preserve',style:{fontSize:10,lineHeight:pt(12)},
      children:h(Span,{style:{color:[1,0,0]},children:${JSON.stringify(story)}})},'story')]
  }, 'flow'+i));
  const { document } = layout(h(Document,{children}), options,
    textFlow({visuals:[${path ? "Path," : ""}${image ? "Image" : ""}]}));
  return {document, pdf:Array.from(render(document,options))};
}`;
}

export interface SelectedResult {
  document: DocumentDefinition;
  pdf: number[];
}

export function checkSelected(name: Selection, { document, pdf }: SelectedResult) {
  const bytes = Buffer.from(pdf).toString("latin1");
  assert.match(bytes, /^%PDF-/u);
  assert.equal(bytes.includes("/SMask "), hasImage(name));
  assert.equal(bytes.includes("64 9 17 48 0 64 c"), hasPath(name));
  const roles = name === "mixed" ? ["block", "path", "image"] : [name];
  const pages = document.pages.map((page) => page.children.filter((node) => node.type === "paintGroup"));
  assert.equal(pages.length, roles.length * 2);
  for (const [i, role] of roles.entries()) {
    const section = pages.slice(i * 2, i * 2 + 2);
    const visual = section[0]
      ?.flatMap((g) => g.children)
      .find((node) => node.type === "path" || node.type === "xObject");
    if (role === "path") {
      assert.ok(visual?.type === "path");
      assert.deepEqual(visual.commands[2], cubic);
    } else if (role === "image") {
      assert.ok(visual?.type === "xObject");
      assert.equal(visual.resource, "image");
    }
    const lines = section.map((groups) =>
      groups.flatMap((group) =>
        group.children.flatMap((node) =>
          node.type === "richText"
            ? [{ x: group.transform?.[4], text: node.paragraphs.flatMap((p) => p.runs.map((r) => r.text)).join("") }]
            : [],
        ),
      ),
    );
    assert.ok(lines.every((page) => page.length > 0));
    assert.equal(
      lines
        .flat()
        .map((line) => line.text)
        .join(""),
      story,
    );
    assert.equal(lines[1]?.[0]?.x, 10);
    const starts = lines[0]?.map((line) => line.x);
    assert.ok(starts);
    if (role === "image") assert.deepEqual(starts.slice(0, 4), [42, 42, 74, 74]);
    if (role === "block") assert.deepEqual(starts.slice(0, 4), [74, 74, 74, 74]);
    if (role === "path") assert.ok(new Set(starts.slice(0, 5)).size >= 3);
  }
}
