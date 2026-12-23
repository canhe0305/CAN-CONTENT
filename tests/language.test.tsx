// @vitest-environment jsdom
import { undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { readdirSync, readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { parseAst } from "vite";

const told: string[] = [];
vi.mock("../src/shared/api", () => ({ api: { history: async () => [], language: async (l: string) => void told.push(l) } }));
const words = await import("../src/shared/language");
const { choose, language, LINES, speak } = await import("../src/shared/language");
const { dated, dayOf, MARK, markOf, todayOf } = await import("../src/shared/today");
const { after, weave } = await import("../src/shared/weave");
const { Editor } = await import("../src/editor/editor");
const { Settings } = await import("../src/settings/Settings");

const HAN = /[\u3001-\u303f\u3400-\u9fff\uff01-\uff0a\uff0c-\uff5e]/;
const kept = new Map<string, string>();
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
});
beforeEach(() => kept.clear());

const sample: Record<string, unknown[]> = { allLikeThis: ["h2"], date: [new Date(), true], pdfScanned: [[1, 2]], pdfMath: [[1, 2]], pdfVector: [[1, 2]] };
test("every line exists in both languages", () => {
  for (const [name, [zh, en]] of Object.entries(LINES)) {
    expect(typeof en, name).toBe(typeof zh);
    const said = [zh, en].map((l) => (typeof l === "string" ? l : (l as (...a: unknown[]) => string)(...(sample[name] ?? [1, 2, 3]))));
    expect(said[0].trim(), name).not.toBe("");
    expect(said[1].trim(), name).not.toBe("");
    expect(HAN.test(said[1]), `${name}: ${said[1]}`).toBe(false);
  }
});

const plugins = readdirSync("src/plugins", { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name);
test("a plug-in keeps its own lines, in both languages too", async () => {
  expect(plugins.length).toBeGreaterThan(0);
  for (const id of plugins) {
    const own = await import(`../src/plugins/${id}/words.ts`);
    expect(Object.keys(own), id).toEqual(["say"]);
    // 參數只用數字與字，這裡才試得出來
    const said = (l: "zh" | "en") => (speak(l), Object.entries(own.say).map(([k, v]) => [k, typeof v === "function" ? v(1, 2, 3) : v] as [string, string]));
    for (const [name, line] of [...said("zh"), ...said("en")]) expect(line.trim(), `${id} ${name}`).not.toBe("");
    for (const [name, line] of said("en")) expect(HAN.test(line), `${id} ${name}: ${line}`).toBe(false);
  }
});

test("no words reach the screen without going through the dictionary", () => {
  // 內容本身就是中文、或拿來辨認中文的地方
  const data: Record<string, number> = { "shared/language.ts": Infinity, "shared/languages/index.ts": 1, "shared/today.ts": 4, "shared/render.ts": 2, "transfer/pdf.ts": 3 };
  for (const id of plugins) data[`plugins/${id}/words.ts`] = Infinity;
  // 兩種語言都這樣寫的
  const names = ["Daily", "CAN CONTENT"];
  const wrong: string[] = [];
  for (const file of (readdirSync("src", { recursive: true }) as string[]).filter((f) => f.includes("/") && /\.tsx?$/.test(f))) {
    const code = readFileSync(`src/${file}`, "utf8");
    const found: string[] = [];
    const at = (start: number, end: number) => `${file}:${code.slice(0, start).split("\n").length} ${code.slice(start, end).trim()}`;
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object") return;
      const { type, start, end, name, value } = n as { type?: string; start: number; end: number; name?: { name?: string }; value?: { type?: string; value?: unknown } };
      const text = code.slice(start, end);
      // 只寫了英文的也算
      const shown = type === "JSXText" ? text : type === "JSXAttribute" && ["title", "aria-label", "placeholder", "alt"].includes(name?.name ?? "") && value?.type === "Literal" ? String(value.value) : "";
      if (/[A-Za-z]{2}/.test(shown) && !names.includes(shown.trim())) wrong.push(at(start, end));
      if (type && ["Literal", "TemplateElement", "JSXText"].includes(type) && HAN.test(text)) found.push(at(start, end));
      else Object.values(n).forEach(walk);
    };
    walk(parseAst(code, { lang: file.endsWith("x") ? "tsx" : "ts" }));
    if (found.length > (data[file] ?? 0)) wrong.push(...found);
  }
  expect(wrong).toEqual([]);
});

