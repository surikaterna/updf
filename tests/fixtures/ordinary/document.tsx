/** @jsxRuntime automatic */
/** @jsxImportSource @updf/core */
import { render } from "@updf/core";
import { createHelvetica, fontProvider, fontRuntime } from "@updf/fonts";
import { Document, Flow, layout, Paragraph, Span } from "@updf/layout";
import { createTextService } from "@updf/text";

const runtime = fontRuntime();
const options = {
  resources: { Helvetica: createHelvetica() },
  providers: [fontProvider(runtime)],
  text: createTextService({ runtime, defaultFont: "Helvetica" }),
};

export function pdf(title: string, observations: string) {
  const result = layout(
    <Document>
      <Flow pageSize={{ width: 420, height: 595 }} margins={{ top: 36, right: 36, bottom: 36, left: 36 }}>
        <Paragraph style={{ fontSize: 20, color: [0.08, 0.18, 0.32], lineHeight: 1.25 }}>{title}</Paragraph>
        <Paragraph style={{ fontSize: 12, lineHeight: 1.25 }}>
          <Span style={{ fontSize: 16, color: [0.05, 0.26, 0.52], backgroundColor: [0.88, 0.94, 1] }}>
            Field briefing:
          </Span>{" "}
          {observations}{" "}
          <Span style={{ fontSize: 16, color: [0.4, 0.13, 0.07], backgroundColor: [1, 0.94, 0.88] }}>
            End of field briefing.
          </Span>
        </Paragraph>
      </Flow>
    </Document>,
    options,
  );
  return render(result.document, options);
}
