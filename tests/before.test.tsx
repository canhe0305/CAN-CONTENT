// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { HistoryItem, TreeNode } from "../src/shared/api";

const heard = new Map<string, () => void>();
let calls: [string, ...unknown[]][] = [];
const log = (name: string, give: (...a: never[]) => unknown = () => undefined) => async (...a: unknown[]) => (calls.push([name, ...a]), give(...(a as never[])));
const DAILY = "/v/Daily";
const at = (days: number, h: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, h, 5).toISOString(); };
const moment = (id: string, timestamp: string, more: Partial<HistoryItem> = {}): HistoryItem => ({ id, timestamp, label: "", trigger: "auto", main_changed: true, slides_changed: false, restorable: true, ...more });
let history: HistoryItem[] = [];
let nodes: TreeNode[] = [];
let kept: { id: string | null; text: string };
const leaf = (name: string, path: string, kind: TreeNode["kind"], children: TreeNode[] = []): TreeNode => ({ name, path, kind, children, time: kind === "version" ? Date.now() : null });

vi.mock("@tauri-apps/api/event", () => ({ listen: async (name: string, f: () => void) => (heard.set(name, f), () => {}), emit: async () => {} }));
vi.mock("@tauri-apps/api/window", () => ({ getAllWindows: async () => [{ label: "main" }], getCurrentWindow: () => ({ label: "main", onCloseRequested: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null, save: async () => null }));
vi.mock("../src/shared/api", async (original) => ({
  ...(await original<typeof import("../src/shared/api")>()),
  assetUrl: () => null,
  api: {
    initialPath: async () => "/v/報告",
    libraries: async () => [{ path: "/v", name: "v", missing: false, current: true }],
    tree: async () => nodes,
    listDir: async () => [],
    open: log("open", (path: string) => ({ root: path, name: path, is_note: false, main_path: path, main: { text: `# ${path}\n`, sha: "a" }, slides: { text: null, sha: null }, slides_error: null })),
    save: async (_: string, __: string, text: string) => ({ status: "saved", sha: text }),
    analyze: async () => ({ blocks: [], stats: { words: 0, minutes: 0 }, links: [] }),
    align: async () => ({ left: [], right: [], related: true }),
    compare: async () => ({ left: [], right: [], related: true }),
    history: async () => history,
    historyCompare: log("historyCompare", () => ({ main_then: "以前\n", main_changed: true, slides_changed: false, slides_now: null, slides_then: null })),
    versionAt: log("versionAt", () => kept),
    keepVersion: log("keepVersion", () => false),
    openOriginal: log("openOriginal"),
    duplicate: log("duplicate", () => "/v/報告 2"),
    create: log("create", () => "/v/述職"),
    createNote: log("createNote", () => "/v/未命名.md"),
    stash: async (f: File) => `/tmp/${f.name}`,
    importParse: async () => [],
    importCancel: async () => {},
    dropEmpty: async () => {},
    daily: async () => ({ root: DAILY, text: "", sha: null }),
    dailyOpen: log("dailyOpen", () => DAILY),
    dailyPlaces: async () => ({ current: "/v", all: ["/v", "/庫"] }),
    dailyMove: log("dailyMove", () => ({ root: "/庫/Daily" })),
    hotkey: async () => true,
    language: async () => {},
  },
}));
const { App } = await import("../src/app/App");
const { dayName } = await import("../src/versions/History");

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
  Object.assign(document, { fonts: { ready: Promise.resolve() } });
});
beforeEach(() => {
  localStorage.clear();
  calls = [];
  kept = { id: null, text: "我改過的\n" };
  const versions = [7, 6, 5, 4, 3, 2, 1].map((n) => leaf(`版本 ${n}`, `/v/報告/版本 ${n}.md`, "version"));
  nodes = [leaf("Daily", DAILY, "bundle"), leaf("報告", "/v/報告", "bundle", [...versions, leaf("報告（原版）.docx", "/v/報告/報告（原版）.docx", "original")]), leaf("另一份.md", "/v/另一份.md", "note", [leaf("版本 1", "/v/另一份 版本/版本 1.md", "version")])];
  history = [moment("c", at(0, 9), { trigger: "before_delete" }), moment("b", at(1, 20), { label: "版本 7", trigger: "version" }), moment("a", at(1, 8)), moment("z", at(1, 7), { trigger: "before_import", main_changed: false })];
});
let unmount = async () => {};
afterEach(() => unmount());

