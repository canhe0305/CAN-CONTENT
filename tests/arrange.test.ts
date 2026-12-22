import { expect, test } from "vitest";
import type { Comparison } from "../src/api";
import { arrange, compose, marks, NO_CHOICE, type Choice, type Mode } from "../src/arrange";

/** 右邊每段寫成 [文字, 對應左邊第幾段]；文字相同即為相同 */
function compare(text: string, right: [string, number | null][]): Comparison {
  const lines = text.split(/\r?\n/);
  const left = lines.flatMap((s, i) => (s.trim() ? [{ text: s, start: i + 1, end: i + 1, level: level(s) }] : []));
  return {
    left,
    related: true,
    right: right.map(([s, link], i) => ({
      text: s, start: i, end: i, level: level(s), link, moved: false, same: link !== null && left[link].text === s,
    })),
  };
}
const level = (s: string) => /^#+(?= )/.exec(s)?.[0].length ?? null;
const run = (text: string, c: Comparison, choice: Partial<Choice>, mode: Partial<Mode> = {}) =>
  compose(text, c, arrange(c, { ...NO_CHOICE, ...choice }, { all: false, inline: true, ...mode }));

test("nothing chosen leaves every byte alone", () => {
  const text = "---\na: 1\n---\n\n甲  \n\n\n\n乙\n\n[x]: y\n\n";
  expect(run(text, compare("甲", [["丙", null]]), {})).toBe(text);
});

test("a passage lands beside its neighbours, replaces, or is removed", () => {
  const text = "甲\n\n乙\n\n\n丁\n";
  const c = compare(text, [["甲", 0], ["新", null], ["乙改", 1], ["丁", 2]]);
  expect(run(text, c, { take: { "0:新": true } })).toBe("甲\n\n新\n\n乙\n\n\n丁\n");
  expect(run(text, c, { take: { "0:乙改": true }, drop: ["0:乙"] })).toBe("甲\n\n乙改\n\n丁\n");
  expect(run(text, c, { drop: ["0:甲"] })).toBe("乙\n\n\n丁\n");
  expect(run(text, c, { drop: ["0:丁"] })).toBe("甲\n\n乙\n");
  expect(run(text, c, { drop: ["0:甲", "0:乙", "0:丁"] })).toBe("");
  // 緊貼的標題與段落之間插入，兩側都要有空行
  expect(run("# 甲\n乙", compare("# 甲\n乙", [["# 甲", 0], ["新", null]]), { take: { "0:新": true } })).toBe("# 甲\n\n新\n\n乙\n");
  const crlf = "甲\r\n\r\n乙\r\n";
  expect(run(crlf, compare(crlf, [["甲", 0], ["新\n行", null]]), { take: { "0:新\n行": true } })).toBe("甲\r\n\r\n新\r\n行\r\n\r\n乙\r\n");
});

test("importing takes everything new, and headings follow their content", () => {
  const all = { all: true };
  const text = "# 初稿\n\n甲\n\n乙\n";
  const c = compare(text, [["# 定稿", null], ["甲", 1], ["乙改", 2], ["結論", null], ["# 附錄", null], ["附錄內文", null]]);
  // 併進既有章節：不另立「定稿」標題；全新的一節帶上自己的標題
  expect(run(text, c, {}, all)).toBe("# 初稿\n\n甲\n\n乙\n\n乙改\n\n結論\n\n# 附錄\n\n附錄內文\n");
  // 內容都不要，標題也不留空殼
  expect(run(text, c, { take: { "0:乙改": false, "0:結論": false, "0:附錄內文": false } }, all)).toBe(text);
  // 不相干的文件整份接在後面，順序與標題都保留
  expect(run(text, c, {}, { all: true, inline: false })).toBe("# 初稿\n\n甲\n\n乙\n\n# 定稿\n\n乙改\n\n結論\n\n# 附錄\n\n附錄內文\n");
  expect(run(text, c, { drop: ["0:乙"] }, { all: true, inline: false })).toBe("# 初稿\n\n甲\n\n乙改\n\n# 定稿\n\n結論\n\n# 附錄\n\n附錄內文\n");
  expect(run("", compare("", [["# 新", null], ["內文", null]]), {}, all)).toBe("# 新\n\n內文\n");
});

test("compare marks only what differs", () => {
  expect(marks("使用 fast mode 讀取", "使用 slow mode 讀寫")).toEqual([
    [["使用 ", false], ["fast", true], [" mode 讀", false], ["取", true]],
    [["使用 ", false], ["slow", true], [" mode 讀", false], ["寫", true]],
  ]);
});
