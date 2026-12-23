import JSZip from "jszip";
import Pptx from "pptxgenjs";
import { expect, test, vi } from "vitest";

vi.mock("../src/shared/api", () => ({ api: {} }));
const { repair } = await import("../src/transfer/export");

test("repaired package is structurally sound for PowerPoint", async () => {
  const p = new Pptx();
  const s = p.addSlide();
  s.addText([{ text: "a", options: { align: "left" } }, { text: "b", options: { align: "left", bold: true } }], { x: 1, y: 1, w: 3, h: 1 });
  s.addNotes("n");
  p.addSlide().addText("two", { x: 1, y: 1, w: 3, h: 1 });
  const zip = await JSZip.loadAsync(await repair((await p.write({ outputType: "uint8array" })) as Uint8Array));
  const read = (n: string) => zip.file(n)!.async("string");
  for (const [, part] of (await read("[Content_Types].xml")).matchAll(/PartName="\/([^"]+)"/g)) {
    expect(zip.file(part), part).not.toBeNull();
  }
  expect(await read("ppt/notesMasters/_rels/notesMaster1.xml.rels")).toContain("theme2.xml");
  expect(await read("ppt/slides/slide1.xml")).not.toMatch(/<\/a:r><a:pPr/);
  const order = await read("ppt/presentation.xml");
  expect(order.indexOf("notesMasterIdLst")).toBeLessThan(order.indexOf("sldIdLst"));
  expect(Object.values(zip.files).some((f) => f.dir)).toBe(false);
});
