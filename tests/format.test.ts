// @vitest-environment jsdom
import { forceParsing } from "@codemirror/language";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { expect, test } from "vitest";
import { Editor } from "../src/editor/editor";
import { hiddenIn } from "../src/editor/live";
import { renderMarkdown } from "../src/shared/render";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
const CODE: Record<string, number> = { Enter: 13, Backspace: 8, Delete: 46 };

/** 文字裡的 | 是游標；兩個 | 之間是選取 */
function open(marked: string) {
  const host = document.body.appendChild(document.createElement("div"));
  let lost = 0;
  const editor = new Editor(host, { edited() {}, asset: () => null, open() {}, lost: () => lost++, paste: async () => "_assets/img-1.png" });
  const [a, b, c] = marked.split("|");
  editor.reset(a + (b ?? "") + (c ?? ""));
  const view = EditorView.findFromDOM(host)!;
  view.focus();
  const parse = () => forceParsing(view, view.state.doc.length, 5000);
  parse();
  view.dispatch({ selection: { anchor: a.length, head: c === undefined ? a.length : a.length + b.length } });
  const press = (key: string, how: { meta?: boolean; shift?: boolean } = {}) => {
    parse();
    runScopeHandlers(view, new KeyboardEvent("keydown", { key, keyCode: CODE[key] ?? key.toUpperCase().charCodeAt(0), ctrlKey: how.meta, shiftKey: how.shift } as KeyboardEventInit), "editor");
    parse();
  };
  const paste = (html: string, plain: string) => {
    const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(e, "clipboardData", { value: { files: [], types: [], getData: (t: string) => (t === "text/html" ? html : plain) } });
    view.contentDOM.dispatchEvent(e);
    parse();
  };
  const now = () => {
    const { from, to } = view.state.selection.main;
    const t = editor.text();
    return from === to ? `${t.slice(0, from)}|${t.slice(from)}` : `${t.slice(0, from)}|${t.slice(from, to)}|${t.slice(to)}`;
  };
  return { editor, view, press, paste, now, lost: () => lost };
}
const after = (doc: string, key: string, how = {}) => ((o) => (o.press(key, how), o.now()))(open(doc));

test("Enter starts a new paragraph, and Backspace takes exactly that back", () => {
  expect(after("段落|", "Enter")).toBe("段落\n\n|");
  expect(after("前半|後半", "Enter")).toBe("前半\n\n|後半");
  expect(after("before| after", "Enter")).toBe("before\n\n|after");
  expect(after("## 標題|", "Enter")).toBe("## 標題\n\n|");
  expect(after("甲|乙丙|丁", "Enter")).toBe("甲\n\n|丁");
  for (const doc of ["段落|", "前半|後半", "## 標題|", "甲\n\n乙|\n\n丙"]) {
    const o = open(doc);
    o.press("Enter");
    o.press("Backspace");
    expect(o.now()).toBe(doc);
  }
  expect(after("甲|\n\n乙", "Delete")).toBe("甲|乙");
});

test("Enter keeps to the rules of lists, quotes, code, front matter and formulas", () => {
  expect(after("- 甲|", "Enter")).toBe("- 甲\n- |");
  expect(after("1. 甲|\n2. 乙", "Enter")).toBe("1. 甲\n2. |\n3. 乙");
  expect(after("> 引|", "Enter")).toBe("> 引\n> |");
  expect(after("```\na|\nb\n```", "Enter")).toBe("```\na\n|\nb\n```");
  expect(after("---\ntags: a|\n---\n\n文", "Enter")).toBe("---\ntags: a\n|\n---\n\n文");
  expect(after("$$\nx|\n$$", "Enter")).toBe("$$\nx\n|\n$$");
  expect(after("|# 名字", "Enter")).not.toContain("\n\n\n");
});

test("Shift-Enter breaks the line inside the paragraph", () => {
  expect(after("第一行|第二行", "Enter", { shift: true })).toBe("第一行  \n|第二行");
  expect(renderMarkdown("第一行  \n第二行", () => null)).toMatch(/第一行<br\s*\/?>\s*第二行/);
  expect(after("- 甲|", "Enter", { shift: true })).toBe("- 甲  \n  |");
});

