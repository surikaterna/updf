/** @jsxRuntime automatic */
/** @jsxImportSource @updf/core */
import { Block, Document, Flow, layout } from "@updf/layout";
export function run(height: number) {
  return layout(
    <Document>
      <Flow margins={{ top: 8, left: 8, right: 8, bottom: 8 }} pageSize={{ width: 240, height: 160 }}>
        <Block style={{ height, backgroundColor: [0, 0, 1] }}>{null}</Block>
      </Flow>
    </Document>,
  );
}
