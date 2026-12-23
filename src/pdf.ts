import type { Noise } from "./api";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

export type PdfItem =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "item"; text: string }
  | { kind: "image"; base64: string };
export type PdfResult = { items: PdfItem[]; warnings: string[]; noise?: Noise };

/** 頁面上的一行字；y 向上遞增，與 PDF 座標一致 */
export type Line = { text: string; x: number; end: number; y: number; size: number; bold: boolean };
export type Picture<T> = { image: T; top: number; full: boolean };
export type Page<T> = { width: number; height: number; lines: Line[]; pictures: Picture<T>[] };

const CJK = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const BULLET = /^\s*(?:[•●▪■◦○‣∙]\s*|[·–☐]\s+)/;
const NUMBER = /^\s*(\d{1,2}[.)、]|[(（]\d{1,2}[)）])\s/;
const STOP = /[。．.！!？?：:；;」』”"）)]$/;

/** 有些字型把常用漢字對應到部首區，看起來一樣，卻搜尋不到 */
const tidy = (s: string) => s.replace(/[\u2e80-\u2fd5]/g, (c) => c.normalize("NFKC")).replace(/[\u0000-\u001f\u00ad]/g, "");

function join(a: string, b: string) {
  if (/[a-z]-$/i.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  return CJK.test(a.at(-1) ?? "") && CJK.test(b[0] ?? "") ? a + b : `${a} ${b}`;
}

const median = (n: number[]) => n.sort((a, b) => a - b)[n.length >> 1] ?? 0;

/** 出現在許多頁的頂端或底端、只差頁碼的文字，就是頁首頁尾 */
function withoutFurniture<T>(pages: Page<T>[]): Line[][] {
  const edge = (p: Page<T>, l: Line) => l.y > p.height * 0.91 || l.y < p.height * 0.09;
  const key = (l: Line) => l.text.replace(/\d+/g, "#").replace(/\s+/g, "");
  const seen = new Map<string, number>();
  for (const p of pages)
    for (const k of new Set(p.lines.filter((l) => edge(p, l)).map(key))) seen.set(k, (seen.get(k) ?? 0) + 1);
  const often = Math.max(2, pages.length * 0.3);
  return pages.map((p) =>
    p.lines.filter((l) => !(edge(p, l) && (/^[-–\s]*(#|[ivxlc]+)[-–\s]*$/i.test(key(l)) || seen.get(key(l))! >= often))),
  );
}

/** 由字號、行距與縮排還原標題、段落與列表。行的順序沿用 PDF 內的順序，雙欄排版因此不會左右交錯。 */
export function structure<T>(pages: Page<T>[]): ({ kind: "image"; image: T } | Exclude<PdfItem, { kind: "image" }>)[] {
  const kept = withoutFurniture(pages);
  const all = kept.flat();
  const weight = new Map<number, number>();
  for (const l of all) weight.set(Math.round(l.size * 2) / 2, (weight.get(Math.round(l.size * 2) / 2) ?? 0) + l.text.length);
  const body = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12;
  const big = (l: Line) => l.size >= body * 1.12;
  // 層級依出現順序推算：字號變小就往下一層，變大就退回上層，因此不會跳級
  const outline: number[] = [];
  const level = (size: number) => {
    while (outline.length && outline.at(-1)! <= size + 0.5) outline.pop();
    outline.push(size);
    return Math.min(6, outline.length);
  };
  const leading = median(
    kept.flatMap((lines) => lines.slice(1).map((l, i) => lines[i].y - l.y)).filter((d) => d > body * 0.8 && d < body * 3),
  );

  const out: ReturnType<typeof structure<T>> = [];
  let open: { kind: "heading" | "paragraph" | "item"; text: string; last: Line; first: Line; right: number; page: number; lines: number } | null = null;
  let waiting: T[] = [];
  const close = () => {
    if (open?.text.trim()) {
      const text = open.text.replace(/\s+/g, " ").trim();
      // 與內文同字號、獨立成行的粗體短句，通常是小標題
      const minor = open.kind === "paragraph" && open.first.bold && open.lines === 1 && text.length <= 60 && !STOP.test(text);
      if (open.kind === "heading" && text.length <= 160)
        out.push({ kind: "heading", level: level(open.first.size), text });
      else if (minor) out.push({ kind: "heading", level: level(body), text });
      else out.push({ kind: open.kind === "item" ? "item" : "paragraph", text });
    }
    open = null;
    out.push(...waiting.map((image) => ({ kind: "image" as const, image })));
    waiting = [];
  };

  pages.forEach((page, n) => {
    const lines = kept[n];
    const pictures = [...page.pictures].sort((a, b) => b.top - a.top);
    // 圖片跟在它上方最後一行之後；若正好在段落中間，等段落結束再放
    const after = pictures.map((p) => lines.findLastIndex((l) => l.y >= p.top));
    pictures.forEach((p, i) => after[i] < 0 && waiting.push(p.image));
    if (waiting.length && !open) close();
    lines.forEach((l, i) => {
      const column = lines.filter((o) => Math.abs(o.x - l.x) < body * 3 && !big(o));
      const right = Math.max(l.end, ...column.map((o) => o.end));
      const kind = BULLET.test(l.text) ? "item" : big(l) ? "heading" : "paragraph";
      const gap = open && open.page === n ? open.last.y - l.y : null;
      const sameSize = open && Math.abs(open.last.size - l.size) < body * 0.12;
      const short = open && open.last.end < open.right - Math.max(body * 2.5, (open.right - open.last.x) * 0.12);
      const continues =
        open &&
        sameSize &&
        kind !== "item" &&
        !NUMBER.test(l.text) &&
        (kind === "heading" || open.kind !== "heading") &&
        (kind === "heading"
          ? gap !== null && gap > 0 && gap < l.size * 1.9
          : gap !== null && gap > 0
            ? gap < leading * 1.35 && !short && !(open.kind === "paragraph" && l.x > open.last.x + body * 1.2) && !(open.first.bold && !l.bold && open.lines === 1)
            : !short && !STOP.test(open.text)); // 換欄或換頁：上一行寫滿且句子沒完才接下去
      if (open && continues) {
        open.text = join(open.text.trimEnd(), l.text.trimStart());
        open.last = l;
        open.right = right;
        open.page = n;
        open.lines++;
      } else {
        close();
        open = { kind, text: l.text.replace(BULLET, ""), last: l, first: l, right, page: n, lines: 1 };
      }
      pictures.forEach((p, k) => after[k] === i && waiting.push(p.image));
    });
  });
  close();
  return out;
}

type TextItem = { str: string; transform: number[]; width: number; height: number; fontName: string; hasEOL: boolean };

export function toLines(items: TextItem[], bold: (font: string) => boolean): Line[] {
  const out: Line[] = [];
  let line: Line | null = null;
  for (const i of items) {
    const [a, b, , , x, y] = i.transform;
    // 直排或旋轉的文字多半是側邊戳記
    if (Math.abs(b) > Math.abs(a) * 0.1) continue;
    const str = tidy(i.str);
    const size = i.height || Math.abs(a);
    if (str.trim()) {
      if (line && Math.abs(line.y - y) < Math.max(size, line.size) * 0.5 && x > line.end - size) {
        if (x - line.end > size * 0.25 && !line.text.endsWith(" ") && !CJK.test(line.text.at(-1)! + str[0])) line.text += " ";
        line.text += str;
        line.end = Math.max(line.end, x + i.width);
        if (size > line.size) [line.size, line.y] = [size, y];
        line.bold &&= bold(i.fontName);
      } else {
        if (line) out.push(line);
        line = { text: str, x, end: x + i.width, y, size, bold: bold(i.fontName) };
      }
    } else if (line && str && !line.text.endsWith(" ")) line.text += " ";
    if (i.hasEOL && line) {
      out.push(line);
      line = null;
    }
  }
  if (line) out.push(line);
  return out.map((l) => ({ ...l, text: l.text.trimEnd() }));
}

type Matrix = number[];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

type Raw = { width: number; height: number; bitmap?: CanvasImageSource; data?: Uint8Array; kind?: number };

async function readPage(page: PDFPageProxy, OPS: Record<string, number>, shared: Set<string>) {
  const [content, ops] = [await page.getTextContent(), await page.getOperatorList()];
  const { width, height } = page.getViewport({ scale: 1 });
  const [left, bottom] = page.view;
  const font = (name: string): string => {
    try {
      return (page.commonObjs.get(name) as { name?: string } | null)?.name ?? "";
    } catch {
      return "";
    }
  };
  const lines = toLines(content.items as TextItem[], (f) => /bold|black|heavy|demi|medi$|-w[6-9]/i.test(font(f)));
  for (const l of lines) [l.x, l.end, l.y] = [l.x - left, l.end - left, l.y - bottom];

  const pictures: Picture<Raw>[] = [];
  let matrix: Matrix = [1, 0, 0, 1, -left, -bottom];
  const stack: Matrix[] = [];
  let paths = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const [fn, args] = [ops.fnArray[i], ops.argsArray[i]];
    if (fn === OPS.save) stack.push(matrix);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? matrix;
    else if (fn === OPS.transform) matrix = times(matrix, args as Matrix);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (args?.[0]) matrix = times(matrix, [...args[0]]);
    } else if (fn === OPS.constructPath) paths++;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const w = Math.hypot(matrix[0], matrix[1]);
      const h = Math.hypot(matrix[2], matrix[3]);
      if (w < 24 || h < 24) continue; // 圖示與分隔線
      let raw: Raw;
      if (typeof args[0] === "string") {
        const id = args[0];
        const common = id.startsWith("g_");
        if (common && shared.has(id)) continue; // 每頁重複的商標
        if (common) shared.add(id);
        raw = await new Promise<Raw>((done) => (common ? page.commonObjs : page.objs).get(id, done));
      } else raw = args[0];
      if (!raw || raw.width < 32 || raw.height < 32) continue;
      const top = Math.max(matrix[5], matrix[5] + matrix[3]);
      pictures.push({ image: raw, top, full: w * h > width * height * 0.8 });
    }
  }
  const fonts = [...new Set((content.items as TextItem[]).map((i) => i.fontName))].map(font);
  const math = fonts.some((f) => /cmmi|cmsy|cmex|math|mtmi|mtsy/i.test(f));
  return { width, height, lines, pictures, paths, math, fonts, text: content.items as TextItem[] };
}

/** 逐頁讀取。圖片怎麼編碼由呼叫端決定，因此可在瀏覽器外測試。 */
export async function readPdf(
  doc: PDFDocumentProxy,
  OPS: Record<string, number>,
  encode: (raw: Raw) => Promise<string | null>,
): Promise<PdfResult> {
  const shared = new Set<string>();
  const pages: Page<string>[] = [];
  const hits = { scanned: [] as number[], math: [] as number[], vector: [] as number[] };
  let lost = 0;
  const [names, sizes] = [new Set<string>(), new Set<number>()];
  const sample: Noise["sample"] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { paths, math, fonts, text, ...p } = await readPage(page, OPS, shared);
    for (const f of fonts) if (f) names.add(f.replace(/^[A-Z]{6}\+/, ""));
    for (const t of text) {
      if (!t.str?.trim()) continue;
      const m = t.transform.map((v) => +v.toFixed(2));
      sizes.add(Math.round(Math.hypot(m[2], m[3])));
      if (sample.length < 140) sample.push([`${m.join(" ")} Tm /${t.fontName} Tf `, false], [t.str + (t.hasEOL ? "\n" : " "), true]);
    }
    const hasText = p.lines.reduce((s, l) => s + l.text.length, 0) > 20;
    if (p.pictures.some((x) => x.full) || (!hasText && p.pictures.length)) hits.scanned.push(n);
    if (math) hits.math.push(n);
    if (paths > 150) hits.vector.push(n);
    // 掃描頁若已有辨識文字，就不再放整頁底圖
    const wanted = p.pictures.filter((x) => !(x.full && hasText));
    const pictures: Picture<string>[] = [];
    for (const x of wanted) {
      const image = await encode(x.image).catch(() => null);
      if (image) pictures.push({ ...x, image });
      else lost++;
    }
    pages.push({ ...p, pictures });
    page.cleanup();
  }
  const at = (n: number[]) => (n.length > 6 ? `${n.slice(0, 6).join("、")} 等 ${n.length} 頁` : `${n.join("、")} 頁`);
  const warnings = ["PDF 不記錄段落與表格，內容由版面推斷，請核對"];
  if (hits.scanned.length) warnings.push(`第 ${at(hits.scanned)}是掃描影像，文字可能不完整`);
  if (hits.math.length) warnings.push(`第 ${at(hits.math)}有公式，符號可能錯亂`);
  if (hits.vector.length) warnings.push(`第 ${at(hits.vector)}有向量圖，不會匯入`);
  if (lost) warnings.push(`${lost} 張圖片無法讀取，已略過`);
  const items = structure(pages).map((i) => (i.kind === "image" ? { kind: "image" as const, base64: i.image } : i));
  const kept = items.reduce((s, i) => s + (i.kind === "image" ? 0 : new TextEncoder().encode(i.text).length), 0);
  const images = items.filter((i) => i.kind === "image").length;
  return { items, warnings, noise: { total: 0, kept, images, fonts: [...names], sizes: sizes.size, colors: [], styles: 0, sample } };
}

async function toPng(raw: Raw): Promise<string | null> {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [raw.width, raw.height];
  const ctx = canvas.getContext("2d")!;
  if (raw.bitmap) ctx.drawImage(raw.bitmap, 0, 0);
  else if (raw.data) {
    const { width: w, height: h, data } = raw;
    const image = ctx.createImageData(w, h);
    // kind：1 為黑白位圖、2 為 RGB、3 為 RGBA
    for (let y = 0, p = 0; y < h; y++)
      for (let x = 0; x < w; x++, p += 4) {
        const at = y * w + x;
        if (raw.kind === 3) image.data.set(data.subarray(at * 4, at * 4 + 4), p);
        else {
          const bit = () => ((data[y * ((w + 7) >> 3) + (x >> 3)] >> (7 - (x & 7))) & 1) * 255;
          for (let c = 0; c < 3; c++) image.data[p + c] = raw.kind === 1 ? bit() : data[at * 3 + c];
          image.data[p + 3] = 255;
        }
      }
    ctx.putImageData(image, 0, 0);
  } else return null;
  return canvas.toDataURL("image/png").split(",")[1];
}

const extras = import.meta.glob<string>(
  ["/node_modules/pdfjs-dist/cmaps/*.bcmap", "/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm"],
  { query: "?url", import: "default", eager: true },
);
const files = new Map(Object.entries(extras).map(([path, url]) => [path.split("/").pop()!, url]));

/** 中日文字型對照表與影像解碼器隨 App 打包，全部離線讀取 */
class Files {
  async fetch({ filename }: { filename: string }) {
    const url = files.get(filename);
    if (!url) throw new Error(`缺少 ${filename}`);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

export async function parsePdf(data: ArrayBuffer): Promise<PdfResult> {
  const total = data.byteLength; // 之後會交給背景程序，這裡就讀不到了
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data, BinaryDataFactory: Files, useWorkerFetch: false, fontExtraProperties: true, cMapUrl: "cmaps/", wasmUrl: "wasm/" });
  try {
    const result = await readPdf(await task.promise, pdfjs.OPS, toPng);
    result.noise!.total = total;
    return result;
  } catch (e) {
    throw new Error(e instanceof Error && e.name === "PasswordException" ? "檔案有密碼保護" : `PDF 無法解析：${e instanceof Error ? e.message : e}`);
  } finally {
    void task.destroy();
  }
}
