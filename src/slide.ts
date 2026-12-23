import { mediaOf, contentOf, units, type Density, type Slide } from "./deck";
import { dyer, paint, type Mark } from "./ink";
import { blocks, escapeAll, escapeText, tokenize, type Asset } from "./render";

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
