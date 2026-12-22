// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, test, vi } from "vitest";

const slides = JSON.stringify({ schema_version: 1, slides: [{ id: "s-001", title: "一" }, { id: "s-002", title: "二" }] });
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null, save: async () => null }));
vi.mock("../src/api", () => ({
  assetUrl: () => null,
  api: {
    initialPath: async () => "/p",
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

test("switching views with a drawer open never leaves panels behind", async () => {
  const errors = vi.spyOn(console, "error");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  const click = (name: string) =>
    act(async () => [...host.querySelectorAll<HTMLElement>("header button")].find((b) => b.textContent === name)!.click());
  const panels = () => ["slides", "history", "settings"].map((c) => host.querySelectorAll(`main > .${c}`).length);
  for (const drawer of ["版本歷史", "設置"]) {
    await click(drawer);
    for (let i = 0; i < 3; i++) {
      await click("投影片");
      await act(async () => host.querySelectorAll<HTMLElement>(".thumb")[i % 2].click());
      expect(panels()[0]).toBe(1);
      await click("文檔");
      expect(panels()[0]).toBe(0);
    }
  }
  expect(errors.mock.calls.filter((c) => /same key/.test(String(c[0])))).toEqual([]);
  await act(async () => root.unmount());
});
