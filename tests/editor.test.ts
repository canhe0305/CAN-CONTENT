// @vitest-environment jsdom
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { expect, test } from "vitest";
import { Editor } from "../src/editor";

// jsdom 沒有排版，給 CodeMirror 量測用的替身
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const DOC = "前文\n\n![圖](_assets/a.png)\n\n後文 ![小](_assets/b.png) 結尾";

function open() {
  const host = document.body.appendChild(document.createElement("div"));
  const editor = new Editor(host, { edited() {}, asset: (p) => `x:${p}`, open() {}, paste: async () => null });
  editor.reset(DOC);
  const view = EditorView.findFromDOM(host)!;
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
