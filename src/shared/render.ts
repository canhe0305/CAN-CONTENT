import { Lexer, Marked, type Token, type Tokens } from "marked";
import { say } from "./language";
import { loose } from "./loose";

/** 圖片路徑 → 可顯示網址；null 代表不載入 */
export type Asset = (href: string) => string | null;

const escapeAll = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** 內文保留合法實體（&amp; 等），其餘全部轉義 */
const escapeText = (s: string) => escapeAll(s).replace(/&amp;(#\d{1,7}|#x[\da-f]{1,6}|\w{2,31});/gi, "&$1;");

const pair = (src: string, before: string) => {
  const line = src.split("\n", 1)[0];
  // 前一個字也要看得到，才知道兩邊緊不緊
  const p = loose(before + line).find((x) => x.from === before.length);
  return p && { mark: p.mark, raw: line.slice(0, p.to - before.length) };
};
/** 標準的 Markdown，加上中文緊貼標點的粗體、斜體與刪除線 */
const parser = new Marked({
  gfm: true,
  tokenizer: {
    emStrong(src, _masked, before = "") {
      const p = pair(src, before.slice(-1));
      if (!p || p.mark === "~~") return false;
      const text = p.raw.slice(p.mark.length, -p.mark.length);
      return { type: p.mark === "*" ? "em" : "strong", raw: p.raw, text, tokens: this.lexer.inlineTokens(text) } as Tokens.Strong;
    },
    del(src) {
      const p = pair(src, "");
      if (!p || p.mark !== "~~") return false;
      const text = p.raw.slice(2, -2);
      return { type: "del", raw: p.raw, text, tokens: this.lexer.inlineTokens(text) };
    },
  },
});
export const tokenize = (md: string): Token[] => parser.lexer(md).filter((t) => t.type !== "space");

function inline(tokens: Token[] | undefined, asset: Asset): string {
  return (tokens ?? [])
    .map((t): string => {
      switch (t.type) {
        case "strong":
        case "em":
        case "del":
          return `<${t.type}>${inline((t as Tokens.Strong).tokens, asset)}</${t.type}>`;
        case "codespan":
          return `<code>${escapeAll(t.text)}</code>`;
        case "br":
          return "<br>";
        case "checkbox":
          return "";
        case "link": {
          const text = inline((t as Tokens.Link).tokens, asset);
          return /^(https?:\/\/|mailto:|#)/i.test(t.href) ? `<a href="${escapeAll(t.href)}">${text}</a>` : text;
        }
        case "image": {
          const src = asset(t.href);
          const alt = escapeAll(t.text);
          return src ? `<img src="${escapeAll(src)}" alt="${alt}" decoding="async">` : `<span class="no-image">${alt || say.image}</span>`;
        }
        default: {
          const inner = (t as Tokens.Text).tokens;
          return inner ? inline(inner, asset) : escapeText((t as Tokens.Text).text ?? t.raw);
        }
      }
    })
    .join("");
}

/** Markdown token → HTML。原始 HTML 一律以文字呈現，不執行。 */
export function blocks(tokens: Token[], asset: Asset, slugs?: string[]): string {
  let heading = 0;
  return tokens
    .map((t): string => {
      switch (t.type) {
        case "space":
        case "def":
        case "checkbox":
          return "";
        case "heading":
        {
          const id = slugs?.[heading++];
          return `<h${t.depth}${id ? ` id="${escapeAll(id)}"` : ""}>${inline(t.tokens, asset)}</h${t.depth}>`;
        }
        case "paragraph":
          return `<p>${inline(t.tokens, asset)}</p>`;
        case "hr":
          return "<hr>";
        case "code":
          return `<pre><code>${escapeAll(t.text)}</code></pre>`;
        case "blockquote":
          return `<blockquote>${blocks(t.tokens ?? [], asset)}</blockquote>`;
        case "list": {
          const list = t as Tokens.List;
          const tag = list.ordered ? "ol" : "ul";
          const start = list.ordered && list.start !== 1 ? ` start="${Number(list.start)}"` : "";
          const items = list.items.map((i) => {
            const box = i.task ? `<span class="task">${i.checked ? "☑" : "☐"}</span> ` : "";
            return `<li${i.task ? ' class="has-task"' : ""}>${box}${blocks(i.tokens, asset)}</li>`;
          });
          return `<${tag}${start}>${items.join("")}</${tag}>`;
        }
        case "table": {
          const table = t as Tokens.Table;
          const row = (cells: Tokens.TableCell[], tag: string) =>
            `<tr>${cells
              .map((c) => `<${tag}${c.align ? ` style="text-align:${c.align}"` : ""}>${inline(c.tokens, asset)}</${tag}>`)
              .join("")}</tr>`;
          return `<table><thead>${row(table.header, "th")}</thead><tbody>${table.rows
            .map((r) => row(r, "td"))
            .join("")}</tbody></table>`;
        }
        default:
          return inline([t], asset);
      }
    })
    .join("");
}

/** slugs 依序對應頂層標題，由 Rust 索引提供 */
export const renderMarkdown = (md: string, asset: Asset, slugs?: string[]) => blocks(tokenize(md), asset, slugs);
/** 只有一行的內容，例如表格的一格；開頭的 # 或 - 就只是字 */
export const renderInline = (md: string, asset: Asset) => inline(new Lexer(parser.defaults).inlineTokens(md), asset);
export { escapeAll, escapeText };

/** 去掉所有標記的純文字，用於清單摘要 */
export function plainText(md: string): string {
  const walk = (t: Token): string => {
    const x = t as Tokens.Generic;
    if (x.type === "table") return [x.header, ...x.rows].flat().map((c: Tokens.TableCell) => c.tokens.map(walk).join("")).join("  ");
    if (x.type === "list") return x.items.map((i: Tokens.ListItem) => i.tokens.map(walk).join("")).join("  ");
    if (x.type === "checkbox") return "";
    return x.tokens ? x.tokens.map(walk).join("") : (x.text ?? "");
  };
  return tokenize(md).map(walk).join(" ").trim();
}

const HANT = new Set("這個來為說時會對與們學國後開關經過還發沒應數據內實現點問題長東車門見讓從當將裡總樣電話書寫議論計設");
const HANS = new Set("这个来为说时会对与们学国后开关经过还发没应数据内实现点问题长东车门见让从当将里总样电话书写议论计设");

/** 系統字型依語言決定標點位置與字形；以繁簡獨有字的多寡判斷 */
export function langOf(text: string): "zh-Hant" | "zh-Hans" {
  let score = 0;
  for (const c of text) {
    const [t, s] = [HANT.has(c), HANS.has(c)];
    if (t !== s) score += t ? 1 : -1;
  }
  return score > 0 ? "zh-Hant" : "zh-Hans";
}

/** 一份文件叫什麼：正文裡第一行有字的內容。檔名不可信，只在沒有內容時才用 */
export function titleOf(md: string): string {
  // Obsidian 的屬性不是內容，「date: …」不能當成名字
  const body = md.slice(0, 6000).replace(/^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, "");
  for (const block of body.split(/\n\s*\n/)) {
    const line = plainText(block.replace(/!\[[^\]]*\]\([^)]*\)/g, "")).split("\n").map((l) => l.trim()).find(Boolean);
    if (line) return line.replace(/\s+/g, " ").slice(0, 80);
  }
  return "";
}
