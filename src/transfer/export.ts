import type PptxGenJS from "pptxgenjs";
import type { Analysis, Png } from "../shared/api";
import { pageFor, slugOf, type Slide } from "../slides/deck";
import docCss from "./export.css?inline";
import { ink, kindsCss, paint, toSpans, type Look, type Style } from "../shared/ink";
import { escapeAll, langOf, renderMarkdown, type Asset } from "../shared/render";
import { applyLooks, fitDensity, slideClass, slideColors, slideHtml } from "../slides/slide";
import slideCss from "../slides/slide.css?inline";
import { say } from "../shared/language";

/** 內鏈找不到目標時降級為純文字，並計數以便告知用戶 */
export type Report = { broken: number };

// ── 圖片 ─────────────────────────────────────────────────

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => no(new Error(say.imageLoadFailed));
    i.src = src;
  });

/** 先空跑一次渲染收集用到的圖片，再一次載入為 data URI */
async function inlineImages(render: (asset: Asset) => void, asset: Asset): Promise<Map<string, string>> {
  const used = new Set<string>();
  render((h) => (used.add(h), null));
  const out = new Map<string, string>();
  await Promise.all(
    [...used].map(async (href) => {
      const url = asset(href);
      if (!url) return;
      const r = await fetch(url);
      if (!r.ok) return;
      const blob = await r.blob();
      const data = await new Promise<string>((ok, no) => {
        const f = new FileReader();
        f.onload = () => ok(f.result as string);
        f.onerror = () => no(f.error);
        f.readAsDataURL(blob);
      });
      out.set(href, data);
    }),
  );
  return out;
}

const MAX_PIXELS_WIDE = 2400;

/** 轉成 PNG。向量圖以顯示尺寸的兩倍柵格化 */
function toPng(img: HTMLImageElement, width: number, height: number): string {
  const scale = Math.min(2, MAX_PIXELS_WIDE / width);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width * scale));
  c.height = Math.max(1, Math.round(height * scale));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}

// ── 投影片：離螢幕排好版，三種匯出共用 ─────────────────────