test("bold and italic go on, come off, and touch only what is chosen", () => {
  const b = (doc: string) => after(doc, "b", { meta: true });
  expect(b("這|是|字")).toBe("這**|是|**字");
  expect(b("這**|是|**字")).toBe("這|是|字");
  expect(b("這|**是**|字")).toBe("這|是|字");
  expect(b("**甲|乙|丙**")).toBe("**甲**|乙|**丙**");
  expect(b("甲|乙**丙**丁|戊")).toBe("甲**|乙丙丁|**戊");
  expect(b("## |標題|")).toBe("## **|標題|**");
  expect(b("- |甲\n- 乙|")).toBe("- **|甲**\n- **乙|**");
  expect(b("甲| 乙 |丙")).toBe("甲| **乙** |丙");
  expect(b("字|")).toBe("字**|**");
  expect(b("字**|**")).toBe("字|");
  expect(b("**粗|** 後")).toBe("**粗**| 後");
  expect(b("```\n|a|\n```")).toBe("```\n|a|\n```");
  expect(after("這|是|字", "i", { meta: true })).toBe("這*|是|*字");
  expect(after("**|是|**", "i", { meta: true })).toBe("***|是|***");
  // 中文標點不包進去，Word 和別的編輯器才認得；再按一次照樣拿掉
  expect(b("甲|乙，|丙")).toBe("甲**|乙**，|丙");
  expect(b("甲|**乙**，|丙")).toBe("甲|乙，|丙");
  expect(b("|「甲」乙。|")).toBe("**|「甲」乙。|**");
  // 只切到斜體的一半：符號不交錯
  expect(renderMarkdown(b("甲|乙*丙|丁*").replaceAll("|", ""), () => null)).not.toContain("*");
});

test("links: chosen words get an address, and an address pasted over words makes a link", () => {
  expect(after("看|這裡|吧", "k", { meta: true })).toBe("看[這裡](|)吧");
  expect(after("看[這|裡](https://a.b)", "k", { meta: true })).toBe("看[這裡](|https://a.b|)");
  const o = open("看|這裡|吧");
  o.paste("", "https://a.b/c");
  expect(o.now()).toBe("看[這裡](https://a.b/c)|吧");
  const p = open("看[這裡](|)");
  p.paste("", "https://a.b/c");
  expect(p.now()).toBe("看[這裡](https://a.b/c|)");
});

test("what is pasted keeps its shape and stays apart from its neighbours", () => {
  const paste = (doc: string, html: string, plain = "x") => ((o) => (o.paste(html, plain), o.now()))(open(doc));
  const WORD = "<h2>標題</h2><p><b>重點</b> 普通</p><ul><li>甲</li><li>乙</li></ul>";
  expect(paste("|", WORD)).toBe("## 標題\n\n**重點** 普通\n\n- 甲\n- 乙|");
  expect(paste("前|後", WORD)).toBe("前\n\n## 標題\n\n**重點** 普通\n\n- 甲\n- 乙|\n\n後");
  expect(paste("甲\n\n|\n\n乙", "<p>一</p><p>二</p>")).toBe("甲\n\n一\n\n二|\n\n乙");
  expect(paste("甲|", "<p>一</p><p>二</p>")).toBe("甲一\n\n二|");
  expect(paste("甲|乙", "<span>很<b>粗</b></span>")).toBe("甲很**粗**|乙");
  expect(paste("甲\n\n|", "<table><tr><td>月</td><td>數</td></tr><tr><td>一</td><td>3</td></tr></table>")).toBe("甲\n\n| 月 | 數 |\n| --- | --- |\n| 一 | 3 |\n\n|".replace(/\|$/, "") + "|");
  expect(paste("- |", "<p>一項</p>")).toBe("- 一項|");
});

test("plain text: a line is a paragraph, a sheet is a table, and Markdown or code is left alone", () => {
  const paste = (doc: string, plain: string, html = "") => ((o) => (o.paste(html, plain), o.editor.text()))(open(doc));
  expect(paste("|", "甲\n乙")).toBe("甲\n\n乙");
  expect(paste("|", "月\t數\n一\t3\n")).toBe("| 月 | 數 |\n| --- | --- |\n| 一 | 3 |\n\n");
  expect(paste("|", "- 甲\n- 乙")).toBe("- 甲\n- 乙");
  expect(paste("甲|乙", "字")).toBe("甲字乙");
  expect(paste("```\n|\n```", "a\nb", "<p>a</p><p>b</p>")).toBe("```\na\nb\n```");
  expect(paste("|", "# 甲\n文", `<meta charset='utf-8'><div style="font-family: Menlo, monospace;white-space: pre;"><div># 甲</div><div>文</div></div>`)).toBe("# 甲\n文");
});

test("a picture that cannot be fetched is said out loud, never dropped in silence", () => {
  const o = open("|");
  o.paste(`<p>看<img src="https://a.b/c.png" alt="圖"></p>`, "看");
  expect([o.editor.text(), o.lost()]).toEqual(["看[圖](https://a.b/c.png)", 1]);
});

