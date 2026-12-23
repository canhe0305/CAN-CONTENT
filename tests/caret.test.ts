import { expect, test } from "vitest";
import { sourceAt } from "../src/slides/Pieces";

const at = (source: string, shown: string, fresh = false) => {
  const i = sourceAt(source, shown, fresh)!;
  return `${source.slice(0, i)}|${source.slice(i)}`;
};

test("clicking on a slide lands on that character, never inside hidden marks", () => {
  expect(at("[site](https://site.org/x)it is", "site", true)).toBe("[site](https://site.org/x)|it is");
  expect(at("[site](https://site.org/x)it is", "siteit ")).toBe("[site](https://site.org/x)it |is");
  expect(at("前面**重點**後面", "前面重點", true)).toBe("前面**重點**|後面");
  expect(at("前面**重點**後面", "前面重")).toBe("前面**重|點**後面");
  expect(at("- 甲\n- 乙丙", "甲\n乙")).toBe("- 甲\n- 乙|丙");
  expect(at("```js\nlet a\n```", "", true)).toBe("```js\n|let a\n```");
  expect(at("two words here", "two ")).toBe("two |words here");
  expect(at("甲  \n乙", "甲乙")).toBe("甲  \n乙|");
  expect(at("甲  \n乙", "甲", true)).toBe("甲  \n|乙");
  expect(at("2 * 3 是六", "2 * 3 ")).toBe("2 * 3 |是六");
  expect(at("_斜體_後", "斜體", true)).toBe("_斜體_|後");
  expect(at("[甲](https://a.b/c_(d))乙", "甲", true)).toBe("[甲](https://a.b/c_(d))|乙");
});