async function withDeck<T>(
  slides: Slide[],
  analysis: Analysis,
  asset: Asset,
  { marks }: Style,
  use: (pages: HTMLElement[], report: Report) => T | Promise<T>,
): Promise<T> {
  const images = await inlineImages((a) => slides.forEach((s) => slideHtml(s, a)), asset);
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-20000px;top:0;width:1280px";
  host.setAttribute("aria-hidden", "true");
  document.body.append(host);
  try {
    const report = { broken: 0 };
    const known = new Set(slides.map((s) => s.id));
    const pages = slides.map((s) => {
      const el = document.createElement("section");
      el.className = slideClass(s);
      el.id = s.id;
      el.style.cssText = slideColors(s);
      el.innerHTML = slideHtml(s, (h) => images.get(h) ?? null, marks);
      for (const a of el.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
        const page = pageFor(slugOf(a.getAttribute("href")!), analysis);
        if (page && known.has(page)) a.setAttribute("href", `#${page}`);
        else {
          a.replaceWith(...a.childNodes);
          report.broken++;
        }
      }
      applyLooks(el, s);
      host.append(el);
      return el;
    });
    await Promise.all([...host.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    await document.fonts.ready;
    pages.forEach((el, i) => fitDensity(el, slides[i].density));
    return await use(pages, report);
  } finally {
    host.remove();
  }
}

const page = (title: string, lang: string, css: string, body: string, bodyClass: string) =>
  `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeAll(title)}</title><style>${css}</style></head>
<body class="${bodyClass}">${body}</body></html>
`;

const PLAYER_CSS = `
html,body.deck{margin:0;height:100%;background:#000;overflow:hidden}
.deck .slide{position:absolute;left:50%;top:50%;transform-origin:0 0;visibility:hidden}
.deck .slide.on{visibility:visible}`;
/** 放映器：鍵盤、點擊與 #頁面 皆可翻頁，連結不觸發翻頁 */
const PLAYER_JS = `
const s=[...document.querySelectorAll(".slide")];let n=0;
const size=()=>{const k=Math.min(innerWidth/1280,innerHeight/720);for(const e of s)e.style.transform="scale("+k+") translate(-50%,-50%)"};
const show=(i,push=true)=>{n=Math.max(0,Math.min(s.length-1,i));s.forEach((e,j)=>e.classList.toggle("on",j===n));if(push)history.replaceState(null,"","#"+s[n].id)};
const jump=()=>{const i=s.findIndex(e=>"#"+e.id===location.hash);show(i<0?0:i,false)};
addEventListener("resize",size);addEventListener("hashchange",jump);
addEventListener("keydown",e=>{if(["ArrowRight","ArrowDown","PageDown"," ","Enter"].includes(e.key))show(n+1);else if(["ArrowLeft","ArrowUp","PageUp","Backspace"].includes(e.key))show(n-1);else if(e.key==="Home")show(0);else if(e.key==="End")show(s.length-1);else return;e.preventDefault()});
addEventListener("click",e=>{const a=e.target.closest("a");if(!a)return show(n+1);if(!a.getAttribute("href").startsWith("#")){e.preventDefault();open(a.href,"_blank","noopener")}});
size();jump();`;
const PRINT_CSS = `
@page{size:960pt 540pt;margin:0}
html,body.sheets{margin:0;padding:0;background:#fff}
.sheets .slide{break-after:page;break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheets .slide:last-child{break-after:auto}`;

export const deckHtml = (title: string, slides: Slide[], analysis: Analysis, asset: Asset, style: Style, print = false) =>
  withDeck(slides, analysis, asset, style, (pages, report) => {
    const body = pages.map((p) => p.outerHTML).join("\n");
    const lang = langOf(body);
    const html = print
      ? page(title, lang, slideCss + PRINT_CSS, body, "sheets")
      : page(title, lang, slideCss + PLAYER_CSS, `${body}<script>${PLAYER_JS}</script>`, "deck");
    return { html, report };
  });

// ── 正文 ─────────────────────────────────────────────────

/** 去掉外部工具可能加上的 front matter；索引的第一塊就是正文起點 */
const bodyOf = (text: string, a: Analysis) =>
  /^---\r?\n/.test(text) && a.blocks[0]?.start_line > 1 ? text.split("\n").slice(a.blocks[0].start_line - 1).join("\n") : text;

/** WebKit 列印不理會 break-after: avoid；把標題和緊接的內容包在一起，避免標題落單在頁尾 */
function keepHeadings(root: DocumentFragment) {
  for (const h of [...root.children].filter((e) => /^H[1-6]$/.test(e.tagName)).reverse()) {
    const next = h.nextElementSibling;
    if (!next) continue;
    const box = document.createElement("div");
    box.className = "keep";
    h.before(box);
    box.append(h, next);
  }
}

/** 帶上顏色記號的正文，與每個記號的樣子 */
export function inked(text: string, style: Style): { text: string; looks: Look[] } {
  const { spans } = toSpans(text, style.marks);
  return { text: ink(text, spans), looks: spans.map(({ color, size }) => ({ color, size })) };
}

export async function docHtml(name: string, text: string, analysis: Analysis, asset: Asset, style: Style, print = false) {
  const { text: colored, looks } = inked(text, style);
  const md = bodyOf(text, analysis);
  const images = await inlineImages((a) => renderMarkdown(md, a), asset);
  const headings = analysis.blocks.flatMap((b) => b.heading ?? []);
  const slugs = headings.map((h) => h.slug);
  // 系統的 PDF 引擎不認得非 ASCII 的錨點，紙本版改用編號
  const ids = print ? slugs.map((_, i) => `h${i}`) : slugs;
  const el = document.createElement("template");
  el.innerHTML = paint(renderMarkdown(bodyOf(colored, analysis), (h) => images.get(h) ?? null, ids), looks);
  const report = { broken: 0 };
  for (const a of el.content.querySelectorAll('a[href^="#"]')) {
    const slug = slugOf(a.getAttribute("href")!);
    const at = slugs.indexOf(slug);
    if (at >= 0) {
      a.setAttribute("href", `#${ids[at]}`);
      continue;
    }
    a.replaceWith(...a.childNodes);
    report.broken++;
  }
  if (print) keepHeadings(el.content);
  const title = headings.find((h) => h.level === 1)?.text ?? name;
  return { html: page(title, langOf(md), docCss + kindsCss(style), `<main>${el.innerHTML}</main>`, print ? "doc print" : "doc"), report };
}

export async function docImages(text: string, analysis: Analysis, asset: Asset): Promise<Record<string, Png>> {
  const images = await inlineImages((a) => renderMarkdown(bodyOf(text, analysis), a), asset);
  const out: Record<string, Png> = {};
  for (const [href, data] of images) {
    const img = await loadImage(data).catch(() => null);
    if (!img) continue;
    const width = img.naturalWidth || 600;
    const height = img.naturalHeight || 400;
    out[href] = { base64: toPng(img, width, height).split(",")[1], width, height };
  }
  return out;
}

// ── PPTX：直接量測排好版的畫面，座標與預覽一致 ───────────────

const IN = 1 / 96;
const PT = 0.75;
const FONT = "Microsoft YaHei";
const MONO = "Consolas";
type Run = PptxGenJS.TextProps;
type Para = { el: Element; runs: Run[]; options: PptxGenJS.TextPropsOptions; rect: DOMRect };

const hex = (css: string) => {
  const [r, g, b] = css.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("").toUpperCase();
};

/** 收集一個段落的行內文字；遇到巢狀列表等區塊就停下，交由外層處理 */
function runsOf(node: Node, order: Map<string, number>, stop: (e: Element) => boolean): Run[] {
  const out: Run[] = [];
  const walk = (n: Node, link?: PptxGenJS.HyperlinkProps) => {
    if (n instanceof Text) {
      const css = getComputedStyle(n.parentElement!);
      const pre = css.whiteSpace.startsWith("pre");
      const parts = pre ? n.data.replace(/\n$/, "").split("\n") : [n.data.replace(/\s+/g, " ")];
      parts.forEach((text, i) => {
        if (i > 0) out.push({ text: "", options: { breakLine: true } });
        if (!text) return;
        out.push({
          text,
          options: {
            bold: Number(css.fontWeight) >= 600,
            italic: css.fontStyle === "italic",
            strike: n.parentElement!.closest("del") ? "sngStrike" : undefined,
            fontSize: parseFloat(css.fontSize) * PT,
            fontFace: n.parentElement!.closest("code") ? MONO : FONT,
            color: hex(css.color),
            hyperlink: link,
          },
        });
      });
      return;
    }
    if (!(n instanceof Element) || (n !== node && stop(n)) || n.tagName === "IMG") return;
    if (n.tagName === "BR") return void out.push({ text: "", options: { breakLine: true } });
    const href = n.tagName === "A" ? n.getAttribute("href")! : null;
    const next = href ? (href.startsWith("#") ? { slide: order.get(href.slice(1))! } : { url: href }) : link;
    n.childNodes.forEach((c) => walk(c, next));
  };
  walk(node);
  return out;
}
const BLOCKS = new Set(["UL", "OL", "P", "PRE", "TABLE", "BLOCKQUOTE", "HR", "FIGURE", "H1", "H2", "H3", "H4", "H5", "H6", "DIV"]);
const isBlock = (e: Element) => BLOCKS.has(e.tagName);

class SlideWriter {
  private origin: DOMRect;
  private group: Para[] = [];

  constructor(
    private out: PptxGenJS.Slide,
    private el: HTMLElement,
    private order: Map<string, number>,
    private pptx: PptxGenJS,
    private lang: string,
  ) {
    this.origin = el.getBoundingClientRect();
  }

  private box(r: DOMRect) {
    return { x: (r.left - this.origin.left) * IN, y: (r.top - this.origin.top) * IN, w: r.width * IN, h: r.height * IN };
  }

  write() {
    for (const cell of this.el.querySelectorAll(".cell")) {
      this.out.addShape(this.pptx.ShapeType.roundRect, {
        ...this.box(cell.getBoundingClientRect()), fill: { color: hex(getComputedStyle(cell).backgroundColor) }, rectRadius: 10 * IN,
      });
    }
    this.children(this.el, 0);
    this.flush();
  }

  private children(parent: Element, level: number) {
    for (const c of parent.children) this.block(c, level);
  }

  private block(e: Element, level: number) {
    switch (e.tagName) {
      case "UL":
      case "OL":
        this.list(e as HTMLOListElement, level);
        break;
      case "TABLE":
        this.flush();
        this.table(e as HTMLTableElement);
        break;
      case "PRE": {
        this.flush();
        const css = getComputedStyle(e);
        const rect = e.getBoundingClientRect();
        this.out.addShape(this.pptx.ShapeType.roundRect, { ...this.box(rect), fill: { color: hex(css.backgroundColor) }, rectRadius: 8 * IN });
        const code = e.firstElementChild!;
        this.push(code, runsOf(code, this.order, () => false), {}, css);
        this.flush();
        break;
      }
      case "BLOCKQUOTE": {
        this.flush();
        const r = e.getBoundingClientRect();
        this.out.addShape(this.pptx.ShapeType.rect, { ...this.box(new DOMRect(r.left, r.top, 4, r.height)), fill: { color: "D9D5CA" } });
        this.children(e, level);
        this.flush();
        break;
      }
      case "HR": {
        this.flush();
        const r = e.getBoundingClientRect();
        this.out.addShape(this.pptx.ShapeType.rect, { ...this.box(new DOMRect(r.left, r.top, r.width, 2)), fill: { color: "D9D5CA" } });
        break;
      }
      case "FIGURE":
      case "IMG":
        this.images(e);
        break;
      case "DIV":
        // 每個 .fit 是獨立文字框，不與鄰欄合併
        if (e.classList.contains("fit")) this.flush();
        this.children(e, level);
        if (e.classList.contains("fit")) this.flush();
        break;
      default:
        this.push(e, runsOf(e, this.order, (x) => isBlock(x)));
        this.images(e);
    }
  }

  private list(list: HTMLOListElement, level: number) {
    const ordered = list.tagName === "OL";
    [...list.children].forEach((li, i) => {
      const css = getComputedStyle(li);
      const task = li.classList.contains("has-task");
      const first = li.firstElementChild;
      const lead = first?.tagName === "P" ? first : li;
      const indent = parseFloat(css.fontSize) * 1.25 * PT;
      this.push(li, runsOf(lead, this.order, (x) => isBlock(x)), {
        indentLevel: level,
        bullet: task ? false : ordered ? { type: "number", numberStartAt: (list.start || 1) + i, indent } : { indent },
      }, css, list);
      for (const c of li.children) {
        if (c === lead) this.images(c);
        else if (isBlock(c) || c.tagName === "IMG") this.block(c, level + 1);
      }
    });
  }

  /** 連續文字段落合成一個文字框，段距取實際間隔 */
  private push(el: Element, runs: Run[], extra: PptxGenJS.TextPropsOptions = {}, css = getComputedStyle(el), frame: Element = el) {
    if (!runs.some((r) => r.text)) return;
    const own = el.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    // 巢狀列表包含在父項的矩形內，用第一個子區塊的頂端截斷
    const inner = el.tagName === "LI" ? [...el.children].find((c, i) => i > 0 && isBlock(c)) ?? (el.firstElementChild?.tagName !== "P" ? [...el.children].find(isBlock) : undefined) : undefined;
    const bottom = inner ? inner.getBoundingClientRect().top : own.bottom;
    const prev = this.group.at(-1);
    this.group.push({
      el,
      runs,
      rect: new DOMRect(f.left, own.top, f.width, bottom - own.top),
      options: {
        align: css.textAlign === "center" ? "center" : ["right", "end"].includes(css.textAlign) ? "right" : "left",
        lineSpacing: parseFloat(css.lineHeight) * PT,
        paraSpaceBefore: prev ? Math.max(0, own.top - prev.rect.bottom) * PT : 0,
        ...extra,
      },
    });
  }

  private flush() {
    const g = this.group;
    this.group = [];
    if (!g.length) return;
    const left = Math.min(...g.map((p) => p.rect.left));
    const right = Math.max(...g.map((p) => p.rect.right));
    const top = g[0].rect.top;
    const text = g.flatMap((p) =>
      p.runs.map((r, i) => ({
        text: r.text,
        options: { ...p.options, ...r.options, ...(i === p.runs.length - 1 ? { breakLine: true } : {}) },
      })),
    );
    this.out.addText(text as Run[], {
      ...this.box(new DOMRect(left, top, right - left + 6, g.at(-1)!.rect.bottom - top)),
      margin: 0, valign: "top", fit: "none", wrap: true, isTextBox: true, fontFace: FONT, lang: this.lang,
    });
  }

  private images(e: Element) {
    const list = e.tagName === "IMG" ? [e] : [...e.querySelectorAll("img")];
    if (!list.length) return;
    this.flush();
    for (const i of list as HTMLImageElement[]) {
      const r = i.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // object-fit: contain 的留白不算在圖內，按自然比例自行計算
      const ratio = (i.naturalWidth || r.width) / (i.naturalHeight || r.height);
      const w = Math.min(r.width, r.height * ratio);
      const h = w / ratio;
      const rect = new DOMRect(r.left + (r.width - w) / 2, r.top + (r.height - h) / 2, w, h);
      const raster = /^data:image\/(png|jpeg|gif)/.test(i.src);
      this.out.addImage({ data: raster ? i.src : toPng(i, w, h), ...this.box(rect), altText: i.alt });
    }
  }

  private table(t: HTMLTableElement) {
    const rows = [...t.rows];
    this.out.addTable(
      rows.map((tr, row) =>
        [...tr.cells].map((c) => {
          const css = getComputedStyle(c);
          const head = c.tagName === "TH";
          return {
            text: runsOf(c, this.order, () => false),
            options: {
              align: css.textAlign === "center" ? "center" : ["right", "end"].includes(css.textAlign) ? "right" : "left",
              valign: "top",
              fontSize: parseFloat(css.fontSize) * PT,
              margin: [8 * PT, 14 * PT, 8 * PT, 14 * PT],
              border: { type: "none" },
              // 與畫面一致：以底色分行，不畫線
              ...(!head && row % 2 === 1 && { fill: { color: hex(getComputedStyle(tr).backgroundColor) } }),
            },
          } as PptxGenJS.TableCell;
        }),
      ),
      {
        ...this.box(t.getBoundingClientRect()),
        colW: [...rows[0].cells].map((c) => c.getBoundingClientRect().width * IN),
        rowH: rows.map((r) => r.getBoundingClientRect().height * IN),
        fontFace: FONT,
      },
    );
  }
}

/**
 * 修正 PptxGenJS 4 的結構錯誤：宣告了不存在的母版、同一段落重複輸出 pPr、notesMasterIdLst 順序不對，
 * 以及備註母版與投影片母版共用主題檔。最後一項格式檢查器查不出來，但 PowerPoint 會要求修復檔案。
 */
export async function repair(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(bytes);
  const edit = async (name: string, fix: (xml: string) => string) => {
    const f = zip.file(name);
    if (f) zip.file(name, fix(await f.async("string")));
  };
  const theme = zip.file("ppt/theme/theme1.xml");
  if (theme) zip.file("ppt/theme/theme2.xml", await theme.async("string"));
  await edit("ppt/notesMasters/_rels/notesMaster1.xml.rels", (x) => x.replace("theme1.xml", "theme2.xml"));
  await edit("[Content_Types].xml", (x) =>
    x
      .replace(/<Override [^>]*?PartName="\/([^"]+)"[^>]*?\/>/g, (m, part) => (zip.file(part) ? m : ""))
      .replace(
        "</Types>",
        '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>',
      ),
  );
  await edit("ppt/presentation.xml", (x) => {
    const notes = /<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>/.exec(x)?.[0];
    return notes ? x.replace(notes, "").replace("</p:sldMasterIdLst>", `</p:sldMasterIdLst>${notes}`) : x;
  });
  for (const name of Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    await edit(name, (x) =>
      x.replace(/(<a:p>)?<a:pPr\b(?:[^>]*\/>|[\s\S]*?<\/a:pPr>)/g, (m, start) => (start ? m : "")),
    );
  }
  // 目錄項目不屬於 OOXML 套件
  for (const [name, f] of Object.entries(zip.files)) if (f.dir) delete zip.files[name];
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

export async function deckPptx(title: string, slides: Slide[], analysis: Analysis, asset: Asset, style: Style) {
  const { default: Pptx } = await import("pptxgenjs");
  return withDeck(slides, analysis, asset, style, async (pages, report) => {
    const pptx = new Pptx();
    pptx.defineLayout({ name: "CAN_16x9", width: 1280 * IN, height: 7.5 });
    pptx.layout = "CAN_16x9";
    pptx.title = title;
    pptx.theme = { headFontFace: FONT, bodyFontFace: FONT };
    const lang = langOf(pages.map((p) => p.textContent).join("")) === "zh-Hant" ? "zh-TW" : "zh-CN";
    const order = new Map(slides.map((s, i) => [s.id, i + 1]));
    pages.forEach((el, i) => {
      const out = pptx.addSlide();
      if (slides[i].background) out.background = { color: slides[i].background!.slice(1) };
      new SlideWriter(out, el, order, pptx, lang).write();
      if (slides[i].notes) out.addNotes(slides[i].notes);
    });
    const bytes = await repair((await pptx.write({ outputType: "uint8array" })) as Uint8Array);
    return { bytes, report };
  });
}
