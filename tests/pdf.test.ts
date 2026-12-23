import { readFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, test } from "vitest";
import { readPdf, structure, type Line, type Page } from "../src/transfer/pdf";

const line = (text: string, y: number, o: Partial<Line> = {}): Line => ({ text, x: 72, end: 520, y, size: 11, bold: false, ...o });
const page = (lines: Line[], pictures: Page<string>["pictures"] = []): Page<string> => ({ width: 595, height: 842, lines, pictures });

test("rebuilds paragraphs across lines, pages and columns", () => {
  const items = structure([
    page(
      [
        line("期刊名稱 1", 810),
        line("研究標題", 760, { size: 20, end: 200 }),
        line("第一段的開頭，這一行寫滿", 700),
        line("第二行接續 hyphen-", 686),
        line("ated word 結束。", 672, { end: 200 }),
        line("另一段落在這裡開始並且寫滿了整行", 652),
        line("一直寫到頁尾還沒有寫完", 638),
        line("1", 30, { x: 290, end: 296 }),
      ],
      [{ image: "圖", top: 690, full: false }],
    ),
    page([
      line("期刊名稱 2", 810),
      line("所以在下一頁繼續。", 760, { end: 200 }),
      line("小標題", 730, { bold: true, end: 110 }),
      line("• 甲", 700, { end: 100 }),
      line("• 乙", 686, { end: 100 }),
      line("2", 30, { x: 290, end: 296 }),
    ]),
    page([line("期刊名稱 3", 810), line("尾聲。", 760, { end: 100 }), line("3", 30, { x: 290, end: 296 })]),
  ]);
  expect(items).toEqual([
    { kind: "heading", level: 1, text: "研究標題" },
    { kind: "paragraph", text: "第一段的開頭，這一行寫滿第二行接續 hyphenated word 結束。" },
    { kind: "image", image: "圖" },
    { kind: "paragraph", text: "另一段落在這裡開始並且寫滿了整行一直寫到頁尾還沒有寫完所以在下一頁繼續。" },
    { kind: "heading", level: 2, text: "小標題" },
    { kind: "item", text: "甲" },
    { kind: "item", text: "乙" },
    { kind: "paragraph", text: "尾聲。" },
  ]);
});

const sample = process.env.PDF_SAMPLE;
test.skipIf(!sample)("real file", async () => {
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(readFileSync(sample!)),
    fontExtraProperties: true,
    cMapUrl: "node_modules/pdfjs-dist/cmaps/",
    wasmUrl: "node_modules/pdfjs-dist/wasm/",
  }).promise;
  const r = await readPdf(doc, pdfjs.OPS as never, async (raw) => `${raw.width}x${raw.height}`);
  console.log(r.warnings.join("\n"));
  for (const i of r.items) console.log(i.kind === "image" ? `[圖 ${i.base64}]` : `${i.kind}${i.kind === "heading" ? i.level : ""}: ${i.text}`);
});
