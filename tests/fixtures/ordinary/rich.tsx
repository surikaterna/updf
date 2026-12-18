/** @jsxRuntime automatic */
/** @jsxImportSource @updf/core */
import { Document, Flow, Paragraph, Span, layout, pt } from "@updf/layout";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { createTextService } from "@updf/text";
export function run(text: string) {
  const runtime = fontRuntime();
  return layout(
    <Document>
      <Flow margins={{ top: 8, left: 8, right: 8, bottom: 8 }} pageSize={{ width: 240, height: 160 }}>
        <Paragraph style={{ fontSize: 12, lineHeight: pt(17) }}>
          <Span style={{ color: [0, 0, 1] }}>Notes: </Span>
          {text}
        </Paragraph>
      </Flow>
    </Document>,
    {
      resources: { Helvetica: createHelvetica() },
      providers: [fontProvider(runtime)],
      text: createTextService({ runtime, defaultFont: "Helvetica" }),
    },
  );
}
