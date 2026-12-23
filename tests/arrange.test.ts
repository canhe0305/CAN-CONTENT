import { expect, test } from "vitest";
import type { Comparison } from "../src/shared/api";
import { append, marks, telling } from "../src/shared/arrange";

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

test("appending takes only what is new, and headings follow their content", () => {
  const text = "# 初稿\n\n甲\n\n乙\n";
  const c = compare(text, [["# 定稿", null], ["甲", 1], ["乙改", 2], ["# 舊章", null], ["甲", 1], ["# 附錄", null], ["附錄內文", null]]);
  expect(append(text, c)).toBe("# 初稿\n\n甲\n\n乙\n\n# 定稿\n\n乙改\n\n# 附錄\n\n附錄內文\n");
  expect(append("", compare("", [["# 新", null], ["內文", null]]))).toBe("# 新\n\n內文\n");
  // 沒有新內容時逐字元不變
  const odd = "---\na: 1\n---\n\n甲  \n\n\n\n乙\n\n[x]: y\n\n";
  expect(append(odd, compare("甲", [["甲", 0]]))).toBe(odd);
});

test("compare marks only what differs", () => {
  expect(marks("使用 fast mode 讀取", "使用 slow mode 讀寫")).toEqual([
    [["使用 ", false], ["fast", true], [" mode 讀", false], ["取", true]],
    [["使用 ", false], ["slow", true], [" mode 讀", false], ["寫", true]],
  ]);
});

test("a draft is recognised by what only it says, not by its file name", () => {
  const texts = ["# 稿\n\n系統先讀取正文，計算標準化的哈希。\n\n共同的一段話寫在這裡。", "# 稿\n\n系統先讀取正文，計算穩定的雜湊值。\n\n共同的一段話寫在這裡。", "完全另一份文件的開頭。"];
  expect(texts.map((_, i) => telling(texts, i))).toEqual(["…計算標準化的哈希。", "…計算穩定的雜湊值。", "完全另一份文件的開頭。"]);
  expect(telling(["一樣", "一樣"], 0)).toBe("一樣");
  expect(telling([""], 0)).toBe("");
});
