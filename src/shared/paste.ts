/** 從別處複製來的東西變成 Markdown；正文和 Daily 用同一套 */

const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BODY|CENTER|DD|DETAILS|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|UL)$/;
const SKIP = /^(STYLE|SCRIPT|HEAD|TITLE|META|LINK|NOSCRIPT|TEMPLATE|BUTTON|INPUT|SELECT|TEXTAREA|SVG|IFRAME)$/i;
export const web = (url: string | null) => (url && /^(https?:|mailto:)/i.test(url) ? url.replace(/[ ()<>]/g, encodeURIComponent).replace(/\(/g, "%28").replace(/\)/g, "%29") : null);
export const escape = (s: string) => s.replace(/[\\`*[\]<]/g, "\\$&").replace(/(^|\s)_|_(?=\s|$)/g, (m) => m.replace("_", "\\_"));
/** 行首會被當成標記的字 */
const lead = (s: string) => s.replace(/^(#{1,6}|[-+>])(?=\s)/, "\\$1").replace(/^(\d+)([.)])(?=\s)/, "$1\\$2");
const wrap = (s: string, mark: string) => s.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a, t, b) => (t ? a + mark + t + mark + b : a + b));

/** 網頁、Word 複製出來的 HTML 變成 Markdown。圖片交給 image 記下，回傳寫進正文的樣子。top 是最大能用到第幾級標題 */
export function toMarkdown(html: string, image: (src: string, alt: string) => string, top = 2): string {
  const inline = (n: Node): string => {
    if (n.nodeType === 3) return escape(n.textContent!.replace(/[\s\u00a0]+/g, " "));
    if (!(n instanceof Element) || SKIP.test(n.tagName)) return "";
    if (n.tagName === "BR") return "  \n";
    if (n.tagName === "IMG") return image((n as HTMLImageElement).getAttribute("src") ?? "", n.getAttribute("alt") ?? "");
    if (n.tagName === "CODE") return n.textContent!.trim() ? "`" + n.textContent!.replace(/`/g, "'") + "`" : "";
    let s = [...n.childNodes].map(inline).join("");
    const style = n.getAttribute("style") ?? "";
    const weight = /font-weight:\s*(\w+)/.exec(style)?.[1];
    if (weight ? /^(bold|[6-9]00)$/.test(weight) : /^(B|STRONG)$/.test(n.tagName)) s = wrap(s, "**");
    if (/font-style:\s*italic/.test(style) || (/^(I|EM)$/.test(n.tagName) && !/font-style:\s*normal/.test(style))) s = wrap(s, "*");
    if (/^(S|DEL|STRIKE)$/.test(n.tagName)) s = wrap(s, "~~");
    const href = n.tagName === "A" ? web(n.getAttribute("href")) : null;
    return href && s.trim() ? wrap(s, "\0").replace("\0", "[").replace("\0", `](${href})`) : s;
  };
  const tidy = (s: string) => s.replace(/[ \t]+/g, (_, i) => (s.startsWith("  \n", i) ? "  " : " ")).replace(/^(?:\s|\\\n)+|\s+$/g, "").replace(/\n /g, "\n");
  const list = (n: Element): string => {
    let k = Number(n.getAttribute("start") ?? 1);
    const out: string[] = [];
    for (const li of n.children) {
      // 有些編輯器把下一層清單直接放在清單裡
      if (/^[UO]L$/.test(li.tagName)) out.push(list(li).replace(/^/gm, "  "));
      if (li.tagName !== "LI") continue;
      const mark = n.tagName === "OL" ? `${k++}. ` : "- ";
      const inside = blocks(li);
      const body = inside.join(inside.length > 1 && inside.slice(1).every((b) => /^(- |\d+\. )/.test(b)) ? "\n" : "\n\n");
      if (body) out.push(mark + body.replace(/\n(?=.)/g, "\n" + " ".repeat(mark.length)));
    }
    return out.join("\n");
  };
  const table = (n: Element): string[] => {
    const rows = [...n.querySelectorAll("tr")].filter((r) => r.closest("table") === n).map((r) => [...r.children]);
    const width = Math.max(0, ...rows.map((r) => r.length));
    // 只有一欄的是用來排版的
    if (width < 2) return rows.flat().flatMap((c) => blocks(c));
    const line = (r: Element[]) => `| ${Array.from({ length: width }, (_, i) => (r[i] ? blocks(r[i]).join(" ").replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|") : "")).join(" | ")} |`;
    return [[line(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(line)].join("\n")];
  };
  const blocks = (n: Element): string[] => {
    const out: string[] = [];
    let run = "";
    const flush = () => {
      const s = tidy(run);
      run = "";
      // Word 的清單是普通段落，前面放一個符號
      const item = /^[·•▪◦‣§]\s*/.exec(s);
      if (s) out.push(item ? `- ${s.slice(item[0].length)}` : lead(s));
    };
    for (const c of n.childNodes) {
      if (!(c instanceof Element) || SKIP.test(c.tagName)) {
        run += inline(c);
        continue;
      }
      if (!BLOCK.test(c.tagName) && !c.querySelector("p, div, ul, ol, table, h1, h2, h3, h4, h5, h6, pre, blockquote")) {
        run += inline(c);
        continue;
      }
      flush();
      const level = /^H([1-6])$/.exec(c.tagName)?.[1];
      if (level) {
        const s = tidy(inline(c)).replace(/\s*\n\s*/g, " ").replace(/^\*\*(.*)\*\*$/, "$1");
        // 第一級通常留給文檔的名字，一天的紀錄裡則是日期
        if (s) out.push(`${"#".repeat(Math.max(top, Number(level)))} ${s}`);
      } else if (/^[UO]L$/.test(c.tagName)) out.push(list(c));
      else if (c.tagName === "TABLE") out.push(...table(c));
      else if (c.tagName === "PRE") {
        const code = c.textContent!.replace(/\n$/, "");
        const fence = "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));
        if (code.trim()) out.push(`${fence}\n${code}\n${fence}`);
      } else if (c.tagName === "BLOCKQUOTE") out.push(blocks(c).join("\n\n").replace(/^/gm, "> ").replace(/^> $/gm, ">"));
      else if (c.tagName !== "HR") out.push(...blocks(c));
    }
    flush();
    return out.filter((b) => b.trim());
  };
  const all = blocks(new DOMParser().parseFromString(html, "text/html").body);
  return all.reduce((s, b) => s + (!s ? "" : /(^|\n)- [^\n]*$/.test(s) && b.startsWith("- ") ? "\n" : "\n\n") + b, "");
}

/** 沒有格式的文字：一行就是一段；本來就分好段或是清單的不動 */
export function fromPlain(raw: string): string {
  const s = raw.replace(/\r\n?|[\u2028\u2029\v]/g, "\n").trim();
  if (/^https?:\/\/\S+$/i.test(s)) return `[${s.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "").replace(/[[\]]/g, "")}](${web(s)})`;
  return /\n\s*\n|^\s*([-*+>|#]|\d+[.)]|```)/m.test(s) ? s : s.replace(/\n/g, "\n\n");
}

/** 從程式編輯器複製的 HTML 只是上了色的原文 */
const SOURCE = /^\s*(?:<html>\s*<body>\s*)?(?:<!--StartFragment-->)?\s*(?:<meta[^>]*>\s*)?<(?:div|pre|span)[^>]*(?:white-space:\s*pre\b|font-family:[^">]*(?:Menlo|Monaco|Consolas|monospace))/i;
const MARKED = /\n\s*\n|^\s*([-*+>|#]|\d+[.)]|```)|(  |\\)$/m;

/** 貼進正文的樣子：有格式的留住格式，試算表的一塊變成表格，沒有格式的一行就是一段 */
export function pasted(html: string, plain: string, image: (src: string, alt: string) => string, top = 2): string {
  const text = plain.replace(/\r\n?|[\u2028\u2029\v]/g, "\n");
  if (html && !SOURCE.test(html)) {
    const got = toMarkdown(html, image, top).trim();
    if (got) return got;
  }
  const rows = text.replace(/\n+$/, "").split("\n").map((l) => l.split("\t"));
  if (rows.length > 1 && rows[0].length > 1 && rows.every((r) => r.length === rows[0].length)) {
    const line = (r: string[]) => `| ${r.map((c) => c.trim().replace(/\|/g, "\\|")).join(" | ")} |`;
    return [line(rows[0]), `|${" --- |".repeat(rows[0].length)}`, ...rows.slice(1).map(line)].join("\n");
  }
  return !/\n/.test(text.trim()) || MARKED.test(text) || SOURCE.test(html) ? text : text.trim().replace(/\n/g, "\n\n");
}
