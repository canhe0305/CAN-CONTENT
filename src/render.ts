import { lexer, type Token, type Tokens } from "marked";

/** 圖片路徑 → 可顯示網址；null 代表不載入 */
export type Asset = (href: string) => string | null;

const escapeAll = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** 內文保留合法實體（&amp; 等），其餘全部轉義 */
const escapeText = (s: string) => escapeAll(s).replace(/&amp;(#\d{1,7}|#x[\da-f]{1,6}|\w{2,31});/gi, "&$1;");

export const tokenize = (md: string): Token[] => lexer(md, { gfm: true }).filter((t) => t.type !== "space");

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
          return src ? `<img src="${escapeAll(src)}" alt="${alt}">` : `<span class="no-image">${alt || "圖片"}</span>`;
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
export function blocks(tokens: Token[], asset: Asset): string {
  return tokens
    .map((t): string => {
      switch (t.type) {
        case "space":
        case "def":
        case "checkbox":
          return "";
        case "heading":
          return `<h${t.depth}>${inline(t.tokens, asset)}</h${t.depth}>`;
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

export const renderMarkdown = (md: string, asset: Asset) => blocks(tokenize(md), asset);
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
