// @vitest-environment jsdom
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { beforeAll, expect, test } from "vitest";
import { Editor } from "../src/editor/editor";

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});

const RAW = "第一章\n\n這是被切\n\n斷的句子。\n\n中間完好。\n\n又一個被\n\n切斷的。\n";
const A = { at: 0, before: "第一章\n\n這是被切\n\n斷的句子。\n\n中間完好。", after: "## 第一章\n\n這是被切斷的句子。\n\n中間完好。" };
const B = { at: RAW.indexOf("又一"), before: "又一個被\n\n切斷的。", after: "又一個被切斷的。" };
const DONE = "## 第一章\n\n這是被切斷的句子。\n\n中間完好。\n\n又一個被切斷的。\n";

function open() {
  const host = document.body.appendChild(document.createElement("div"));
  const editor = new Editor(host, { edited() {}, asset: () => null, open() {}, paste: async () => null });
  editor.reset(RAW);
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor")!)!;
  const type = (at: number, insert: string) => view.dispatch({ changes: { from: at, insert }, userEvent: "input.type" });
  const undo = () => runScopeHandlers(view, new KeyboardEvent("keydown", { key: "z", keyCode: 90, ctrlKey: true, metaKey: /Mac/.test(navigator.platform) } as KeyboardEventInit), "editor");
  return { editor, view, type, undo };
}

test("pieces land in any order and one undo takes all of them back", async () => {
  const { editor, undo } = open();
  const t = editor.tidy();
  await t.apply(B);
  await t.apply(A);
  await t.finish();
  expect(editor.text()).toBe(DONE);
  expect(t.count).toBe(3);
  undo();
  expect(editor.text()).toBe(RAW);
  t.undo();
  expect(editor.text()).toBe(RAW);
});

test("a piece the writer touched is left alone, the rest still lands", async () => {
  const { editor, type } = open();
  const t = editor.tidy();
  type(RAW.indexOf("斷的句子") + 1, "了");
  await t.apply(A);
  await t.apply(B);
  await t.finish();
  expect(editor.text()).toBe("## 第一章\n\n這是被切\n\n斷了的句子。\n\n中間完好。\n\n又一個被切斷的。\n");
  t.undo();
  expect(editor.text()).toBe(RAW.replace("斷的句子", "斷了的句子"));
});

test("what is written during and after the tidying survives taking it back", async () => {
  const { editor, type } = open();
  const t = editor.tidy();
  await t.apply(A);
  type(editor.text().indexOf("完好"), "真的");
  await t.apply(B);
  await t.finish();
  type(editor.text().length, "後來寫的");
  t.undo();
  expect(editor.text()).toBe(RAW.replace("完好", "真的完好") + "後來寫的");
});

test("undo halfway stops it and nothing lands afterwards", async () => {
  const { editor, undo } = open();
  const t = editor.tidy();
  await t.apply(A);
  undo();
  await t.apply(B);
  expect(editor.text()).toBe(RAW);
  expect(t.working).toBe(false);
});

test("another document is never touched", async () => {
  const { editor } = open();
  const t = editor.tidy();
  editor.reset(RAW + "別的");
  await t.apply(A);
  expect(editor.text()).toBe(RAW + "別的");
});
