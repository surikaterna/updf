/** @jsxRuntime automatic */
/** @jsxImportSource @updf/core */
import { render } from "@updf/core";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { ellipse } from "@updf/geometry";
import { Document, Flow, layout, Paragraph, Span } from "@updf/layout";
import { floatable, textFlow } from "@updf/layout/text-flow";
import { Path } from "@updf/layout/text-flow-path";
import { createTextService } from "@updf/text";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};
const FloatPath = floatable(Path);
export function cubicFlow(side: "left" | "right") {
  const result = layout(
    <Document>
      <Flow pageSize={{ width: 160, height: 150 }} margins={{ top: 10.3, right: 8.2, left: 8.1, bottom: 9.6 }}>
        <FloatPath key="visual" side={side} commands={ellipse(36, 32, 36, 32)} paint={{ fill: [0, 0, 1] }} />
        <Paragraph key="story" style={{ fontSize: 10, lineHeight: 1.2 }} whiteSpace="preserve">
          <Span style={{ color: [1, 0, 0] }}>
            {
              "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty."
            }
          </Span>
        </Paragraph>
        <Paragraph key="tail">End of report.</Paragraph>
      </Flow>
    </Document>,
    options,
    textFlow({ visuals: [Path] }),
  );
  return { ...result, bytes: render(result.document, options) };
}
