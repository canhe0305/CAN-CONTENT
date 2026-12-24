// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test } from "vitest";
import { field, type Options } from "../src/editor/field";
import { hiddenIn } from "../src/editor/live";
import { plainText } from "../src/shared/render";

let close = () => {};
afterEach(() => close());
function open(text: string, more: Partial<Options> = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const seen: string[] = [];
  const ended: string[] = [];
  const stop = field(host, { text, at: Infinity, label: "字", hint: "", asset: () => () => null, open() {}, changed: (t) => seen.push(t), done: (t, how) => ended.push(`${how}:${t}`), back() {}, move: () => false, ...more });
  close = () => (stop(), host.remove());
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  const press = (key: string, more = {}) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
  return { host, view, seen, ended, press, md: () => view.state.doc.toString(), text: () => view.contentDOM.textContent! };
}
const type = (view: EditorView, from: number, to: number, insert: string) => view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: insert ? "input.type" : "delete.backward" });

test("the marks of a slide's text never show, wherever the caret is", () => {
  const f = open("**录用研究题目：**后面 *斜体* 和 `码` 与 [链接](https://a.b)");
  for (let i = 0; i <= f.md().length; i++) {
    f.view.dispatch({ selection: { anchor: i } });
    expect(f.text()).toBe("录用研究题目：后面 斜体 和 码 与 链接");
  }
  expect(f.seen).toEqual([]);
});

test("a blank at the edge of bold moves outside, and an emptied pair goes away", () => {
  const f = open("**abc def**");
  type(f.view, 6, 9, "");
  expect(f.md()).toBe("**abc** ");
  expect(f.view.state.selection.main.head).toBe(8);
  type(f.view, 2, 5, "");
  expect(f.md()).toBe(" ");
  close();
  const g = open("***abc***");
  type(g.view, 6, 6, " ");
  expect(g.md()).toBe("***abc*** ");
});

test("two formatted runs that meet do not show their marks", () => {
  const f = open("**甲**中*乙*丙");
  type(f.view, 5, 6, "");
  expect(f.md()).toBe("**甲**乙丙");
  close();
  const g = open("**甲**中**乙**");
  type(g.view, 5, 6, "");
  expect(g.md()).toBe("**甲乙**");
});

test("a table is written in its cells", () => {
  const f = open("| 名称 | 数 |\n| --- | --- |\n| **甲** | 1 |", { at: { row: 1, col: 0, at: 1 } });
  expect(f.text()).not.toMatch(/[*|-]/);
  const td = document.activeElement as HTMLElement;
  expect(td.textContent).toBe("甲");
  td.querySelector("strong")!.textContent = "甲乙";
  td.dispatchEvent(new InputEvent("input", { bubbles: true }));
  expect(f.seen.at(-1)).toBe("| 名称 | 数 |\n| --- | --- |\n| **甲乙** | 1 |");
  f.press("ArrowDown");
  f.press("Escape");
  expect(f.ended).toEqual(["key:| 名称 | 数 |\n| --- | --- |\n| **甲乙** | 1 |"]);
});

test("Enter finishes, ⌘Z before any typing goes to the slides, ⌥↓ asks to move", () => {
  const did: string[] = [];
  const f = open("字", { back: () => did.push("back"), move: (up) => (did.push(up ? "up" : "down"), false) });
  f.press("ArrowDown", { altKey: true });
  f.press("Enter");
  expect(f.ended).toEqual(["key:字"]);
  close();
  open("字", { back: () => did.push("back") }).press("z", { metaKey: true });
  expect(did).toEqual(["down", "back"]);
});

test("random typing and deleting leaves no marks behind", () => {
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const bad: string[] = [];
  for (let run = 0; run < 150; run++) {
    const f = open("**国际重要奖（Finalist）**\n\n类别：*Systems and Structures* 与 **入围** 作品");
    for (let k = 0; k < 8; k++) {
      const was = f.md();
      const n = was.length;
      // 游標到不了一對符號的正中間
      const marks = hiddenIn(f.view.state, 0, n).flatMap((h) => [h.open, h.close]);
      const reach = (at: number) => marks.find(([x, y]) => x < at && at < y)?.[1] ?? at;
      const a = reach(next(n + 1));
      const b = next(3) ? Math.max(a, reach(Math.min(n, a + next(6)))) : a;
      type(f.view, a, b, next(2) ? ["字", " ", "ab", "，"][next(4)] : "");
      if (/\*/.test(f.text()) || /\*/.test(plainText(f.md()))) {
        bad.push(`${JSON.stringify(was)} [${a},${b}] → ${JSON.stringify(f.md())}`);
        break;
      }
    }
    close();
  }
  expect(bad).toEqual([]);
});

test("⌘A in a table cell takes that cell first, and only then everything", () => {
  const f = open("前\n\n| 甲 | 乙 |\n|---|---|\n| 一二 | 三 |\n\n後");
  const cell = () => [...f.host.querySelectorAll<HTMLElement>("td")][0];
  cell().focus();
  const a = () => cell().dispatchEvent(new KeyboardEvent("keydown", { key: "a", metaKey: true, bubbles: true, cancelable: true }));
  expect(a()).toBe(false);
  expect(getSelection()!.toString()).toBe("一二");
  expect(f.view.state.selection.main.empty).toBe(true);
  a();
  expect([f.view.state.selection.main.from, f.view.state.selection.main.to]).toEqual([0, f.md().length]);
});
