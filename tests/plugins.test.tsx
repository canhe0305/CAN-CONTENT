// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, test, vi } from "vitest";
import type { Editor } from "../src/editor/editor";
import type { Imported, Plugin } from "../src/plugins/plugin";
import { speak } from "../src/shared/language";

// 桌面那邊一律沒有回答：插件打開時不能因此壞掉
vi.mock("../src/shared/api", () => ({ api: new Proxy({}, { get: () => () => new Promise(() => {}) }) }));
const kept = new Map<string, string>();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
const { afterImport, PLUGINS } = await import("../src/plugins");
const { Plugins } = await import("../src/plugins/Plugins");
const { isOn, remember, turn } = await import("../src/plugins/plugin");
const { choice, linkOf } = await import("../src/plugins/agent/tidyImport");
const real = [...PLUGINS];
beforeEach(() => (kept.clear(), PLUGINS.splice(0, Infinity, ...real)));

const now: Imported = { editor: {} as Editor, old: "", notify: () => {} };
const never = (e: unknown) => { throw e; };

test("every folder is one plug-in in the list, with a place of its own to remember things", () => {
  const folders = readdirSync("src/plugins", { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name);
  expect(real.map((p) => p.id).sort()).toEqual(folders.sort());
  // 別處已經在用的 localStorage 名字不能拿來當 id
  const others = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.startsWith("plugins/"));
  const taken = others.map((f) => readFileSync(`src/${f}`, "utf8")).filter((code) => code.includes("localStorage")).flatMap((code) => [...code.matchAll(/(?:const [A-Z_]+ = |localStorage\.\w+\()"([^"]+)"/g)].map((m) => m[1]));
  expect(taken).toEqual(expect.arrayContaining(["language", "differ-color", "daily-dock"]));
  expect(real.filter((p) => taken.includes(p.id))).toEqual([]);
});

test("every plug-in starts off, has a name in both languages and opens from its switch", async () => {
  for (const p of real) {
    PLUGINS.splice(0, Infinity, p);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<Plugins />));
    const row = () => host.querySelector<HTMLElement>("[role=switch]")!;
    expect([row().getAttribute("aria-label"), row().getAttribute("aria-checked"), host.querySelector(".plugin-options")]).toEqual([p.name(), "false", null]);
    await act(async () => row().click());
    expect([row().getAttribute("aria-checked"), isOn(p.id)]).toEqual(["true", true]);
    expect(!!host.querySelector(".plugin-options")).toBe(!!p.Options);
    await act(async () => row().click());
    expect([isOn(p.id), host.querySelector(".plugin-options")]).toEqual([false, null]);
    await act(async () => root.unmount());
    // 描述與註明都要有，註明先說連不連網
    expect(host.textContent === "" && p.about().length > 8 && /^(不連網|會連網)/.test(p.note()), p.id).toBe(true);
    const zh = p.name();
    speak("en");
    expect(p.name()).not.toBe(zh);
    speak("zh");
  }
});

test("what was chosen before plug-ins had folders still counts", () => {
  kept.set("agent", '{"on":true,"maker":"deepseek","models":{"deepseek":"m"}}');
  expect([isOn("agent"), choice.read().maker, choice.read().models]).toEqual([true, "deepseek", { deepseek: "m" }]);
  // 以前沒有網址這一格，照平常的走；改過的、自訂的都記得
  expect(linkOf()).toEqual({ maker: "deepseek", url: "https://api.deepseek.com", model: "m" });
  expect(linkOf({ maker: "deepseek", urls: { deepseek: "https://relay.example/v1" }, models: {} })).toEqual({ maker: "deepseek", url: "https://relay.example/v1", model: "" });
  expect(linkOf({ maker: "custom", urls: {}, models: {} }).url).toBe("");
  turn("agent", false);
  expect(JSON.parse(kept.get("agent")!)).toEqual({ on: false, maker: "deepseek", models: { deepseek: "m" } });
  choice.write({ maker: "openai" });
  expect(JSON.parse(kept.get("agent")!)).toEqual({ on: false, maker: "openai", models: { deepseek: "m" } });
  // 壞掉的、認不得的，當沒選過
  kept.set("agent", '{"maker":"nobody"}');
  expect(choice.read().maker).toBe("gemini");
  kept.set("agent", "{");
  expect([isOn("agent"), choice.read().maker]).toEqual([false, "gemini"]);
});

test("after an import only the ones switched on are asked, in order, and one failing does not stop the next", async () => {
  const asked: string[] = [];
  const fake = (id: string, does: () => boolean): Plugin => ({ id, name: () => id, about: () => id, note: () => id, afterImport: async () => (asked.push(id), does()) });
  PLUGINS.splice(0, Infinity, fake("a", () => true), fake("off", () => true), fake("b", () => never("壞了")), { id: "none", name: () => "", about: () => "", note: () => "" }, fake("c", () => false));
  for (const id of ["a", "b", "none", "c"]) turn(id, true);
  const failed: unknown[] = [];
  expect(await afterImport(now, () => true, (e) => failed.push(e))).toBe(true);
  expect([asked, failed]).toEqual([["a", "b", "c"], ["壞了"]]);
  // 做到一半離開這份文件
  asked.length = 0;
  expect(await afterImport(now, () => !asked.length, never)).toBe(true);
  expect(asked).toEqual(["a"]);
});

test("what a plug-in remembers sits beside its switch and never moves it", () => {
  const mine = remember("x", { size: 1 });
  expect(mine.read().size).toBe(1);
  turn("x", true);
  mine.write({ size: 2 });
  expect([isOn("x"), mine.read().size]).toEqual([true, 2]);
});
