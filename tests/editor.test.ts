// @vitest-environment jsdom
import { forceParsing } from "@codemirror/language";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { expect, test } from "vitest";
import { Editor } from "../src/editor/editor";

// jsdom 沒有排版，給 CodeMirror 量測用的替身
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const DOC = "前文\n\n![圖](_assets/a.png)\n\n後文 ![小](_assets/b.png) 結尾";

function open() {
  const host = document.body.appendChild(document.createElement("div"));
  const editor = new Editor(host, { edited() {}, asset: (p) => `x:${p}`, open() {}, paste: async () => null });
  editor.reset(DOC);
  const view = EditorView.findFromDOM(host)!;
  // 電腦忙的時候，打開的那一刻還沒解析完；App 裡稍後會自己補畫，這裡直接等它
  forceParsing(view, DOC.length, 5000);
  view.focus();
  const pictures = () => [...host.querySelectorAll<HTMLElement>(".cm-image")];
  const click = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  const press = (key: string, keyCode: number) =>
    runScopeHandlers(view, new KeyboardEvent("keydown", { key, keyCode } as KeyboardEventInit), "editor");
  return { editor, view, pictures, click, press };
}

test("clicking a picture selects it and never reveals its Markdown", () => {
  const { view, pictures, click } = open();
  expect(pictures()).toHaveLength(2);
  const before = pictures()[0].querySelector("img");
  click(pictures()[0]);
  expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("![圖](_assets/a.png)");
  expect(pictures().map((p) => p.classList.contains("selected"))).toEqual([true, false]);
  expect(pictures()[0].querySelector("img")).toBe(before);
  expect(view.contentDOM.textContent).not.toContain("_assets");
  click(pictures()[1]);
  expect(pictures().map((p) => p.classList.contains("selected"))).toEqual([false, true]);
});

test("a picture is deleted and stepped over as a whole", () => {
  const { editor, view, pictures, click, press } = open();
  click(pictures()[0]);
  press("Backspace", 8);
  expect(editor.text()).toBe("前文\n\n\n\n後文 ![小](_assets/b.png) 結尾");
  // 游標緊貼圖片後面，按刪除鍵也是整張移除
  view.dispatch({ selection: { anchor: editor.text().indexOf(" 結尾") } });
  expect(view.contentDOM.textContent).not.toContain("_assets");
  press("Backspace", 8);
  expect(editor.text()).toBe("前文\n\n\n\n後文  結尾");
});

test("inserting a passage keeps a blank line on both sides and never touches other text", () => {
  const { editor } = open();
  const put = (doc: string, line: number) => (editor.reset(doc), editor.insert(line, "新"), editor.text());
  expect(put("甲\n\n乙\n", 1)).toBe("甲\n\n新\n\n乙\n");
  expect(put("# 甲\n乙", 1)).toBe("# 甲\n\n新\n\n乙");
  expect(put("甲\n", 0)).toBe("新\n\n甲\n");
  expect(put("", Infinity)).toBe("新\n");
  expect(put("甲", Infinity)).toBe("甲\n\n新");
  expect(put("甲\n", Infinity)).toBe("甲\n\n新");
});

test("colours follow the text while typing and are not part of the document", () => {
  const { editor, view } = open();
  editor.reset("甲乙\n\n丙丁\n");
  editor.relate([{ id: 0, start: 1, end: 1, differs: null }, { id: 1, start: 3, end: 3, differs: [[1, 2]] }]);
  const coloured = () => [...view.contentDOM.querySelectorAll(".cm-related")].map((e) => e.textContent);
  expect(coloured()).toEqual(["丙丁"]);
  expect(view.contentDOM.querySelector(".cm-differs")!.textContent).toBe("丁");
  view.dispatch({ changes: { from: 0, insert: "開頭\n\n" } });
  expect(coloured()).toEqual(["丙丁"]);
  editor.light(0);
  expect(coloured()).toEqual(["甲乙", "丙丁"]);
  expect(editor.text()).toBe("開頭\n\n甲乙\n\n丙丁\n");
});

test("a table is written in place: only that cell changes in the file", () => {
  const { editor, view } = open();
  const doc = "前\n\n| 名 | 值 |\n|:--|--:|\n| a \\| b | **粗** 字 |\n| 短 |\n\n後";
  editor.reset(doc);
  const cell = (r: number, c: number) => view.contentDOM.querySelectorAll("tr")[r].children[c] as HTMLElement;
  const type = (el: HTMLElement, html: string) => (el.focus(), (el.innerHTML = html), el.dispatchEvent(new InputEvent("input", { bubbles: true })));
  expect(view.contentDOM.textContent).not.toContain("|--");
  view.dispatch({ selection: { anchor: doc.indexOf("**粗") } });
  expect(view.contentDOM.textContent).not.toContain("**");
  type(cell(1, 1), "<strong>粗</strong> 字甲|乙");
  expect(editor.text()).toBe(doc.replace("**粗** 字", "**粗** 字甲\\|乙"));
  expect(document.activeElement).toBe(cell(1, 1));
  type(cell(2, 1), "補");
  expect(editor.text()).toContain("| 短 | 補 |\n");
  const key = (el: HTMLElement, k: string, more = {}) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
  key(cell(2, 1), "Tab");
  expect(editor.text()).toContain("| 短 | 補 |\n|  |  |\n\n後");
  expect(document.activeElement).toBe(cell(3, 0));
  key(cell(3, 0), "z", { metaKey: true });
  expect(editor.text()).not.toContain("|  |  |");
  view.contentDOM.querySelector<HTMLElement>(".more-col")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(editor.text()).toContain("| 名 | 值 |  |\n| :-- | --: | --- |\n| a \\| b |");
});
