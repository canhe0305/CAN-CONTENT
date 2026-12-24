// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const heard = new Map<string, (e: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({ listen: async (name: string, f: (e: { payload: unknown }) => void) => (heard.set(name, f), () => heard.delete(name)) }));
const calls: unknown[][] = [];
let now: unknown = null;
const did = (name: string, back: () => unknown = () => undefined) => async (...a: unknown[]) => (calls.push([name, ...a]), back());
vi.mock("../src/shared/api", () => ({ api: { webOpen: did("open"), webNow: async () => now, webPlace: did("place"), webGo: did("go"), webWarm: async () => {}, webClose: did("close"), webLeave: did("leave"), openLink: did("outside"), webForget: did("forget") } }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } });
const { Web } = await import("../src/plugins/browser/Web");
const { Options } = await import("../src/plugins/browser/Options");
const { whereTo } = await import("../src/plugins/browser/address");
const { besides } = await import("../src/plugins");
const { turn } = await import("../src/plugins/plugin");

const page = { url: "https://a.edu/form", title: "表", loading: false, back: true, forward: false };
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
let over: Element | null = null;
let shut: (() => Promise<void>) | null = null;
beforeEach(() => {
  localStorage.clear(), (calls.length = 0), (now = null), (over = null), heard.clear();
  document.elementFromPoint = () => over ?? document.querySelector(".web-page");
  Element.prototype.getBoundingClientRect = () => ({ left: 600, top: 80, width: 500, height: 600, x: 600, y: 80, right: 1100, bottom: 680, toJSON() {} });
});
afterEach(async () => (await shut?.(), (shut = null)));
async function show(props: Partial<Parameters<typeof Web>[0]> = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const said: string[] = [];
  const draw = (more = {}) => act(async () => root.render(<Web go={null} notify={(t) => said.push(t)} fail={(e) => { throw e; }} close={() => said.push("closed")} {...props} {...more} />));
  await draw();
  await tick();
  shut = async () => (await act(async () => root.unmount()), host.remove());
  return { host, said, draw };
}
const at = { x: 600, y: 80, w: 500, h: 600 };

test("what is typed is an address or a search", () => {
  const to = (t: string) => whereTo(t, "bing");
  expect(["example.com", "a.edu/apply?id=1#x", "https://a.b/c", "localhost:3000/x", "中文.台灣"].map(to)).toEqual(["https://example.com", "https://a.edu/apply?id=1#x", "https://a.b/c", "http://localhost:3000/x", "https://中文.台灣"]);
  for (const words of ["博士 申請", "3.14", "me@a.edu", "javascript:alert(1)", "file:///etc", "what is a.b c"]) expect(to(words)).toBe(`https://www.bing.com/search?q=${encodeURIComponent(words)}`);
  expect(to("  ")).toBe(null);
});

test("it is only there when the plug-in is on", () => {
  expect(besides()).toBeUndefined();
  turn("browser", true);
  expect(besides()!.name()).toBe("網頁");
});

test("a half-filled page is hidden, not closed, and comes back as it was", async () => {
  now = page;
  await show();
  expect(calls).toEqual([["place", at]]);
  await shut!();
  shut = null;
  expect(calls.at(-1)).toEqual(["place", null]);
  expect(calls.some(([name]) => name === "open" || name === "close")).toBe(false);
});

test("it steps aside for anything the app draws on top", async () => {
  now = page;
  await show();
  const menu = document.body.appendChild(document.createElement("div"));
  over = menu;
  await tick();
  expect(calls.at(-1)).toEqual(["place", null]);
  over = null;
  menu.remove();
  await tick();
  expect(calls.at(-1)).toEqual(["place", at]);
});

test("a link in the document opens once, not again when the page is brought back", async () => {
  const go = { url: "https://b.edu", turn: 1 };
  await show({ go });
  expect(calls.filter(([n]) => n === "open")).toEqual([["open", "https://b.edu", at]]);
  await shut!();
  now = page;
  await show({ go });
  expect(calls.filter(([n]) => n === "open").length).toBe(1);
});

test("a page that cannot be reached says why and can be tried again", async () => {
  const { host, said } = await show({ go: { url: "https://c.edu/", turn: 2 } });
  await act(async () => heard.get("web-lost")!({ payload: "沒有網路" }));
  await tick();
  expect([host.querySelector("[role=alert]")!.textContent, calls.at(-1)]).toEqual(["這個網頁打不開沒有網路", ["place", null]]);
  await act(async () => host.querySelector<HTMLElement>('[aria-label="重新載入"]')!.click());
  expect(calls.filter(([n]) => n === "open").length).toBe(2);
  await act(async () => heard.get("web-saved")!({ payload: { name: "form.pdf", ok: true } }));
  expect(said).toEqual(["已下載到「下載」：form.pdf"]);
});

test("a page that died while it was put away is opened again", async () => {
  localStorage.setItem("browser", JSON.stringify({ url: "https://a.edu/form" }));
  now = { ...page, url: "" };
  await show();
  expect(calls.filter(([n]) => n === "open")).toEqual([["open", "https://a.edu/form", at]]);
});

test("a dead link leaves the half-filled page where it is", async () => {
  now = page;
  const { host, said } = await show();
  await act(async () => (heard.get("web")!({ payload: { ...page, url: "https://dead.edu/", loading: true } }), heard.get("web")!({ payload: page }), heard.get("web-lost")!({ payload: "連不上" })));
  await tick();
  expect([host.querySelector("[role=alert]"), said, calls.at(-1), host.querySelector("input")!.value]).toEqual([null, ["這個網頁打不開: 連不上"], ["place", at], "https://dead.edu/"]);
});

test("turning it off really closes the page; signing out asks first", async () => {
  turn("browser", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<Options />));
  const button = host.querySelector("button")!;
  await act(async () => button.click());
  expect([button.textContent, calls]).toEqual(["確定登出並清除？", []]);
  await act(async () => button.click());
  expect([button.textContent, calls]).toEqual(["已清除", [["forget"]]]);
  turn("browser", false);
  await act(async () => root.unmount());
  expect(calls.at(-1)).toEqual(["close"]);
  host.remove();
});

test("reload after a crash goes back to the page that was there", async () => {
  now = page;
  const { host } = await show();
  await act(async () => (heard.get("web")!({ payload: { ...page, url: "https://a.edu/step2" } }), heard.get("web")!({ payload: { ...page, url: "" } }), heard.get("web-lost")!({ payload: "當掉了" })));
  await act(async () => host.querySelector<HTMLButtonElement>("[aria-label=重新載入]")!.click());
  expect(calls.filter(([n]) => n === "open" || n === "go")).toEqual([["open", "https://a.edu/step2", at]]);
});

test("× really closes it: the panel goes only once the page agreed, and next time starts empty", async () => {
  now = page;
  localStorage.setItem("browser", JSON.stringify({ url: page.url }));
  const { host, said } = await show();
  await act(async () => host.querySelector<HTMLButtonElement>("[aria-label=關閉網頁]")!.click());
  expect([calls.at(-1), said]).toEqual([["leave"], []]);
  await act(async () => heard.get("web-closed")!({ payload: null }));
  expect([said, JSON.parse(localStorage.getItem("browser")!).url]).toEqual([["closed"], ""]);
  await shut!();
  now = null;
  calls.length = 0;
  await show();
  expect(calls.filter(([n]) => n === "open")).toEqual([]);
});
