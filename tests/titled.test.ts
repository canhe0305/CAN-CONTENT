import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import { bodyStart, rename, titled } from "../src/editor/titled";

const make = (doc: string) => EditorState.create({ doc, extensions: titled });

test("the document's name is not repeated in the text, and cannot be deleted by accident", () => {
  const s = make("# 名字\n\n第一段。\n");
  expect(bodyStart(s)).toBe(6);
  // 全選再刪，名字還在
  const all = s.update({ selection: { anchor: 0, head: s.doc.length } }).state;
  expect(all.selection.main.from).toBe(6);
  expect(all.update({ changes: all.selection.main, userEvent: "delete.selection" }).state.doc.toString()).toBe("# 名字\n\n");
  // 在第一段最前面按刪除鍵
  expect(s.update({ changes: { from: 5, to: 6 }, userEvent: "delete.backward" }).state.doc.toString()).toBe(s.doc.toString());
  expect(s.update({ changes: { from: 6, insert: "甲" }, selection: { anchor: 7 }, userEvent: "input.type" }).state.doc.toString()).toBe("# 名字\n\n甲第一段。\n");
});

test("only a leading title is lifted out", () => {
  expect(bodyStart(make("第一段。\n\n# 後面的\n"))).toBe(0);
  expect(bodyStart(make("## 小標題\n\n文字\n"))).toBe(0);
  expect(bodyStart(make("# 名字"))).toBe(0);
  expect(bodyStart(make("# 名字\n"))).toBe(5);
});

test("a title being typed stays under the cursor until the next line", () => {
  let s = make("");
  for (const [i, c] of [..."# 名\n"].entries()) {
    s = s.update({ changes: { from: i, insert: c }, selection: { anchor: i + 1 }, userEvent: "input.type" }).state;
    if (c !== "\n") expect(bodyStart(s)).toBe(0);
  }
  expect(bodyStart(s)).toBe(4);
});

test("renaming touches the title and nothing else", () => {
  const to = (doc: string) => ((s) => s.update({ changes: rename(s, "新名") }).state.doc.toString())(make(doc));
  expect(to("# 舊名\n\n文字\n")).toBe("# 新名\n\n文字\n");
  expect(to("文字\n")).toBe("# 新名\n\n文字\n");
  expect(to("")).toBe("# 新名\n\n");
});