const pause = (ms = 20) => act(() => new Promise((r) => setTimeout(r, ms)));
async function show() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  unmount = async () => (await act(async () => root.unmount()), host.remove());
  await act(async () => root.render(<App />));
  await pause();
  const rows = () => [...host.querySelectorAll<HTMLElement>(".tree-row")];
  const row = (name: string) => rows().find((r) => (r.querySelector(".tree-name") ?? r).textContent === name)!;
  const press = async (el: HTMLElement) => (await act(async () => el.click()), await pause());
  const names = () => rows().map((r) => (r.querySelector(".tree-name") ?? r).textContent);
  const menu = async (name: string) => (await act(async () => void row(name).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))), [...document.querySelectorAll<HTMLElement>("[role=menuitem]")]);
  return { host, row, press, names, menu };
}
const did = (name: string) => calls.filter(([n]) => n === name).map(([, ...a]) => a);

test("versions sit under the open document, the latest first, with the original last", async () => {
  const { row, press, names, host } = await show();
  const mine = ["版本 7", "版本 6", "版本 5", "版本 4", "版本 3", "更早的 2 版", "Word 原版"];
  expect(names()).toEqual(["Daily", "報告", ...mine, "另一份.md"]);
  // 收起來、再攤開；沒開著的預設收著
  await press(row("報告").querySelector<HTMLElement>(".tree-mark")!);
  expect(names()).toEqual(["Daily", "報告", "另一份.md"]);
  await press(row("報告").querySelector<HTMLElement>(".tree-mark")!);
  await press(row("另一份.md").querySelector<HTMLElement>(".tree-mark")!);
  expect(names()).toEqual(["Daily", "報告", ...mine, "另一份.md", "版本 1"]);
  expect(did("open")).toHaveLength(1);
  await press(row("Word 原版"));
  expect(did("openOriginal")).toEqual([["/v/報告/報告（原版）.docx"]]);
  await press(row("更早的 2 版"));
  expect(host.querySelector("main > .history")).not.toBeNull();
});

test("a version opens beside the text; one that was edited is only a reference", async () => {
  const { row, press, host } = await show();
  kept = { id: "b", text: "" };
  await press(row("版本 7"));
  expect(did("historyCompare")).toEqual([["b"]]);
  const names = () => [...host.querySelectorAll(".beside .page-name > *")].map((e) => e.textContent).filter(Boolean);
  expect(names()).toEqual(expect.arrayContaining(["版本 7", "還原"]));
  kept = { id: null, text: "我改過的\n" };
  await press(row("版本 6"));
  expect(names()).toContain("版本 6");
  expect(names()).not.toContain("還原");
  // 別份文件底下的，先打開那一份
  await press(row("另一份.md").querySelector<HTMLElement>(".tree-mark")!);
  await press(row("版本 1"));
  expect(did("open").at(-1)).toEqual(["/v/另一份.md"]);
  expect(did("versionAt").at(-1)).toEqual(["/v/另一份 版本/版本 1.md"]);
});

