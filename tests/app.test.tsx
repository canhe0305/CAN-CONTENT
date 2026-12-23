// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, test, vi } from "vitest";

let start: string | null = "/p";
const slides = JSON.stringify({ schema_version: 1, slides: [{ id: "s-001", title: "一" }, { id: "s-002", title: "二" }] });
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null, save: async () => null }));
vi.mock("../src/api", () => ({
  assetUrl: () => null,
  api: {
    initialPath: async () => start,
    remember: async () => {},
    papers: async () => [{ path: "/p", name: "x", text: "![](a.png)\n\n# **甲**文\n\n內容", cover: "", modified: 1 }],
    open: async () => ({ root: "/p", name: "p", main: { text: "# 甲\n", sha: "a" }, slides: { text: slides, sha: "b" }, slides_error: null }),
    analyze: async () => ({ blocks: [], stats: { words: 0, minutes: 0 }, links: [] }),
    history: async () => [],
  },
}));
const { App } = await import("../src/App");

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } });
  Object.assign(document, { fonts: { ready: Promise.resolve() } });
});

test("the text stays put; the right side holds one thing at a time", async () => {
  const errors = vi.spyOn(console, "error");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  const click = (name: string) =>
    act(async () => [...host.querySelectorAll<HTMLElement>("header button")].find((b) => b.textContent === name)!.click());
  const right = () => ["slides", "history:not(.settings)", "settings"].flatMap((c) => [...host.querySelectorAll(`main > .${c}`)].map(() => c.split(":")[0]));
  const text = host.querySelector(".cm-content");
  for (let i = 0; i < 3; i++) {
    await click("歷史");
    expect(right()).toEqual(["history"]);
    await click("投影片");
    expect(right()).toEqual(["slides"]);
    await act(async () => host.querySelectorAll<HTMLElement>(".thumb")[i % 2].click());
    await click("設置");
    expect(right()).toEqual(["settings"]);
    await click("設置");
    expect(right()).toEqual([]);
    // 始終是同一個可以編輯的正文
    expect(host.querySelector(".cm-content")).toBe(text);
    expect(host.querySelector<HTMLElement>(".editor")!.hidden).toBe(false);
  }
  expect(errors.mock.calls.filter((c) => /same key/.test(String(c[0])))).toEqual([]);
  await act(async () => root.unmount());
});

test("home is where it starts, and the way back", async () => {
  start = null;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  expect(host.querySelector(".caption")!.textContent).toBe("甲文");
  expect(host.querySelector<HTMLElement>(".editor")!.hidden).toBe(true);
  await act(async () => host.querySelector<HTMLElement>(".paper")!.click());
  expect(host.querySelector(".home")).toBeNull();
  expect(host.querySelector(".project")!.textContent).toBe("甲");
  expect([...host.querySelectorAll("header button")].at(-1)!.textContent).toBe("設置");
  await act(async () => host.querySelector<HTMLElement>(".brand")!.click());
  expect(host.querySelector(".home")).not.toBeNull();
  await act(async () => root.unmount());
});
