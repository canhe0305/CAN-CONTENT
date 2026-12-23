import { mediaOf, contentOf, pieces, units, type Density, type Slide } from "./deck";
import { dyer, paint, type Mark } from "../shared/ink";
import { blocks, escapeAll, escapeText, tokenize, type Asset } from "../shared/render";

const figure = (src: string | undefined, asset: Asset) => {
  const url = src && asset(src);
  return url ? `<figure><img src="${escapeAll(url)}" alt=""></figure>` : "<figure></figure>";
};
const fit = (cls: string, inner: string) => `<div class="fit ${cls}"><div class="inner">${inner}</div></div>`;

/** 一頁投影片的 HTML。預覽、放映與匯出共用同一份輸出。marks 是正文裡上過色的字，取到投影片上仍是那個顏色。 */
export function slideHtml(s: Slide, asset: Asset, marks: Mark[] = []): string {
  const { looks, dye } = dyer(marks);
  const html = layoutHtml({ ...s, title: dye(s.title) }, dye(contentOf(s)), asset);
  return paint(html, looks);
}

function layoutHtml(s: Slide, md: string, asset: Asset): string {
  const title = s.title ? `<h2>${escapeText(s.title)}</h2>` : "";
  const body = () => blocks(tokenize(md), asset);
  switch (s.layout) {
    case "cover":
      return fit("whole", `${s.title ? `<h1>${escapeText(s.title)}</h1>` : ""}${body()}`);
    case "quote": {
      // 引用塊本身就是整頁內容，外層的引用框線多餘
      const inner = tokenize(md).flatMap((t) => (t.type === "blockquote" ? (t.tokens ?? []) : [t]));
      const cite = s.title ? `<cite>${escapeText(s.title)}</cite>` : "";
      return fit("whole", `<div class="big">${blocks(inner, asset)}</div>${cite}`);
    }
    case "split":
      return `${title}<div class="cols">${fit("left", body())}${figure(mediaOf(s)[0], asset)}</div>`;
    case "grid": {
      const media = mediaOf(s).slice(0, 4);
      const cells = units(md).map((u) => u.tokens);
      // 超過四塊的內容併入最後一格，寧可觸發溢出告警也不悄悄丟掉
      if (cells.length > 4) cells.push(cells.splice(3).flat());
      const n = Math.max(2, cells.length, media.length);
      const html = Array.from({ length: n }, (_, i) =>
        `<div class="cell">${media[i] ? figure(media[i], asset) : ""}${
          cells[i] || !media[i] ? fit("", blocks(cells[i] ?? [], asset)) : ""
        }</div>`,
      );
      return `${title}<div class="cells n${n}">${html.join("")}</div>`;
    }
    default:
      return `${title}${fit("body", body())}`;
  }
}

/** 每一塊內容在畫面上的元素：t 是標題，m 是圖片，數字是內容的第幾塊 */
export function elements(root: Element, s: Slide): [string, Element][] {
  const out: [string, Element][] = [];
  const title = root.querySelector(s.layout === "quote" ? "cite" : s.layout === "cover" ? "h1" : ":scope > h2");
  if (s.title && title) out.push(["t", title]);
  if (s.layout === "split" || s.layout === "grid") {
    const shown = [...root.querySelectorAll("figure")].filter((f) => f.querySelector("img"));
    if (shown.length === mediaOf(s).length) shown.forEach((f, i) => out.push([`m${i}`, f.querySelector("img")!]));
  }
  const count = pieces(contentOf(s)).length;
  let list: Element[];
  if (s.layout === "grid") list = [...root.querySelectorAll(".cell .fit .inner")].filter((e) => e.childElementCount);
  else {
    const body = root.querySelector(s.layout === "quote" ? ".big" : ".inner");
    list = [...(body?.children ?? [])].filter((e) => e !== title);
    if (list.length === 1 && /^[UO]L$/.test(list[0].tagName)) list = [...list[0].children];
    // 一段引用含有好幾段文字時，整體是一塊
    if (count === 1 && list.length > 1) list = [body!];
  }
  if (list.length === count) list.forEach((e, i) => out.push([String(i), e]));
  return out;
}

/** 投影時最小的字號；再小後排就看不見了 */
export const MIN_PT = 18;

/** 個別文字塊的字號與顏色。設在元素上而不是包一層，行距與 PowerPoint 匯出才會跟著 */
export function applyLooks(root: HTMLElement, s: Slide) {
  for (const [key, e] of elements(root, s) as [string, HTMLElement][]) {
    if (key[0] === "m") continue;
    const l = key === "t" ? s.looks?.title : s.looks?.body?.[Number(key)];
    e.style.color = l?.color ?? "";
    e.style.fontSize = l?.size ? `${l.size / 0.75}px` : "";
    e.classList.toggle("own-color", !!l?.color);
    e.classList.toggle("own-size", !!l?.size);
  }
}

export const slideClass = (s: Slide) => `slide l-${s.layout} a-${s.align} v-${s.valign}`;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: string, b: string, k: number) => {
  const [x, y] = [rgb(a), rgb(b)];
  return `rgb(${x.map((v, i) => Math.round(v * k + y[i] * (1 - k))).join(", ")})`;
};

/** 自選的文字色與底色；區塊底色、次要文字與連結跟著一起調，深底上才看得清 */
export function slideColors({ color, background }: Slide): string {
  if (!color && !background) return "";
  const bg = background ?? "#ffffff";
  const [r, g, b] = rgb(bg);
  const fg = color ?? (r * 0.3 + g * 0.59 + b * 0.11 < 140 ? "#f5f4ef" : "#1d1e1a");
  return `color:${fg};background:${bg};--soft:${mix(fg, bg, 0.07)};--mute:${mix(fg, bg, 0.72)}${background ? `;--link:${fg}` : ""}`;
}

/**
 * 有界降級：L → M → S，取第一個放得下的檔位；S（正文 18pt）仍放不下就停在 S 並回報溢出。
 * 量測的是未縮放的邏輯像素，不受 transform 影響。
 */
export function fitDensity(el: HTMLElement, density: Density): { density: "L" | "M" | "S"; overflow: boolean } {
  const levels = density === "auto" ? (["L", "M", "S"] as const) : ([density] as const);
  const spills = () =>
    el.scrollHeight > el.clientHeight + 2 ||
    [...el.querySelectorAll<HTMLElement>(".fit")].some(
      (b) => b.scrollHeight > b.clientHeight + 2 || b.scrollWidth > b.clientWidth + 2,
    );
  for (const d of levels) {
    el.dataset.density = d;
    if (!spills()) return { density: d, overflow: false };
  }
  return { density: levels.at(-1)!, overflow: true };
}
