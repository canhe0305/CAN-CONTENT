import { remember } from "../plugin";

export const ENGINES = {
  bing: ["Bing", "https://www.bing.com/search?q="],
  google: ["Google", "https://www.google.com/search?q="],
  baidu: ["Baidu", "https://www.baidu.com/s?wd="],
  duck: ["DuckDuckGo", "https://duckduckgo.com/?q="],
} as const;
export type Engine = keyof typeof ENGINES;

/** 上次看的那一頁，和搜尋用哪一家 */
export const kept = remember<{ url: string; engine: Engine }>("browser", { url: "", engine: "bing" }, (k) => k.engine in ENGINES && typeof k.url === "string");

/** 打進去的字要去哪裡：像網址就是網址，其餘拿去搜尋 */
export function whereTo(typed: string, engine: Engine): string | null {
  const text = typed.trim();
  if (!text) return null;
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?([/?#]\S*)?$/i.test(text)) return `http://${text}`;
  if (/^[^\s/?#@:]+\.\p{L}[\p{L}\d-]+(:\d+)?([/?#]\S*)?$/u.test(text)) return `https://${text}`;
  return ENGINES[engine][1] + encodeURIComponent(text);
}
