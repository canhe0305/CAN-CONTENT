// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Analysis, Block, Comparison } from "../src/api";
import { Editor } from "../src/editor";
import { DeckStore, contentOf } from "../src/deck";

const main: Comparison = {
  related: true,
  left: ["甲", "乙", "丙"].map((text, i) => ({ text, start: i * 2 + 1, end: i * 2 + 1, level: null })),
  right: [
    { text: "甲", link: 0, same: true }, { text: "乙改", link: 1, same: false }, { text: "新", link: null, same: false },
  ].map((r, i) => ({ ...r, start: i, end: i, level: null, moved: false })),
};
vi.mock("../src/api", () => ({ api: { compare: async (text: string) => ({ ...main, right: main.right.map((r) => ({ ...r, same: r.same || text.includes(r.text) })) }) } }));
const { Beside } = await import("../src/Beside");
const { Slides } = await import("../src/Slides");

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
    <Beside item={{ id: "1", name: "舊", text: "" }} view="doc" editor={editor} deck="" current={-1} select={() => {}} asset={() => null} fail={(e) => { throw e; }} />,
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

test("slides: picking adds to the current page, and never the same passage twice", async () => {
  const block = (source: string, n: number): Block => ({
    source, block_type: "paragraph", hash: `h${n}`, heading_path: ["章"], ordinal: n, start_line: n, end_line: n,
  });
  const analysis: Analysis = { blocks: [block("第一段", 0), block("第二段", 1)], stats: { words: 0, minutes: 0 }, links: [] };
  const store = new DeckStore(() => "p", () => {});
  let current: string | null = store.insert([{ title: "封面", layout: "cover" }]);
  const view = () => (
    <Slides store={store} analysis={analysis} asset={() => null} current={current} select={(id) => (current = id)} follow={() => {}} present={() => {}} fail={() => {}} />
  );
  const { host, root, click, buttons } = await show(view());
  const again = () => act(async () => root.render(view()));
  const item = (i: number) => host.querySelectorAll(".picker li")[i];
  await click("正文");
  await click("＋", item(0));
  await again();
  expect(store.slides).toHaveLength(2);
  await act(async () => item(1).querySelector<HTMLElement>(".block")!.click());
  await again();
  expect(store.slides).toHaveLength(2);
  expect(contentOf(store.slides[1])).toBe("第一段\n\n第二段");
  // 兩段都在這一頁了，不能再加一次
  expect([0, 1].map((i) => buttons(item(i)).map((b) => b.disabled))).toEqual([[true], [true]]);
  current = store.slides[0].id;
  await again();
  // 在別頁：可以加進這頁，角落的數字帶你過去
  expect(buttons(item(0)).map((b) => b.textContent)).toEqual(["第一段", "2"]);
});
