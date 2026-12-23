// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

type Check = { locked: string | null; fits: number; stuck: { line: number; text: string; why: string }[] };
const calls: unknown[][] = [];
let files: string[] = [];
let answer: Check | Promise<Check>;
let dest: string | null = "/桌面/報告.docx";
const kept = new Map<string, string>();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async (o: { defaultPath: string }) => (calls.push(["save as", o.defaultPath]), dest) }));
vi.mock("../src/shared/api", () => ({
  assetUrl: () => null,
  api: {
    originalKeep: async (...a: string[]) => { calls.push(["keep", ...a]); if (a[1].includes("壞")) throw "磁碟滿了"; },
    originals: async (...a: string[]) => (calls.push(["list", ...a]), files),
    originalCheck: async (...a: string[]) => (calls.push(["check", ...a]), answer),
    originalSave: async (...a: unknown[]) => (calls.push(["write", ...a]), a[4] ? 2 : 0),
  },
}));
const { filed, moreExports } = await import("../src/plugins");
const { turn } = await import("../src/plugins/plugin");
const { ExportMenu } = await import("../src/transfer/ExportMenu");

const never = (e: unknown) => { throw e; };
const all: Check = { locked: null, fits: 1, stuck: [] };
let shut = () => {};
beforeEach(() => (kept.clear(), (calls.length = 0), (files = ["報告.docx"]), (answer = all), (dest = "/桌面/報告.docx")));
afterEach(() => shut());

async function menu() {
  const seen = { went: [] as number[], said: [] as string[], out: [] as unknown[] };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  shut = () => (act(() => root.unmount()), host.remove());
  await act(async () => root.render(
    <ExportMenu
      name="x" text={() => "正文"} slides={[]} style={() => ({ kinds: {}, marks: [] })} settle={async () => true}
      notify={(m) => seen.said.push(m)} exported={(r) => r && seen.out.push(r)} more={() => moreExports({ root: "/d" }, never)} go={(n) => seen.went.push(n)}
    />,
  ));
  const names = () => [...host.querySelectorAll(".popover button")].map((b) => b.textContent);
  const press = (name: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent!.startsWith(name))!.click());
  const key = (k: string) => act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
  await press("匯出");
  return { ...seen, host, names, press, key, title: () => host.querySelector(".popover small")?.textContent };
}
const PLAIN = ["PDF", "Word", "網頁", "PowerPoint", "PDF", "網頁簡報"];

test("switched off, nothing is asked, kept or shown", async () => {
  expect(await filed({ root: "/d", files: ["/x/報告.docx"] })).toEqual([]);
  expect(moreExports({ root: "/d" }, never)).toBeNull();
  const m = await menu();
  expect(m.names()).toHaveLength(PLAIN.length);
  expect(m.names().join()).not.toContain("存回");
  expect(calls).toEqual([]);
});

test("every Word file that went in is kept; one failing is told and stops nothing", async () => {
  turn("original", true);
  const lost = await filed({ root: "/d", files: ["/x/壞.docx", "/x/a.pdf", "/x/B.DOCX", "/x/c.md"] });
  expect(calls).toEqual([["keep", "/d", "/x/壞.docx"], ["keep", "/d", "/x/B.DOCX"]]);
  expect(lost).toEqual(["沒有留下 壞.docx 的原檔：磁碟滿了"]);
});

test("one original is one entry, and when everything fits it goes straight to saving", async () => {
  turn("original", true);
  const m = await menu();
  expect(m.names()[3]).toBe("存回原來的 Word");
  await m.press("存回原來的 Word");
  expect(calls.slice(1)).toEqual([["check", "/d", "報告.docx", "正文"], ["save as", "報告.docx"], ["write", "/d", "報告.docx", "正文", "/桌面/報告.docx", false]]);
  expect([m.names(), m.out]).toEqual([[], [{ path: "/桌面/報告.docx", note: "" }]]);
});

test("no original, no entry; several are told apart by name", async () => {
  turn("original", true);
  files = [];
  let m = await menu();
  expect(m.names()).toHaveLength(PLAIN.length);
  shut();
  files = ["甲.docx", "乙.docx"];
  m = await menu();
  expect(m.names().slice(3, 5)).toEqual(["甲", "乙"]);
  expect(m.host.querySelector("[aria-label='存回原來的 Word'] small")!.textContent).toBe("存回原來的 Word");
  await m.press("乙");
  expect(calls.find((c) => c[0] === "write")![2]).toBe("乙.docx");
});

const stuck = [{ line: 7, text: "**新**的一段[^ab-1]。", why: "新加的" }, { line: 12, text: "![](_assets/a.png)", why: "圖片換了" }];

test("what doesn't fit is listed without markup, leads to its paragraph, and nothing is written until asked", async () => {
  turn("original", true);
  answer = { locked: null, fits: 3, stuck };
  let m = await menu();
  await m.press("存回原來的 Word");
  expect([m.title(), m.names()]).toEqual(["2 處放不回去", ["新的一段。新加的", "圖片圖片換了", "存回其餘 3 處"]]);
  expect(calls.some((c) => c[0] === "write" || c[0] === "save as")).toBe(false);
  await m.key("ArrowDown");
  await m.key("ArrowDown");
  await act(async () => (document.activeElement as HTMLElement).click());
  expect([m.went, m.names()]).toEqual([[12], []]);
  shut();
  m = await menu();
  await m.press("存回原來的 Word");
  await m.press("存回其餘");
  expect(calls.at(-1)).toEqual(["write", "/d", "報告.docx", "正文", "/桌面/報告.docx", true]);
  expect(m.out).toEqual([{ path: "/桌面/報告.docx", note: "2 處仍是原來的樣子" }]);
});

test("a locked file says why once and offers nothing to save; so does one where nothing fits", async () => {
  turn("original", true);
  answer = { locked: "原檔有編輯限制", fits: 0, stuck: stuck.map((s) => ({ ...s, why: "原檔有編輯限制" })) };
  let m = await menu();
  await m.press("存回原來的 Word");
  expect([m.title(), m.names()]).toEqual(["原檔有編輯限制", ["新的一段。", "圖片"]]);
  shut();
  answer = { locked: null, fits: 0, stuck };
  m = await menu();
  await m.press("存回原來的 Word");
  expect(m.names()).toHaveLength(2);
});

test("closing while it is still being worked out drops the answer; a failure is told", async () => {
  turn("original", true);
  let done!: (c: Check) => void;
  answer = new Promise((r) => (done = r));
  let m = await menu();
  await m.press("存回原來的 Word");
  expect(m.host.querySelector("[aria-busy=true]")!.textContent).toBe("存回原來的 Word");
  await m.key("Escape");
  await act(async () => done(all));
  expect([m.names(), m.out, calls.some((c) => c[0] === "save as")]).toEqual([[], [], false]);
  shut();
  answer = Promise.reject("找不到原檔");
  answer.catch(() => {});
  m = await menu();
  await m.press("存回原來的 Word");
  expect([m.names(), m.said]).toEqual([[], ["匯出失敗：找不到原檔"]]);
});