test("going back lists every moment by day; there is nothing to name or save", async () => {
  const { host, press } = await show();
  expect([...host.querySelectorAll("header button")].map((b) => b.textContent)).not.toContain("版本");
  await act(async () => heard.get("go-back")!());
  await pause();
  const panel = host.querySelector(".history")!;
  expect([...panel.querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["今天", "昨天"]);
  expect([...panel.querySelectorAll(".row")].map((r) => r.textContent)).toEqual(["09:05刪除前", "20:05版本 7", "08:05"]);
  expect(panel.querySelector("input")).toBeNull();
  await press(panel.querySelector<HTMLElement>(".row")!);
  expect(host.querySelector(".beside b")!.textContent).toBe("今天 09:05");
  await press(host.querySelector<HTMLElement>(".beside .back")!);
  await press(host.querySelector<HTMLElement>(".history .page-name button")!);
  expect(host.querySelector(".history")).toBeNull();
  expect(dayName("2025-03-04T08:00:00", new Date("2026-12-24T09:00:00"))).toBe("2025年3月4日");
  expect(dayName("2026-12-31T23:59:00", new Date("2027-01-01T00:01:00"))).toBe("昨天");
});

test("Daily stays on top, opens in full, and leads back to where one was", async () => {
  const { host, row, press, names } = await show();
  expect(names().filter((n) => n === "Daily")).toHaveLength(1);
  await press(row("Daily"));
  expect(did("dailyOpen")).toHaveLength(1);
  expect(row("Daily").dataset.active).toBe("true");
  expect(host.querySelector(".app")!.getAttribute("data-daily")).toBe("true");
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", metaKey: true, bubbles: true })));
  await pause();
  expect(did("open").at(-1)).toEqual(["/v/報告"]);
  // 放著別的筆記的 Daily 資料夾不藏起來
  nodes = [leaf("Daily", DAILY, "folder"), ...nodes.slice(1)];
  await act(async () => heard.get("library")!());
  await pause();
  expect(names().filter((n) => n === "Daily")).toHaveLength(2);
});

test("Daily can live in another folder, and stays open through the move", async () => {
  const { host, row, press } = await show();
  await press(row("Daily"));
  await act(async () => heard.get("settings")!());
  await pause();
  const pick = host.querySelector<HTMLSelectElement>("select[aria-label='Daily 放在']")!;
  expect([...pick.options].map((o) => o.text)).toEqual(["v", "庫"]);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(pick, "/庫");
    pick.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await pause();
  expect(did("dailyMove")).toEqual([["/庫"]]);
  expect(did("open").at(-1)).toEqual(["/庫/Daily"]);
  expect(host.querySelector<HTMLElement>(".tree-daily")!.title).toBe("/庫/Daily");
});

test("a dropped Word file becomes its own folder and leaves the open text alone", async () => {
  const { host } = await show();
  const e = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files: [new File(["x"], "述職.docx")] } });
  await act(async () => void host.querySelector(".cm-content")!.dispatchEvent(e));
  await pause(40);
  expect(did("create")).toEqual([["述職"]]);
  expect(did("createNote")).toEqual([]);
  expect(did("open").at(-1)).toEqual(["/v/述職"]);
  expect(host.querySelector("dialog.import")).not.toBeNull();
});

test("the menu keeps a version, duplicates, and spares Daily", async () => {
  const { menu, press, host } = await show();
  const text = (all: HTMLElement[]) => all.map((b) => b.textContent);
  expect(text(await menu("Daily"))).toEqual(["回到之前", "顯示位置"]);
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  let items = await menu("報告");
  expect(text(items)).toEqual(expect.arrayContaining(["回到之前", "留成一版", "複製一份"]));
  await press(items.find((b) => b.textContent === "留成一版")!);
  expect(host.textContent).toContain("和已有的一版一樣");
  expect(text(await menu("版本 7"))).toEqual(["顯示位置", "移到垃圾桶"]);
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  items = await menu("報告");
  await press(items.find((b) => b.textContent === "複製一份")!);
  expect(did("open").at(-1)).toEqual(["/v/報告 2"]);
});

test("Backspace with nothing left to delete never means the previous page", async () => {
  const { host } = await show();
  const press = (el: Element, more: object = {}) => {
    const e = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true, ...more });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const box = host.appendChild(document.createElement("textarea"));
  expect(press(box)).toBe(true);
  box.value = "字";
  expect(press(box)).toBe(false);
  // 注音還在組字時是輸入法的事
  box.value = "";
  expect(press(box, { isComposing: true })).toBe(false);
  expect(press(host.querySelector(".tree")!)).toBe(true);
  expect(press(host.querySelector(".cm-content")!)).toBe(true);
});
