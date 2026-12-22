import { mediaOf, contentOf, units, type Density, type Slide } from "./deck";
import { blocks, escapeAll, escapeText, tokenize, type Asset } from "./render";

const figure = (src: string | undefined, asset: Asset) => {
  const url = src && asset(src);
  return url ? `<figure><img src="${escapeAll(url)}" alt=""></figure>` : "<figure></figure>";
};
const fit = (cls: string, inner: string) => `<div class="fit ${cls}"><div class="inner">${inner}</div></div>`;

/** 一頁投影片的 HTML。預覽、放映與日後的 HTML 匯出共用同一份輸出。 */
export function slideHtml(s: Slide, asset: Asset): string {
  const title = s.title ? `<h2>${escapeText(s.title)}</h2>` : "";
  const md = contentOf(s);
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

export const slideClass = (s: Slide) => `slide l-${s.layout} a-${s.align} v-${s.valign}`;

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