test("choosing a language is kept, changes the screen at once and tells the menus", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const { useLanguage } = await import("../src/shared/language");
  const All = () => (useLanguage(), (<Settings close={() => {}} fail={() => {}} tools={{ revision: 0, asset: () => null, settle: async () => true, startImport: () => {}, draft: null, changed: () => {}, notify: () => {} }} />));
  await act(async () => root.render(<All />));
  const tabs = () => [...host.querySelectorAll<HTMLElement>("[role=tab]")].map((t) => t.textContent);
  expect(tabs()).toEqual(["一般", "插件", "這份文件"]);
  const box = () => host.querySelector<HTMLSelectElement>("select")!;
  const pick = (l: string) => act(async () => ((box().value = l), void box().dispatchEvent(new Event("change", { bubbles: true }))));
  expect([...box().options].map((o) => [o.value, o.text, o.lang])).toEqual([["zh", "繁體中文", "zh-Hant"], ["en", "English", "en"]]);
  await pick("en");
  expect(tabs()).toEqual(["General", "Plug-ins", "This document"]);
  // 語言的名字永遠用它自己的話
  expect(HAN.test(host.textContent!.replace("繁體中文", ""))).toBe(false);
  expect([box().value, document.documentElement.lang, kept.get("language"), told.at(-1)]).toEqual(["en", "en", "en", "en"]);
  await pick("zh");
  expect([tabs().includes("一般"), document.documentElement.lang, kept.get("language")]).toEqual([true, "zh-Hant", "zh"]);
  await act(async () => root.unmount());
});

test("a language someone adds shows up by itself, and says English where it has no words yet", async () => {
  vi.resetModules();
  kept.clear();
  kept.set("language", "ja");
  const { MORE } = await import("../src/shared/languages");
  MORE.ja = { name: "日本語", lines: { settings: "設定" } };
  const l = await import("../src/shared/language");
  expect([l.language(), l.NAMES.ja, l.tagOf("ja"), l.say.settings, l.say.close]).toEqual(["ja", "日本語", "ja", "設定", "Close"]);
  const own = l.words({ a: ["甲", "A"], b: ["乙", "B"] }, { ja: { a: "あ" } });
  expect([own.a, own.b]).toEqual(["あ", "B"]);
  delete MORE.ja;
});

test("until chosen, the language follows the system", async () => {
  const at = async (system: string, chosen?: string, languages = [system]) => {
    vi.resetModules();
    kept.clear();
    if (chosen) kept.set("language", chosen);
    vi.stubGlobal("navigator", { language: system, languages });
    const { language } = await import("../src/shared/language");
    vi.stubGlobal("navigator", window.navigator);
    return language();
  };
  expect([await at("zh-TW"), await at("zh-Hans-CN"), await at("en-GB"), await at("fr-FR"), await at("en-US", "zh"), await at("zh-TW", "en")]).toEqual(["zh", "zh", "en", "en", "zh", "en"]);
  // 系統是英文、但也讀中文的人
  expect([await at("en-US", undefined, ["en-US", "en-GB", "zh-Hant-GB"]), await at("en-US", undefined, ["en-US", "fr-FR"])]).toEqual(["zh", "en"]);
  // 真機：網頁只看得到第一個，由系統那邊說
  vi.stubGlobal("readsChinese", true);
  expect([await at("en-US"), await at("en-US", "en")]).toEqual(["zh", "en"]);
  vi.stubGlobal("readsChinese", false);
  expect(await at("en-US")).toBe("en");
  vi.stubGlobal("readsChinese", undefined);
});

