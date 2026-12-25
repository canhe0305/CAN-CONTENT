// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Analysis, Block, Comparison } from "../src/shared/api";
import { Editor } from "../src/editor/editor";
import { DeckStore, contentOf } from "../src/slides/deck";

const main: Comparison = {
  related: true,
  left: ["甲", "乙", "丙"].map((text, i) => ({ text, start: i * 2 + 1, end: i * 2 + 1, level: null })),
  right: [
    { text: "甲", link: 0, same: true }, { text: "乙改", link: 1, same: false }, { text: "新", link: null, same: false },
  ].map((r, i) => ({ ...r, start: i, end: i, level: null, moved: false })),
};
vi.mock("../src/shared/api", () => ({ api: { compare: async (text: string) => ({ ...main, right: main.right.map((r) => ({ ...r, same: r.same || text.includes(r.text) })) }) } }));
const { Beside } = await import("../src/versions/Beside");
const { Slides } = await import("../src/slides/Slides");

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} },
    CSS: {},
  });
  Object.assign(document, { fonts: { ready: Promise.resolve() } });
});
let unmount = () => {};
afterEach(() => unmount());

async function show(node: React.ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(node));
  const buttons = (within: Element = host) => [...within.querySelectorAll("button")];
  const click = (name: string, within?: Element) =>
    act(async () => buttons(within).find((b) => b.textContent === name && !b.disabled)!.click());
  return { host, root, buttons, click };
}

test("reference: the left stays the live editor; the right is only copied from or cleared", async () => {
  const editor = new Editor(document.body.appendChild(document.createElement("div")), { edited() {}, asset: () => null, open() {}, paste: async () => null });
  editor.reset("甲\n\n乙\n\n丙\n");
  const { host } = await show(
    <Beside item={{ id: "1", name: "舊", text: "" }} view="doc" editor={editor} deck="" asset={() => null} fail={(e) => { throw e; }} />,
  );
  const right = () => [...host.querySelectorAll<HTMLElement>(".passage")].map((e) => `${e.querySelector(".text")!.textContent}:${e.dataset.kind}`);
  const press = (n: number, name: string) => act(async () => host.querySelectorAll(".passage")[n].querySelector<HTMLElement>(name)!.click());
  expect(right()).toEqual(["甲:same", "乙改:similar", "新:only"]);
  await press(2, ".take");
  expect(editor.text()).toBe("甲\n\n乙\n\n新\n\n丙\n");
  // 在左邊寫字，右邊跟著變；左邊從不被改寫
  await act(async () => new Promise((r) => setTimeout(r, 200)));
  expect(right()).toEqual(["甲:same", "乙改:similar", "新:same"]);
  await press(1, ".clear");
  expect(right()).toEqual(["甲:same", "新:same"]);
  expect(editor.text()).toBe("甲\n\n乙\n\n新\n\n丙\n");
  await act(async () => host.querySelector(".passages")!.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true })));
  expect(right()).toEqual(["甲:same", "乙改:similar", "新:same"]);
});

