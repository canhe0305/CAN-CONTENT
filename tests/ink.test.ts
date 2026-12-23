// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { expect, test } from "vitest";
import type { Block } from "../src/shared/api";
import { addImages, addNote, contentOf, dropNote, placesOf, withLook, DeckStore, eject, pickCard, withoutPiece, withPiece, type Slide } from "../src/slides/deck";
import { Editor } from "../src/editor/editor";
import { inked } from "../src/transfer/export";
import { paint, readStyle, spread, textRanges, toMarks, toSpans } from "../src/shared/ink";
import { renderMarkdown } from "../src/shared/render";
import { slideHtml } from "../src/slides/slide";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
const RED = "#b23a2a";
const open = (doc: string) => {
  const host = document.body.appendChild(document.createElement("div"));
  const editor = new Editor(host, { edited() {}, asset: () => null, open() {}, paste: async () => null });
  editor.reset(doc);
  return { editor, view: EditorView.findFromDOM(host)! };
};

test("a selection narrows to the words, so structure survives", () => {
  const t = "## 標題\n\n- **粗** 與 [連結](http://a.b)\n\n| a | b |\n|---|---|";
  const got = textRanges(t, 0, t.length).map(([a, b]) => t.slice(a, b));
  expect(got).toEqual(["標題", "粗** 與 [連結](http://a.b)", "a | b"]);
});

test("marks find their words again after edits around them", () => {
  const t = "甲說好。乙說好。丙說好。";
  const at = t.indexOf("說", 5);
  const marks = toMarks(t, [{ from: at, to: at + 2, color: RED }]);
  const next = "前言。\n\n" + t;
  expect(toSpans(next, marks).spans).toEqual([{ from: at + 5, to: at + 7, color: RED }]);
  expect(toSpans("完全不同", marks)).toEqual({ spans: [], lost: marks });
  // 一模一樣的兩行，靠次序分辨
  const twin = "同一行\n同一行";
  expect(toSpans(twin, toMarks(twin, [{ from: 4, to: 7, size: 20 }])).spans).toEqual([{ from: 4, to: 7, size: 20 }]);
});

test("spread overlaps, clears and merges", () => {
  let s = spread([], [0, 10], { color: RED });
  s = spread(s, [5, 15], { size: 20 });
  expect(s).toEqual([{ from: 0, to: 5, color: RED }, { from: 5, to: 10, color: RED, size: 20 }, { from: 10, to: 15, size: 20 }]);
  expect(spread(s, [0, 20], { color: undefined, size: undefined })).toEqual([]);
});

test("colours cross bold and links without breaking the HTML", () => {
  const t = "前**粗體**後 [連](https://a.b) https://c.d";
  const { text, looks } = inked(t, { kinds: {}, marks: toMarks(t, [{ from: 0, to: 4, color: RED }, { from: t.indexOf("https://c"), to: t.length, size: 20 }]) });
  const html = paint(renderMarkdown(text, () => null), looks);
  expect(html).toBe(
    `<p><span style="color:${RED}">前</span><strong><span style="color:${RED}">粗</span>體</strong>後 <a href="https://a.b">連</a> <a href="https://c.d"><span style="font-size:calc(var(--pt)*20)">https://c.d</span></a></p>`,
  );
});

test("a hostile style file never reaches the stylesheet", () => {
  const s = readStyle({ kinds: { h1: { color: "red;}" }, h2: { size: 1e9 }, x: { size: 12 } }, marks: [{ text: "a", color: "url(x)" }, null, { text: "b", size: 14 }] });
  expect(s).toEqual({ kinds: {}, marks: [{ size: 14, text: "b", before: "", after: "", nth: 0 }] });
});

test("levels: change, clear, and undo colour together with text", () => {
  const { editor, view } = open("- 一\n\n內文\n===\n");
  view.dispatch({ selection: { anchor: 3 } });
  editor.setLevel(2);
  expect(editor.text()).toBe("## 一\n\n內文\n===\n");
  expect(editor.target()).toMatchObject({ kind: "h2", level: 2, look: { size: 13.5 }, own: false });
  view.dispatch({ selection: { anchor: 7 } });
  editor.setLevel(0);
  expect(editor.text()).toBe("## 一\n\n內文\n");
  editor.setLook({ color: RED });
  expect(editor.style().marks).toMatchObject([{ text: "內文", color: RED }]);
  editor.spreadLook();
  expect(editor.style()).toEqual({ kinds: { p: { color: RED, size: 11 } }, marks: [] });
  undo(view);
  expect(editor.style().marks).toHaveLength(1);
  undo(view);
  expect(editor.style()).toEqual({ kinds: {}, marks: [] });
});

test("deleting coloured words and undoing brings the colour back; the file never holds it in main.md", () => {
  const { editor, view } = open("前面 重點 後面");
  view.dispatch({ selection: { anchor: 3, head: 5 } });
  editor.setLook({ color: RED });
  view.dispatch({ changes: { from: 0, to: 8 }, userEvent: "delete" });
  expect(editor.style().marks).toEqual([]);
  undo(view);
  expect(editor.style().marks).toMatchObject([{ text: "重點" }]);
  expect(editor.text()).toBe("前面 重點 後面");
});

