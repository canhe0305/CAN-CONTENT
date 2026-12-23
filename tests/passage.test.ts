// @vitest-environment jsdom
import { expect, test } from "vitest";
import { ease, enter, leave } from "../src/app/passage";

test("the paper starts gently, never turns back, and stops exactly in place", () => {
  expect(ease(0)).toBe(0);
  expect(ease(1)).toBe(1);
  expect(ease(0.05)).toBeLessThan(0.03);
  for (let i = 1; i <= 100; i++) expect(ease(i / 100)).toBeGreaterThanOrEqual(ease((i - 1) / 100));
});

test("without a home or a page on screen there is nothing to move", () => {
  expect(enter("/x")).toBeNull();
  expect(leave()).toBeNull();
});
