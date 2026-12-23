import { readdirSync, readFileSync } from "node:fs";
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
  app: ["shared", "plugins", "editor", "home", "slides", "daily", "versions", "transfer"],
};
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const list = (path: string) => readdirSync(new URL(`../${path}`, import.meta.url));

test("a folder only uses the folders it is allowed to", () => {
  const wrong: string[] = [];
  for (const [folder, may] of Object.entries(MAY_USE))
    for (const file of list(`src/${folder}`).filter((f) => /\.tsx?$/.test(f)))
      for (const [, to] of read(`src/${folder}/${file}`).matchAll(/["']\.\.\/([a-z]+)\//g))
        if (!may.includes(to)) wrong.push(`${folder}/${file} → ${to}`);
  expect(wrong).toEqual([]);
  expect(list("src").filter((f) => !f.includes(".")).sort()).toEqual(Object.keys(MAY_USE).sort());
});

test("AGENTS.md names every source file", () => {
  const map = read("AGENTS.md");
  const files = Object.keys(MAY_USE).flatMap((d) => list(`src/${d}`)).concat(list("src-tauri/src"), list("crates/core/src"));
  expect(files.filter((f) => !map.includes(`\`${f}\``))).toEqual([]);
});

test("App.tsx only puts the parts together", () => {
  expect(read("src/app/App.tsx").split("\n").length).toBeLessThan(620);
});
