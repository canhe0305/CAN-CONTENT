// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, test, vi } from "vitest";

let start: string | null = "/p.md";
let at = 0;
let treeData = [{ name: "notes", path: "/docs/CAN CONTENT/notes", kind: "folder", children: [{ name: "p.md", path: "/p.md", kind: "note", children: [] }] }];
const entered: [string, boolean][] = [];
const [made, parsed]: string[][] = [[], []];
const heard = new Map<string, () => void>();
const slides = JSON.stringify({ schema_version: 1, slides: [{ id: "s-001", title: "一" }, { id: "s-002", title: "二" }] });
vi.mock("@tauri-apps/api/event", () => ({ listen: async (name: string, f: () => void) => (heard.set(name, f), () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) }));
let answer: (path: null) => void;
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: () => new Promise((r) => (answer = r)), save: async () => "/work/課程" }));
vi.mock("../src/shared/api", async (original) => ({
  ...(await original<typeof import("../src/shared/api")>()),
  assetUrl: () => null,
  api: {
    initialPath: async () => start,
    remember: async () => {},
    libraries: async () => ["/docs/CAN CONTENT", "/work/課程"].map((path, i) => ({ path, name: path.split("/").pop()!, missing: false, current: i === at })),
    places: async () => [["桌面", "/desk"]],
    browse: async (path: string) => ({ path, trail: [{ name: "work", path, document: false }], folders: [{ name: "丙", path: "/work/丙", document: true }], files: [] }),
    newLibrary: async (parent: string, name: string) => void (entered.push([`${parent}/${name}`, true]), (at = 1)),
    enterLibrary: async (path: string, create: boolean) => void (entered.push([path, !!create]), (at = 1)),
    tree: async () => treeData,
    listDir: async (path: string) => (path.endsWith("/notes") ? treeData[0]?.children ?? [] : []),
    createNote: async (name: string) => (made.push(name), "/new.md"),
    createFolder: async () => "/new-dir",
    renameEntry: async (_path: string, name: string) => `/${name}.md`,
    trashEntry: async () => {},
    create: async (name: string) => (made.push(name), "/new"),
    stash: async (f: File, i: number) => `/tmp/${i}/${f.name}`,
    importBytes: async () => "_assets/img-00000000.png",
    importParse: async (files: { path: string }[]) => (parsed.push(...files.map((f) => f.path)), []),
    importCancel: async () => {},
    save: async () => ({ status: "saved", sha: "c" }),
    papers: async () => [{ path: "/p.md", name: "p.md", text: "# 甲\n\n內容", cover: "", modified: 1 }],
    open: async (path: string) => ({ root: path, name: path.split("/").pop()!, is_note: true, main_path: path, main: { text: "# 甲\n", sha: "a" }, slides: { text: slides, sha: "b" }, slides_error: null }),
    analyze: async () => ({ blocks: [], stats: { words: 0, minutes: 0 }, links: [] }),
    history: async () => [],
    daily: async () => ({ root: "/docs/CAN CONTENT/Daily", text: "", sha: null }),
    dailyPlaces: async () => ({ current: "/docs/CAN CONTENT", all: ["/docs/CAN CONTENT", "/work/課程"] }),
    hotkey: async () => true,
    language: async () => {},
  },
}));
const { App } = await import("../src/app/App");

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
  Object.assign(document, { fonts: { ready: Promise.resolve() } });
});

test("the text stays put; the right side holds one thing at a time", async () => {
  const errors = vi.spyOn(console, "error");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  const click = (name: string) =>
    act(async () => [...host.querySelectorAll<HTMLElement>("header button")].find((b) => b.textContent === name)!.click());
  const right = () => ["slides", "history"].flatMap((c) => [...host.querySelectorAll(`main > .${c}`)].map(() => c));
  const text = host.querySelector(".cm-content");
  for (let i = 0; i < 3; i++) {
    await act(async () => heard.get("go-back")!());
    expect(right()).toEqual(["history"]);
    await click("投影片");
    expect(right()).toEqual(["slides"]);
    await act(async () => host.querySelectorAll<HTMLElement>(".thumb")[i % 2].click());
    // 設置從選單列叫出來，不佔右邊，也不動正文
    await act(async () => heard.get("settings")!());
    await act(async () => [...host.querySelectorAll<HTMLElement>("dialog.settings [role=tab]")].at(-1)!.click());
    expect(host.querySelector("dialog.settings .upkeep")).not.toBeNull();
    expect(right()).toEqual(["slides"]);
    await act(async () => host.querySelector<HTMLDialogElement>("dialog.settings")!.close());
    expect(host.querySelector("dialog.settings")).toBeNull();
    await click("投影片");
    expect(right()).toEqual([]);
    // 始終是同一個可以編輯的正文
    expect(host.querySelector(".cm-content")).toBe(text);
    expect(host.querySelector<HTMLElement>(".editor")!.hidden).toBe(false);
  }
  expect(errors.mock.calls.filter((c) => /same key/.test(String(c[0])))).toEqual([]);
  await act(async () => root.unmount());
});

