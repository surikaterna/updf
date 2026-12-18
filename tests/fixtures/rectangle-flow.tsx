/** @jsxRuntime automatic */
/** @jsxImportSource @updf/core */
import { render } from "@updf/core";
import { h } from "@updf/core/vdom";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { Block, Document, Flow, layout, PageBreak, Paragraph, Span } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { createTextService } from "@updf/text";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};
const Left = floatable(Block);
const install = textFlow();

export function rectangle(mode: "positive" | "missing" | "short" = "positive") {
  const result = layout(
    <Document>
      <Flow
        pageSize={{ width: 140, height: mode === "short" ? 34 : 92 }}
        margins={{ top: 8, right: 8, bottom: 8, left: 8 }}
      >
        {mode !== "short" && (
          <Block key="before" style={{ height: 54 }}>
            {null}
          </Block>
        )}
        <Left key="visual" style={{ width: 68, height: 32, backgroundColor: [0, 0, 1] }}>
          <Paragraph>Mark</Paragraph>
        </Left>
        <Paragraph key="first" style={{ fontSize: 10, lineHeight: 1.2 }} whiteSpace="preserve">
          <Span style={{ color: [0.65, 0, 0], backgroundColor: [1, 0.9, 0.8] }}>
            {
              "One  two three four five six seven eight\nNine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen."
            }
          </Span>
        </Paragraph>
        <Paragraph key="second">A second paragraph stays in order.</Paragraph>
        {h(PageBreak, {}, "break")}
        <Paragraph key="after">Downstream.</Paragraph>
      </Flow>
    </Document>,
    options,
    mode === "missing" ? undefined : install,
  );
  return { ...result, bytes: render(result.document, options) };
}
