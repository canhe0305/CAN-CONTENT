// @vitest-environment jsdom
import { undo, undoDepth } from "@codemirror/commands";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Editor } from "../src/editor/editor";
import { Session } from "../src/shared/session";
import { saveEvery, setSaveEvery, setUndoSteps, undoSteps } from "../src/shared/writing";
import { DeckStore } from "../src/slides/deck";

beforeEach(() => void (localStorage.clear(), vi.useFakeTimers()));
afterEach(() => void vi.useRealTimers());

function open(merge = false) {
  const saved: string[] = [];
  const buf = { value: "", text: () => buf.value, replace: (t: string) => void (buf.value = t) };
  const s = new Session("/r", "main", { text: "", sha: "0" }, buf, () => {}, () => {}, {
    write: async (t) => (saved.push(t), { status: "saved", sha: t } as never),
    ...(merge ? { merge: () => {} } : {}),
  });
  return { s, saved, type: (t: string) => ((buf.value = t), s.edited()) };
}

test("saving waits as long as chosen, and leaving never waits", async () => {
  setSaveEvery("30");
  const { s, saved, type } = open();
  type("一");
  await vi.advanceTimersByTimeAsync(20_000);
  type("一二");
  await vi.advanceTimersByTimeAsync(9_000);
  expect(saved).toEqual([]);
  // 一直寫也照三十秒存，不會往後延
  await vi.advanceTimersByTimeAsync(1_100);
  expect(saved).toEqual(["一二"]);
  type("一二三");
  expect(await s.flush()).toBe(true);
  expect(saved.at(-1)).toBe("一二三");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(saved.length).toBe(2);
});

test("choosing a shorter time counts at once; Daily is always saved right away", async () => {
  setSaveEvery("60");
  const { saved, type } = open();
  type("字");
  const daily = open(true);
  daily.type("日記");
  await vi.advanceTimersByTimeAsync(400);
  expect([saved, daily.saved]).toEqual([[], ["日記"]]);
  setSaveEvery("0");
  await vi.advanceTimersByTimeAsync(400);
  expect(saved).toEqual(["字"]);
});

test("nonsense in storage falls back to saving right away and 500 steps", () => {
  localStorage.setItem("save-every", "99999");
  localStorage.setItem("undo-steps", "abc");
  expect([saveEvery(), undoSteps()]).toEqual([0, 500]);
});

test("the slides undo as many steps as chosen", () => {
  const go = (n: number) => {
    const d = new DeckStore(() => "p", () => {});
    for (let i = 0; i < 260; i++) d.insert([{ title: String(i) }]);
    for (let i = 0; i < n; i++) d.step("undo");
    return d.slides.length;
  };
  expect(go(300)).toBe(0);
  setUndoSteps("100");
  expect(go(300)).toBe(160);
});

test("the text undoes as many steps as chosen, and changing it keeps what is there", () => {
  const e = new Editor(document.body.appendChild(document.createElement("div")), { changed() {}, asset: () => null, open() {} } as never);
  const view = (e as unknown as { view: import("@codemirror/view").EditorView }).view;
  e.reset("");
  const type = () => {
    vi.advanceTimersByTime(1000);
    view.dispatch({ changes: { from: view.state.doc.length, insert: "字" } });
  };
  for (let i = 0; i < 300; i++) type();
  expect(undoDepth(view.state)).toBe(300);
  setUndoSteps("1000");
  expect(undoDepth(view.state)).toBe(300);
  for (let i = 0; i < 300; i++) undo(view);
  expect(view.state.doc.toString()).toBe("");
});
