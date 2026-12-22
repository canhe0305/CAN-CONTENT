// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Analysis, Block, Comparison, HistoryItem } from "../src/api";
import { DeckStore, contentOf } from "../src/deck";

const main: Comparison = {
  related: true,
  left: ["甲", "乙", "丙"].map((text, i) => ({ text, start: i * 2 + 1, end: i * 2 + 1, level: null })),
  right: [
    { text: "甲", link: 0, same: true }, { text: "乙改", link: 1, same: false }, { text: "新", link: null, same: false },
  ].map((r, i) => ({ ...r, start: i, end: i, level: null, moved: false })),
};
vi.mock("../src/api", () => ({
  api: {
    historyCompare: async () => ({ main_then: "", slides_now: null, slides_then: null, main_changed: true, slides_changed: false }),
    compare: async () => main,
  },
}));
const { Version } = await import("../src/Version");
const { Slides } = await import("../src/Slides");

beforeAll(() => {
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

test("history: decide per passage, see the outcome on the left, then apply", async () => {
  const applied: string[] = [];
  const { host, click, buttons } = await show(
    <Version
      item={{ id: "1", timestamp: "2026-12-23T00:00:00Z", trigger: "manual", label: "" } as HistoryItem}
      revision={0} text={() => "甲\n\n乙\n\n丙\n"} asset={() => null} restore={async () => {}} close={() => {}} fail={(e) => { throw e; }}
      apply={async (next) => void applied.push(next)}
    />,
  );
  const left = () => [...host.querySelectorAll<HTMLElement>(".pane.left .passage")].map((e) => (e.dataset.gone ? "-" : e.dataset.incoming ? "+" : "") + e.querySelector(".text")!.textContent);
  const right = [...host.querySelectorAll(".pane.right .passage")];
  expect(left()).toEqual(["甲", "乙", "丙"]);
  expect(right.map((e) => (e as HTMLElement).dataset.kind)).toEqual(["same", "similar", "only"]);
  expect(buttons().some((b) => b.textContent === "套用到正文")).toBe(false);
  await click("遷入", right[2]);
  await click("換成這段", right[1]);
  expect(left()).toEqual(["甲", "-乙", "+乙改", "+新", "丙"]);
  await click("刪除", host.querySelector('[data-left="2"]')!);
  await click("套用到正文");
  expect(applied).toEqual(["甲\n\n乙改\n\n新\n"]);
  // 套用後回到未選擇的狀態
  expect(left()).toEqual(["甲", "乙", "丙"]);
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
  await click("從正文加入");
  await click("另開新頁", item(0));
  await again();
  expect(store.slides).toHaveLength(2);
  await click("加入這一頁", item(1));
  await again();
  expect(store.slides).toHaveLength(2);
  expect(contentOf(store.slides[1])).toBe("第一段\n\n第二段");
  // 兩段都在這一頁了，沒有按鈕能再加一次
  expect([buttons(item(0)), buttons(item(1))]).toEqual([[], []]);
  current = store.slides[0].id;
  await again();
  expect(buttons(item(0)).map((b) => b.textContent)).toEqual(["加入這一頁", "前往該頁"]);
});