test("slides: passages join the page they are on, loose ones get a plug, and the text stays editable", async () => {
  const block = (source: string, n: number): Block => ({
    source, block_type: "paragraph", hash: `h${source}`, heading_path: ["章"], ordinal: n, start_line: n * 2 + 1, end_line: n * 2 + 1,
  });
  const text = "第一段\n\n第二段\n\n第三段\n";
  const editor = new Editor(document.body.appendChild(document.createElement("div")), { edited() {}, asset: () => null, open() {}, paste: async () => null });
  editor.reset(text);
  let analysis = { text, blocks: ["第一段", "第二段", "第三段"].map(block), stats: { words: 0, minutes: 0 }, links: [] } as Analysis & { text: string };
  const store = new DeckStore(() => "p", () => {});
  let current: string | null = store.insert([{ title: "封面", layout: "cover" }]);
  const view = () => (
    <Slides store={store} editor={editor} analysis={analysis} asset={() => null} current={current} select={(id) => (current = id)} newPage={() => {}} pickImages={async () => []} saveImages={async () => []} follow={() => {}} fail={() => {}} />
  );
  const { host, root } = await show(view());
  const again = () => act(async () => root.render(view()));
  const plugs = () => [...host.querySelectorAll<HTMLElement>(".plugs button:not(.placed):not(.far)")];
  const joined = () => editor.boxes().filter((b) => !b.same).map((b) => [b.id + 1, text.slice(b.from, b.to)]);
  await act(async () => plugs()[2].click());
  await act(async () => [...host.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent === "新的一頁")!.click());
  await again();
  expect(joined()).toEqual([[2, "第三段"]]);
  // 新頁依正文順序就位，不是接在目前這頁後面
  await act(async () => plugs()[0].click());
  await act(async () => [...host.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent === "新的一頁")!.click());
  await again();
  expect(store.slides.map((s) => contentOf(s))).toEqual(["", "第一段", "第三段"]);
  expect(current).toBe(store.slides[1].id);
  // 拖到某一頁裡
  const point = (type: string, on: EventTarget, x: number) =>
    act(async () => void on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 0 })));
  const page = host.querySelector('[data-page="1"]')!;
  document.elementFromPoint = () => page;
  await point("pointerdown", plugs()[0], 0);
  await point("pointermove", window, 40);
  expect(page.hasAttribute("data-target")).toBe(true);
  await point("pointerup", window, 40);
  await again();
  expect(contentOf(store.slides[1])).toBe("第一段\n\n第二段");
  expect(joined()).toEqual([[2, "第一段\n\n第二段"], [3, "第三段"]]);
  expect(plugs()).toHaveLength(0);
  // 後來放進這一頁的那一段改了：這頁標出來，兩段並排，點新的就換
  const kept = analysis;
  const id = store.slides[1].id;
  analysis = { ...analysis, blocks: [analysis.blocks[0], block("第二段改寫", 1), analysis.blocks[2]], links: [{ id, status: "matched", block: 0 }, { id: `${id}\n0`, status: "modified", block: 1 }] as Analysis["links"] };
  await act(async () => host.querySelector<HTMLElement>('[data-page="1"] .thumb')!.click());
  await again();
  expect(host.querySelector('[data-page="1"]')!.getAttribute("data-status")).toBe("modified");
  const pair = () => [...host.querySelectorAll<HTMLElement>(".pair button")];
  expect(pair().map((b) => b.textContent)).toEqual(["第二段", "第二段改寫"]);
  await act(async () => pair()[1].click());
  await again();
  expect([contentOf(store.slides[1]), pair().length, host.querySelector("[data-status]")]).toEqual(["第一段\n\n第二段改寫", 0, null]);
  await act(async () => store.step("undo"));
  analysis = kept;
  await again();
  // 原文改過、內容已對不上時，仍連到取自它的那頁
  analysis = { ...analysis, blocks: [...analysis.blocks.slice(0, 2), block("第三段改寫", 2)], links: [{ id: store.slides[2].id, status: "modified", block: 2 } as Analysis["links"][number]] };
  await again();
  expect(joined()).toHaveLength(2);
  await act(async () => host.querySelector<HTMLElement>('[data-page="2"] .thumb')!.click());
  expect(current).toBe(store.slides[2].id);
  // 從正文旁邊拿出來：由這段而來的頁整頁不需要了
  await act(async () => host.querySelectorAll<HTMLElement>(".plugs .placed")[1].click());
  await again();
  expect(store.slides.map((s) => contentOf(s))).toEqual(["", "第一段\n\n第二段"]);
  expect(editor.text()).toBe(text);
  // 選取好幾段：＋ 收成一個，合成一頁；原本在別頁的搬過來，只算一步撤銷
  const was = store.text();
  const view2 = EditorView.findFromDOM(document.querySelectorAll<HTMLElement>(".cm-editor")[document.querySelectorAll(".cm-editor").length - 1])!;
  await act(async () => view2.dispatch({ selection: { anchor: 1, head: text.length - 1 } }));
  expect(plugs()).toHaveLength(1);
  await act(async () => host.querySelector<HTMLElement>("[data-span] button")!.click());
  await act(async () => [...host.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent === "合成一頁")!.click());
  await again();
  expect(store.slides.map((s) => contentOf(s))).toEqual(["", "第一段\n\n第二段\n\n第三段改寫"]);
  expect(host.querySelector("[data-span]")).toBeNull();
  await act(async () => store.step("undo"));
  expect(store.text()).toBe(was);
  // 選著文末幾段時把它們刪掉：正文變短，舊的選取指不到東西，整個畫面曾經因此消失
  await again();
  await act(async () => view2.dispatch({ selection: { anchor: 1, head: text.length - 1 } }));
  expect(host.querySelector("[data-span]")).not.toBeNull();
  await act(async () => view2.dispatch({ changes: { from: 3, to: text.length }, selection: { anchor: 3 } }));
  analysis = { ...analysis, text: editor.text(), blocks: [block("第一段", 0)], links: [] };
  await again();
  expect(host.querySelector(".slides")).not.toBeNull();
  expect(host.querySelector("[data-span]")).toBeNull();
});

test("after an outside edit only what changed is listed, and each piece goes back on its own", async () => {
  const editor = new Editor(document.body.appendChild(document.createElement("div")), { edited() {}, asset: () => null, open() {}, paste: async () => null });
  editor.reset("甲\n\n乙\n\n丙\n");
  const { host } = await show(<Beside before item={{ id: "2", name: "", text: "" }} view="doc" editor={editor} deck="" asset={() => null} fail={(e) => { throw e; }} />);
  const kinds = () => [...host.querySelectorAll<HTMLElement>(".passage")].map((e) => `${e.querySelector(".text")!.textContent}:${e.dataset.kind}`);
  expect(kinds()).toEqual(["乙改:similar", "＋ 丙:added", "新:only"]);
  const take = (n: number) => act(async () => host.querySelectorAll<HTMLElement>(".take")[n].click());
  await take(1);
  expect(editor.text()).toBe("甲\n\n乙\n\n");
  await take(0);
  expect(editor.text()).toBe("甲\n\n乙改\n\n");
});
