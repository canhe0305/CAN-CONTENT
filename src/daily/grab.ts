import { api, isDocument } from "../shared/api";
import { say } from "../shared/language";

/** 拖來或貼上的東西；要在事件當下讀完 */
export type Grabbed = { files: File[]; html: string; text: string; drag: boolean };
export const read = (dt: DataTransfer, drag: boolean): Grabbed => ({ files: [...dt.files], html: dt.getData("text/html"), text: dt.getData("text/plain"), drag });

const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BODY|CENTER|DD|DETAILS|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|UL)$/;
const SKIP = /^(STYLE|SCRIPT|HEAD|TITLE|META|LINK|NOSCRIPT|TEMPLATE|BUTTON|INPUT|SELECT|TEXTAREA|SVG|IFRAME)$/i;
const web = (url: string | null) => (url && /^(https?:|mailto:)/i.test(url) ? url.replace(/[ ()<>]/g, encodeURIComponent).replace(/\(/g, "%28").replace(/\)/g, "%29") : null);
const escape = (s: string) => s.replace(/[\\`*[\]<]/g, "\\$&").replace(/(^|\s)_|_(?=\s|$)/g, (m) => m.replace("_", "\\_"));
/** 行首會被當成標記的字 */
const lead = (s: string) => s.replace(/^(#{1,6}|[-+>])(?=\s)/, "\\$1").replace(/^(\d+)([.)])(?=\s)/, "$1\\$2");
const wrap = (s: string, mark: string) => s.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a, t, b) => (t ? a + mark + t + mark + b : a + b));

/** 網頁、Word 複製出來的 HTML 變成 Markdown。圖片交給 image 記下，回傳寫進正文的樣子 */
export function toMarkdown(html: string, image: (src: string, alt: string) => string): string {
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
        // 一天的紀錄裡，第一級留給日期
        if (s) out.push(`${"#".repeat(Math.max(2, Number(level)))} ${s}`);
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

const bytes = async (src: string) => new Uint8Array(await (await fetch(src)).arrayBuffer());

/** 變成可以寫進 Daily 的 Markdown；problems 是收不進來的 */
export async function take(g: Grabbed): Promise<{ text: string; problems: string[] }> {
  const problems: string[] = [];
  const out: string[] = [];
  const picture = (path: string) => `![](${path})`;
  if (g.files.length) {
    for (const [i, f] of g.files.entries()) {
      try {
        if (f.type.startsWith("image/")) out.push(picture(await api.dailyImage(new Uint8Array(await f.arrayBuffer())).catch((e) => (g.files.length === 1 ? (api.dailyBoard(g.drag).then((p) => p ?? Promise.reject(e))) : Promise.reject(e)))));
        else if (isDocument(f.name)) {
          const path = await api.stash(f, i);
          const pdf = /\.pdf$/i.test(f.name) ? await (await import("../transfer/pdf")).parsePdf(await f.arrayBuffer()) : {};
          const text = await api.dailyFile({ path, ...pdf });
          if (text.trim()) out.push(`**${escape(f.name.replace(/\.[^.]+$/, ""))}**\n\n${text.trim()}`);
          else problems.push(say.noTextIn(f.name));
        } else problems.push(say.cantTake(f.name));
      } catch (e) {
        problems.push(say.because(f.name, String(e)));
      }
    }
    void api.importCancel().catch(() => {});
    return { text: out.join("\n\n"), problems };
  }
  const images: { src: string; alt: string }[] = [];
  let text = g.html ? toMarkdown(g.html, (src, alt) => (/^(https?:|data:image\/|blob:)/i.test(src) ? `\u0001${images.push({ src, alt }) - 1}\u0001` : "")) : "";
  for (const [i, { src, alt }] of images.entries()) {
    let to = "";
    try {
      to = picture(/^https?:/i.test(src) ? await api.dailyFetch(src) : await api.dailyImage(await bytes(src)));
    } catch {
      // 下載不到就看看拖曳裡有沒有圖片本身，再不行留個連結
      const own = images.length === 1 ? await api.dailyBoard(g.drag).catch(() => null) : null;
      to = own ? picture(own) : web(src) ? `[${escape(alt.trim()) || say.image}](${web(src)})` : "";
      if (!own) problems.push(say.imageLost);
    }
    text = text.replace(`\u0001${i}\u0001`, () => to);
  }
  text = text.trim() || fromPlain(g.text);
  // PowerPoint 的物件沒有文字，只帶著一張圖
  if (!text) {
    const own = await api.dailyBoard(g.drag);
    if (own) text = picture(own);
  }
  if (!text) return { text, problems: problems.length ? problems : [say.nothingToTake] };
  const from = await api.dailySource(g.drag).catch(() => null);
  if (from && web(from) && !text.includes(from)) text += `\n\n[${new URL(from).hostname.replace(/^www\./, "")}](${web(from)})`;
  return { text, problems: [...new Set(problems)] };
}
