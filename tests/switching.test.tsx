// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

/** 假的磁碟與後台：和 `document.rs` 一樣，只收目前開著那一份的存檔 */
const disk = new Map<string, string>();
let current = "";
let slow: Record<string, number> = {};
let library = "v";
const heard = new Map<string, () => void>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const note = (name: string) => ({ name: `${name}.md`, path: `/v/${name}.md`, kind: "note", children: [] });
vi.mock("@tauri-apps/api/event", () => ({ listen: async (name: string, f: () => void) => (heard.set(name, f), () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null, save: async () => null }));
vi.mock("../src/shared/api", async (original) => ({
  ...(await original<typeof import("../src/shared/api")>()),
  assetUrl: () => null,
  api: {
    initialPath: async () => "/v/甲.md",
    libraries: async () => ["v", "w"].map((name) => ({ path: `/${name}`, name, missing: false, current: name === library })),
    tree: async () => (library === "v" ? ["甲", "乙", "丙"] : ["丁"]).map(note),
    listDir: async () => [],
    open: async (path: string) => {
      current = path;
      const text = disk.get(path)!;
      await wait(slow[path] ?? 0);
      return { root: path, name: path, is_note: true, main_path: path, main: { text, sha: text }, slides: { text: null, sha: null }, slides_error: null };
    },
    save: async (root: string, doc: string, text: string) => {
      if (root !== current) throw new Error("專案已切換，未寫入");
      if (doc === "main") disk.set(root, text);
      return { status: "saved", sha: text };
    },
    analyze: async () => ({ blocks: [], stats: { words: 0, minutes: 0 }, links: [] }),
    history: async () => [],
    daily: async () => ({ root: "/daily", text: "", sha: null }),
    hotkey: async () => true,
    language: async () => {},
  },
}));
const { App } = await import("../src/app/App");

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } });
  Object.assign(document, { fonts: { ready: Promise.resolve() } });
});
beforeEach(() => {
  localStorage.clear();
  slow = {};
  library = "v";
  for (const name of ["甲", "乙", "丙"]) disk.set(`/v/${name}.md`, `# ${name}\n`);
});
let unmount = async () => {};
afterEach(() => unmount());

async function show() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  unmount = () => act(async () => root.unmount());
  await act(async () => root.render(<App />));
  await act(() => wait(20));
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  const pick = (name: string) => [...host.querySelectorAll<HTMLElement>("nav *, aside *, .tree *")].find((e) => !e.children.length && e.textContent!.replace(/\.md$/, "") === name)!.click();
  const write = (text: string) => view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: "input.type" });
  return { host, view, pick, write };
}

test("words typed while another note is still opening are saved in the note they were typed in", async () => {
  const { view, pick, write } = await show();
  slow["/v/乙.md"] = 60;
  await act(async () => {
    pick("乙");
    await wait(20);
    write("最後一句");
    await wait(400);
  });
  expect(disk.get("/v/甲.md")).toBe("# 甲\n最後一句");
  expect(view.state.doc.toString()).toBe("# 乙\n");
});

test("clicking two notes quickly ends on the last one, and what is written there is saved", async () => {
  const { view, pick, write } = await show();
  slow["/v/乙.md"] = 80;
  await act(async () => {
    pick("乙");
    await wait(5);
    pick("丙");
    await wait(300);
  });
  expect(view.state.doc.toString()).toBe("# 丙\n");
  await act(async () => {
    write("接著寫");
    await wait(500);
  });
  expect(disk.get("/v/丙.md")).toBe("# 丙\n接著寫");
  expect(disk.get("/v/乙.md")).toBe("# 乙\n");
});

test("switching at random while writing never loses or misplaces a word", async () => {
  const { view, pick, write } = await show();
  let seed = 7;
  const dice = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const wrote: string[] = [];
  await act(async () => {
    for (let i = 0; i < 60; i++) {
      const name = ["甲", "乙", "丙"][dice(3)];
      slow[`/v/${name}.md`] = dice(25);
      pick(name);
      await wait(dice(20));
      const word = `<${i}>`;
      // 寫的時候畫面上是哪一份，就該存在哪一份
      wrote.push(`${view.state.doc.line(1).text.slice(2, 3)}${word}`);
      write(word);
      await wait(dice(20));
    }
    await wait(900);
  });
  const missing = wrote.filter((w) => !disk.get(`/v/${w[0]}.md`)!.includes(w.slice(1)));
  expect(missing).toEqual([]);
  expect([...disk.values()].join("").match(/<\d+>/g)).toHaveLength(60);
}, 15000);

test("the folder's name and what is listed under it always change together", async () => {
  const { host } = await show();
  const shown = () => [host.querySelector(".tree")!.textContent!.includes("丁"), /^\W*w/.test(host.querySelector(".tree-head")!.textContent!)];
  expect(shown()).toEqual([false, false]);
  library = "w";
  await act(async () => (heard.get("library")!(), wait(20)));
  expect(shown()).toEqual([true, true]);
});