test("the editor changes language without touching text, caret, undo or the search", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const edited = vi.fn();
  const editor = new Editor(host, { edited, asset: () => null, open: () => {}, paste: async () => null });
  editor.reset("甲乙丙\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n");
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  view.dispatch({ changes: { from: 1, insert: "字" }, selection: { anchor: 2 }, userEvent: "input" });
  openSearchPanel(view);
  const find = () => host.querySelector<HTMLInputElement>('.cm-search [name="search"]')!;
  find().value = "丙";
  find().dispatchEvent(new Event("change"));
  expect(find().placeholder).toBe("尋找");
  edited.mockClear();
  speak("en");
  expect([find().placeholder, find().value]).toEqual(["Find", "丙"]);
  expect(view.contentDOM.getAttribute("aria-label")).toBe("Text");
  expect(host.querySelector<HTMLElement>(".more-row")!.title).toBe("Add row");
  expect([view.state.sliceDoc(0, 4), view.state.selection.main.head]).toEqual(["甲字乙丙", 2]);
  expect(edited).not.toHaveBeenCalled();
  undo(view);
  expect(view.state.sliceDoc(0, 3)).toBe("甲乙丙");
  editor.destroy();
});

test("dates written in either language are the same day", () => {
  const [zh, day] = [markOf("2026-12-03"), "2026-12-03"];
  expect(zh).toBe("## 2026 年 12 月 3 日");
  speak("en");
  expect(language()).toBe("en");
  expect(markOf(day)).toBe("## December 3, 2026");
  for (const m of [zh, markOf(day)]) expect([MARK.test(m), dayOf(m)]).toEqual([true, day]);
  for (const not of ["## December", "## Dec 3, 2026", "### December 3, 2026", "## December 3, 2026 plan", "December 3, 2026"]) expect(dayOf(not)).toBeNull();
  // 已經有的不改寫，也不再加一次
  const old = `# Daily\n\n${zh}\n\n甲\n\n`;
  expect(dated(old, day)).toBe(old);
  expect(todayOf(old, day).trim()).toBe("甲");
  expect(dated(old, "2026-12-04")).toBe(`${old}## December 4, 2026\n\n`);
  speak("zh");
  expect(dated(`# Daily\n\n## December 3, 2026\n\nx`, day)).toBe("# Daily\n\n## December 3, 2026\n\nx\n\n");
});

test("two windows writing under dates in different languages end up under one", () => {
  const base = "# Daily\n";
  expect(weave(base, "# Daily\n\n## 2026 年 12 月 3 日\n\n甲\n", "# Daily\n\n## December 3, 2026\n\nx\n").match(/^## .*/gm)).toHaveLength(1);
  expect(after("# Daily\n\n## December 3, 2026\n\nx", "## December 3, 2026\n\ny")).toBe("# Daily\n\n## December 3, 2026\n\nx\n\ny");
  expect(after("# Daily\n\nx## December 3, 2026", "y")).toBe("# Daily\n\nx\n\n## December 3, 2026\n\ny");
  // 使用者自己寫的 ### 標題不動
  const own = "# Daily\n\n### December 3, 2026\n\nx";
  expect(after(own, "y")).toBe(`${own}\n\ny`);
});

test("numbers read naturally", () => {
  speak("en");
  expect([words.say.words(1), words.say.words(1234), words.say.compactNow(1), words.say.exported("a.pdf", "")]).toEqual(["1 word", "1,234 words", "Permanently remove the oldest version", "Exported a.pdf"]);
  expect([words.say.pdfScanned([3]), words.say.pdfMath([1, 2, 3])]).toEqual(["Page 3 is scanned; some text may be missing", "Check the formulas on pages 1, 2 and 3; symbols may be wrong"]);
  choose("zh");
  expect(words.say.words(1234)).toBe("1,234 字");
});
