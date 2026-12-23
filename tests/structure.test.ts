import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { expect, test } from "vitest";

/** 每個資料夾可以用到哪些。要新增一條線之前先想：共用的東西是不是該放 shared */
const MAY_USE: Record<string, string[]> = {
  shared: [],
  editor: ["shared"],
  home: ["shared"],
  slides: ["shared", "editor"],
  daily: ["shared", "editor", "transfer"],
  versions: ["shared", "editor", "slides"],
  transfer: ["shared", "slides", "versions"],
  plugins: ["shared", "editor"],
  settings: ["shared", "plugins"],
  app: ["shared", "plugins", "settings", "editor", "home", "slides", "daily", "versions", "transfer"],
};
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const list = (path: string) => readdirSync(new URL(`../${path}`, import.meta.url)).filter((f) => f !== ".DS_Store");
/** 資料夾裡的每個檔案，子資料夾的寫成 agent/index.ts */
const deep = (folder: string) =>
  (readdirSync(new URL(`../src/${folder}`, import.meta.url), { recursive: true }) as string[])
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => /\.\w+$/.test(f) && !f.endsWith(".DS_Store"));

/** 每一條 import："plugins/agent/index.ts" → "shared/api" */
const uses = Object.keys(MAY_USE).flatMap((folder) =>
  deep(folder)
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => [...read(`src/${folder}/${f}`).matchAll(/(?:from|import|import\()\s*["'](\.[^"']*)["']/g)].map(([, to]) => [`${folder}/${f}`, posix.join(folder, posix.dirname(f), to)] as const)),
);
const outside = (rule: (from: string, to: string) => boolean) => uses.filter(([from, to]) => !rule(from, to)).map((u) => u.join(" → "));

test("a folder only uses the folders it is allowed to", () => {
  const area = (path: string) => path.split("/")[0];
  expect(uses.length).toBeGreaterThan(100);
  expect(outside((from, to) => area(from) === area(to) || MAY_USE[area(from)].includes(area(to)))).toEqual([]);
  expect(list("src").filter((f) => !f.includes(".")).sort()).toEqual(Object.keys(MAY_USE).sort());
});

test("only the lists know the parts: a plug-in's folder is closed, and so is a section", () => {
  const plugin = (path: string) => /^plugins\/([^/]+)\//.exec(path)?.[1];
  // 插件只用自己的檔案、plugin.ts，和 shared、editor
  expect(outside((from, to) => !plugin(from) || plugin(to) === plugin(from) || to === "plugins/plugin" || !/^plugins(\/|$)/.test(to))).toEqual([]);
  // 只有 plugins/index.ts 可以點名某一個插件，而且只從它的 index 進去
  const folders = list("src/plugins").filter((f) => !f.includes("."));
  const inside = (to: string) => folders.some((f) => to === `plugins/${f}` || to.startsWith(`plugins/${f}/`));
  expect(outside((from, to) => !inside(to) || (plugin(from) ? plugin(to + "/") === plugin(from) : from === "plugins/index.ts" && folders.includes(to.slice(8))))).toEqual([]);
  // 設置的外框只認識清單
  const shell = uses.filter(([from]) => from === "settings/Settings.tsx").map(([, to]) => to).sort();
  expect(shell).toEqual(["settings/caret", "settings/section", "settings/sections", "shared/language"]);
});

test("AGENTS.md names every source file", () => {
  const map = read("AGENTS.md");
  const files = Object.keys(MAY_USE).flatMap(deep).concat(list("src-tauri/src"), list("crates/core/src"));
  expect(files.filter((f) => !map.includes(`\`${f}\``))).toEqual([]);
});

test("App.tsx only puts the parts together", () => {
  expect(read("src/app/App.tsx").split("\n").length).toBeLessThan(620);
});
