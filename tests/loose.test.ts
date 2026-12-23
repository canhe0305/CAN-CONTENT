// @vitest-environment jsdom
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { beforeAll, expect, test } from "vitest";
import { Editor } from "../src/editor/editor";
import { loosen } from "../src/shared/loose";
import { plainText, renderMarkdown } from "../src/shared/render";

beforeAll(() => void (Range.prototype.getClientRects = () => [] as unknown as DOMRectList));

const html = (md: string) => renderMarkdown(md, () => null).replace(/<\/?p>/g, "");
test("Chinese emphasis next to punctuation is recognised, the standard kind is untouched", () => {
  expect(html("**標題：**內容")).toBe("<strong>標題：</strong>內容");
  expect(html("看**《書名》**是一本書")).toBe("看<strong>《書名》</strong>是一本書");
  expect(html("這是*“重點”*的字，~~刪掉。~~了")).toBe("這是<em>“重點”</em>的字，<del>刪掉。</del>了");
  expect(html("**甲：**一 **乙：**二")).toBe("<strong>甲：</strong>一 <strong>乙：</strong>二");
  expect(html("**a** b *c* ***d*** 2*3*4 `**甲：**乙`")).toBe("<strong>a</strong> b <em>c</em> <em><strong>d</strong></em> 2<em>3</em>4 <code>**甲：**乙</code>");
  expect(html("5 * 3 * 2 與 \\*不是\\*")).toBe("5 * 3 * 2 與 *不是*");
  expect(plainText("**標題：**內容")).toBe("標題：內容");
});
test("Word gets the standard spelling with the same characters", () => {
  expect(loosen("**標題：**內容\n看**《書名》**是")).toBe("**標題**：內容\n看《**書名**》是");
  expect(loosen("```\n**甲：**乙\n```\n**見[a](b)**後")).toBe("```\n**甲：**乙\n```\n**見[a](b)**後");
});

function pad(md: string) {
  const host = document.body.appendChild(document.createElement("div"));
  const editor = new Editor(host, { still: true, edited() {}, asset: () => null, open() {}, paste: async () => null });
  editor.reset(md);
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor")!)!;
  view.focus();
  const at = (n: number) => view.dispatch({ selection: { anchor: n } });
  const key = (k: string) => runScopeHandlers(view, new KeyboardEvent("keydown", { key: k, keyCode: { Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowRight: 39 }[k] } as KeyboardEventInit), "editor");
  return { editor, view, at, key, seen: () => view.contentDOM.textContent };
}
test("in Daily the marks never show, wherever the caret is", () => {
  const md = "**標題：**內容 **粗** `碼` [連](https://a.b) ~~刪~~";
  const p = pad(md);
  for (let i = 0; i <= md.length; i++) {
    p.at(i);
    expect(p.seen()).toBe("標題：內容 粗 碼 連 刪");
  }
});
test("deleting removes what is seen, and never leaves half a pair", () => {
  const p = pad("甲**乙丙**丁");
  p.at(7);
  p.key("Backspace");
  expect([p.editor.text(), p.seen()]).toEqual(["甲**乙**丁", "甲乙丁"]);
  p.key("Backspace");
  expect(p.editor.text()).toBe("甲丁");
  const q = pad("甲[乙](https://a.b)丁");
  q.at("甲[乙](https://a.b)".length);
  q.key("Backspace");
  expect(q.editor.text()).toBe("甲丁");
  const r = pad("甲**乙丙**丁");
  r.view.dispatch({ selection: { anchor: 4, head: 8 } });
  r.key("Backspace");
  expect(r.editor.text()).toBe("甲乙");
  const s = pad("**標題：**內容");
  s.at(0);
  s.key("Delete");
  expect(s.seen()).toBe("題：內容");
});