test("at random: marks go on and off without a word or a stray symbol changing, and undo returns to the start", () => {
  let seed = 11;
  const dice = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const DOC = "# 名\n\n這是一段，有**粗體**和*斜體*，還有[連結](https://a.b)。\n\n- 甲**乙**\n- 丙`碼`丁\n\n## 二 標題\n\n**整段都粗，**後面的字\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n末段 abc def\n";
  const words = (s: string) => renderMarkdown(s, () => null).replace(/<[^>]*>/g, "").replace(/\s+/g, "");
  const bad: string[] = [];
  const o = open(`${DOC}|`);
  for (let i = 0; i < 400; i++) {
    o.editor.reset(DOC);
    forceParsing(o.view, DOC.length, 5000);
    const [a, b] = [dice(DOC.length), dice(DOC.length)].sort((x, y) => x - y);
    o.view.dispatch({ selection: { anchor: a, head: b } });
    const start = o.now();
    const key = dice(2) ? "b" : "i";
    if (o.view.state.selection.main.empty) continue;
    o.press(key, { meta: true });
    const once = o.editor.text();
    if (words(once) !== words(DOC)) bad.push(`${key} ${JSON.stringify(start)} → ${JSON.stringify(o.now())}`);
    // 再按一次、撤銷兩次：字都在，也回得到原樣
    o.press(key, { meta: true });
    if (words(o.editor.text()) !== words(DOC)) bad.push(`twice ${key} ${JSON.stringify(start)} → ${JSON.stringify(once)} → ${JSON.stringify(o.now())}`);
    for (let k = 0; k < 4 && o.editor.text() !== DOC; k++) o.editor.undo();
    if (o.editor.text() !== DOC) bad.push(`undo ${JSON.stringify(start)}`);
  }
  expect(bad.slice(0, 6)).toEqual([]);
});

test("the marks of bold, italic and strikethrough never show in the body", () => {
  const doc = "### **小標**\n\n甲**乙：**丙 *丁* ~~戊~~";
  const o = open(`${doc}|`);
  for (let i = 0; i <= doc.length; i++) {
    o.view.dispatch({ selection: { anchor: i } });
    expect(o.view.contentDOM.textContent).not.toMatch(/[*~]/);
  }
  o.view.dispatch({ selection: { anchor: 0, head: doc.length } });
  expect(o.view.contentDOM.textContent).not.toMatch(/[*~]/);
});

test("Enter inside bold leaves bold on both sides, and Backspace joins them again", () => {
  expect(after("**甲|乙**", "Enter")).toBe("**甲**\n\n**|乙**");
  expect(after("### **小標|**", "Enter")).toBe("### **小標**\n\n|");
  expect(after("**|甲**", "Enter")).toBe("\n\n**|甲**");
  expect(after("- **甲|乙**", "Enter")).toBe("- **甲**\n- **|乙**");
  expect(after("***甲|乙***", "Enter")).toBe("***甲***\n\n***|乙***");
  expect(after("**甲**\n\n**|乙**", "Backspace")).toBe("**甲|乙**");
  expect(after("**甲|**\n\n**乙**", "Delete")).toBe("**甲|乙**");
  expect(after("### **|小標**", "Backspace")).toBe("**|小標**".replace("**|", "|**"));
});

test("random writing in the body never leaves marks showing", () => {
  let seed = 11;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const bad: string[] = [];
  for (let run = 0; run < 120; run++) {
    const o = open("### **一、小標**|\n\n正文**重點：**後面 *斜體 text* 結束\n\n- **項目**說明\n- 乙");
    for (let k = 0; k < 8; k++) {
      const { state } = o.view;
      const n = state.doc.length;
      const marks = hiddenIn(state, 0, n).flatMap((h) => [h.open, h.close]);
      const reach = (at: number) => marks.find(([x, y]) => x < at && at < y)?.[1] ?? at;
      const a = reach(next(n + 1));
      const b = next(3) ? a : Math.max(a, reach(Math.min(n, a + next(12))));
      o.view.dispatch({ selection: { anchor: a, head: b } });
      const was = o.now();
      const how = next(5);
      if (how < 3) o.press(["Enter", "Backspace", "Delete"][how]);
      else o.view.dispatch(o.view.state.replaceSelection(["字", " ", "ab", "："][next(4)]), { userEvent: "input.type" });
      forceParsing(o.view, o.view.state.doc.length, 5000);
      // 只剩標點的粗體，標準和我們都認不出來
      if (/\*\*[^\p{L}\p{N}]+\*\*/u.test(o.editor.text())) break;
      if (/[*]/.test(o.view.contentDOM.textContent!) || /[*]/.test(renderMarkdown(o.editor.text(), () => null))) {
        bad.push(`${JSON.stringify(was)} ${how} → ${JSON.stringify(o.now())}`);
        break;
      }
    }
    o.editor.destroy();
  }
  expect(bad).toEqual([]);
});

test("⌘B before typing shows nothing, and leaves nothing behind when nothing is typed", () => {
  for (const doc of ["甲 | 乙", "|", "甲\n\n|"]) {
    const o = open(doc);
    o.press("b", { meta: true });
    expect(o.now()).toBe(doc.replace("|", "**|**"));
    expect(o.view.contentDOM.textContent).not.toContain("*");
    o.view.dispatch(o.view.state.replaceSelection("字"), { userEvent: "input.type" });
    expect(o.editor.text()).toBe(doc.replace("|", "**字**"));
    expect(o.view.contentDOM.textContent).not.toContain("*");
  }
  const o = open("甲乙|");
  o.press("b", { meta: true });
  o.view.dispatch({ selection: { anchor: 0 } });
  expect(o.now()).toBe("|甲乙");
});