test("settings hands the caret back, keeps the keyboard to itself and stays away from other windows", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  const show = () => act(async () => heard.get("settings")!());
  const box = () => host.querySelector<HTMLDialogElement>("dialog.settings");
  const press = (key: string, on: Element = document.activeElement!) => act(async () => void on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  // 正文、名字：關掉後焦點與選取都在原處
  const name = host.querySelector<HTMLInputElement>(".project input")!;
  for (const el of [host.querySelector<HTMLElement>(".editor .cm-content")!, name]) {
    await act(async () => el.focus());
    if (el === name) name.setSelectionRange(1, 1);
    await show();
    await show();
    expect(host.querySelectorAll("dialog")).toHaveLength(1);
    expect(document.activeElement).toBe(box());
    await press("Escape");
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(el);
  }
  expect(name.selectionStart).toBe(1);
  // Tab 從左邊的那一頁開始，方向鍵換頁，再 Tab 就進到右邊
  await show();
  await press("Tab");
  expect(document.activeElement!.getAttribute("role")).toBe("tab");
  const first = document.activeElement!.textContent;
  await press("ArrowDown");
  expect([document.activeElement!.getAttribute("aria-selected"), document.activeElement!.textContent === first]).toEqual(["true", false]);
  while (document.activeElement!.textContent !== "一般") await press("ArrowDown");
  await press("Tab");
  expect(document.activeElement!.tagName).toBe("SELECT");
  for (const name of ["黑白模式", "頁面寬度", "自動保存", "撤回次數", "Daily 放在"]) {
    await press("Tab");
    expect(document.activeElement!.getAttribute("aria-label")).toBe(name);
  }
  await press("Tab");
  expect(document.activeElement!.getAttribute("type")).toBe("color");
  await press("Escape");
  // 系統的選檔視窗開著時叫不出來，之後也不會自己跳出來
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "o", metaKey: true, bubbles: true })));
  const system = [...host.querySelectorAll<HTMLElement>(".browse button")].find((b) => b.textContent === "系統視窗…")!;
  await act(async () => system.click());
  await show();
  expect(box()).toBeNull();
  await act(async () => answer(null));
  expect(box()).toBeNull();
  await show();
  expect(box()).not.toBeNull();
  await act(async () => root.unmount());
});

test("direct workspace opens straight into the real folder tree and toggles with Cmd+\\", async () => {
  start = null;
  localStorage.clear();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  // 左側直接看得到真實資料夾與自動展開的 .md 檔案，中間直接打開正文
  expect(host.querySelector(".tree")).not.toBeNull();
  expect(host.querySelector(".tree-folder")!.textContent).toContain("notes");
  await act(async () => host.querySelector<HTMLElement>(".tree-folder")!.click());
  expect(host.querySelector(".tree-note")!.textContent).toContain("p.md");
  expect(host.querySelector<HTMLElement>(".editor")!.hidden).toBe(false);
  expect(host.querySelector<HTMLInputElement>(".project input")!.value).toBe("甲");
  // Cmd+\ 收合再打開
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", metaKey: true, bubbles: true })));
  expect(host.querySelector(".tree")).toBeNull();
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", metaKey: true, bubbles: true })));
  expect(host.querySelector(".tree")).not.toBeNull();
  // 資料夾切換與新建都在左側樹頂端
  expect(host.querySelector(".folder")!.textContent).toBe("文件⌄");
  await act(async () => host.querySelector<HTMLElement>(".folder")!.click());
  HTMLDialogElement.prototype.showModal = () => {};
  localStorage.setItem("browse", "/work");
  await act(async () => [...host.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent === "新資料夾…")!.click());
  const field = host.querySelector<HTMLInputElement>(".browse footer input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "課程");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => host.querySelector<HTMLElement>(".browse footer .primary")!.click());
  expect(host.querySelector(".browse")).toBeNull();
  expect(entered).toEqual([["/work/課程", true]]);
  expect(host.querySelector(".folder")!.textContent).toBe("課程⌄");
  await act(async () => root.unmount());
});

test("what an import leaves behind is shown, then gets out of the way", async () => {
  const { Devour, together } = await import("../src/transfer/Devour");
  const noise = { total: 900_000, kept: 30_000, images: 2, fonts: ["A"], sizes: 3, colors: [], styles: 5, sample: [['<w:color w:val="FF0000"/>', false], ["甲", true]] as [string, boolean][] };
  expect(together([])).toBeNull();
  expect(together([noise, { ...noise, fonts: ["A", "B"] }])).toMatchObject({ total: 1_800_000, images: 4, fonts: ["A", "B"], sizes: 3 });
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const done = vi.fn();
  await act(async () => root.render(<Devour noise={noise} done={done} />));
  await act(async () => new Promise((r) => setTimeout(r, 60)));
  expect(host.querySelector(".sheet")!.textContent).toBe("甲");
  expect(host.textContent).toContain("吞掉 870 KB");
  expect(done).not.toHaveBeenCalled();
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })));
  await act(async () => new Promise((r) => setTimeout(r, 20)));
  expect(done).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
  await act(async () => root.unmount());
});

test("files can be thrown anywhere in the window", async () => {
  start = null;
  treeData = [];
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = () => {};
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  const send = async (type: string, on: Element, files: File[]) => {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files } });
    await act(async () => void on.dispatchEvent(e));
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    return e;
  };
  // 舊格式與不認識的檔案說明原因，也不會讓整個視窗跳去開檔案
  expect((await send("drop", host.querySelector("header")!, [new File(["x"], "a.doc")])).defaultPrevented).toBe(true);
  expect(host.textContent).toContain("舊格式");
  expect(made).toEqual([]);
  await send("drop", host.querySelector("header")!, [new File(["x"], "報告.v2.docx"), new File(["x"], "b.PDF")]);
  expect(made).toEqual(["報告.v2"]);
  expect(host.querySelector("dialog.import")).not.toBeNull();
  await act(async () => root.unmount());
  // 圖片扔在標題列也算數，放到正文
  start = "/p.md";
  const again = createRoot(host);
  await act(async () => again.render(<App />));
  await send("drop", host.querySelector("header")!, [new File(["x"], "a.png", { type: "image/png" })]);
  expect(host.querySelector(".cm-content .no-image, .cm-content .cm-image")).not.toBeNull();
  await act(async () => again.unmount());
});