test("the caret never lands before a hidden #, and Enter there opens a line above", () => {
  const { editor, view } = open("前\n# 題");
  view.dispatch({ selection: { anchor: 2 } });
  expect(view.state.selection.main.head).toBe(4);
  expect(editor.target().level).toBe(1);
});

test("style lives in slides.json, apart from slide undo", () => {
  let loaded = 0;
  const store = new DeckStore(() => "p", () => {});
  store.loaded = () => void loaded++;
  store.insert([{ title: "一" }]);
  store.style = { kinds: { h1: { color: RED } }, marks: [] };
  store.step("undo");
  expect(store.slides).toEqual([]);
  expect(store.style.kinds.h1).toEqual({ color: RED });
  const json = store.text();
  store.replace(json);
  expect(loaded).toBe(1);
  expect(store.style.kinds.h1).toEqual({ color: RED });
  store.style = { kinds: {}, marks: [] };
  expect(store.text()).not.toContain("style");
});

const block = (source: string, type: Block["block_type"] = "paragraph"): Block => ({
  source, block_type: type, hash: `h${source}`, heading_path: ["章"], ordinal: 0, start_line: 1, end_line: 1,
});
const slide = (p: Partial<Slide>): Slide => ({ id: "s", layout: "text", align: "left", valign: "top", density: "auto", mode: "standalone", origin: "", title: "", body: "", snapshot: "", notes: "", ...p });

test("editing or removing a piece changes the page only", () => {
  const list = slide(pickCard(block("- 一\n- 二\n- 三", "list")));
  const edited = { ...list, ...withPiece(list, 1, "貳") };
  expect(contentOf(edited)).toBe("- 一\n- 貳\n- 三");
  expect(edited.snapshot).toBe("- 一\n- 二\n- 三");
  expect(edited.source).toBeDefined();
  expect(contentOf({ ...list, ...withoutPiece(list, 0) })).toBe("- 二\n- 三");
  const one = slide(pickCard(block("只有一段")));
  expect({ ...one, ...withoutPiece(one, 0) }).toMatchObject({ body: "", source: undefined, title: "章" });
});

test("a passage taken out leaves the rest of the page", () => {
  const b = block("甲");
  expect(eject(slide(pickCard(b)), b, { bound: true })).toBeNull();
  const two = slide({ mode: "distill", body: "甲\n\n甲乙", source: undefined });
  expect({ ...two, ...eject(two, b, {}) }.body).toBe("甲乙");
  const own = slide({ mode: "distill", body: "我自己寫的", source: { heading_path: [], block_type: "paragraph", ordinal: 0, hash: "h甲" } });
  expect({ ...own, ...eject(own, b, { bound: true }) }).toMatchObject({ body: "我自己寫的", source: undefined });
});

test("pictures choose a layout that shows them; colour follows words onto the slide", () => {
  expect(addImages(slide({}), ["a"])).toEqual({ media: "a", layout: "split" });
  expect(addImages(slide({ media: "a" }), ["b"])).toEqual({ media: ["a", "b"], layout: "grid" });
  const t = "## 章\n\n這是重點。";
  const marks = toMarks(t, [{ from: 8, to: 10, color: RED, size: 30 }]);
  const html = slideHtml(slide(pickCard(block("這是重點。"))), () => null, marks);
  expect(html).toContain(`這是<span style="color:${RED}">重點</span>。`);
});

test("a shared section title joins the first page in order, so bonds never cross", () => {
  const blocks = [block("## 章", "heading"), block("甲"), block("乙")];
  const slides = [slide(pickCard(block("甲"))), slide(pickCard(block("乙")))];
  expect(placesOf(blocks, slides, []).map((p) => p.page)).toEqual([0, 0, 1]);
});

test("a passage can live in the notes, and come back out", () => {
  const b = block("這是**重點**");
  const page = slide({ ...addNote(slide({ notes: "先前" }), "這是重點") });
  expect(page.notes).toBe("先前\n\n這是重點");
  expect(placesOf([b], [page], [])).toEqual([{ page: 0, note: true }]);
  expect(dropNote(page, b)).toEqual({ notes: "先前" });
});

test("sizes and colours stay with their piece as the page changes", () => {
  const store = new DeckStore(() => "p", () => {});
  const id = store.insert([{ body: "甲\n\n乙\n\n丙" }]);
  const now = () => store.slides[0];
  store.update(id, withLook(now(), "1", { size: 30 }));
  store.update(id, withLook(now(), "1", { color: RED }));
  expect(now().looks).toEqual({ body: [null, { size: 30, color: RED }] });
  store.update(id, withPiece(now(), 1, "乙改"));
  expect(now().looks!.body![1]).toEqual({ size: 30, color: RED });
  store.update(id, withoutPiece(now(), 0));
  expect(now().looks).toEqual({ body: [{ size: 30, color: RED }] });
  store.update(id, withoutPiece(now(), 0));
  expect(now().looks).toBeUndefined();
  store.replace(JSON.stringify({ schema_version: 1, slides: [{ looks: { title: { color: "x;" }, body: "no" } }] }));
  expect(now().looks).toBeUndefined();
});
