import { expect, test } from "vitest";
import { edits } from "../src/shared/edits";

const apply = (s: string, list: ReturnType<typeof edits>) => list.toReversed().reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), s);

test("changes far apart stay apart", () => {
  const now = "a\n\n第一段\n\nb\n\n第二段\n\nc";
  const next = "a\n\n第一段改\n\nb\n\n第二\n\nc";
  expect(edits(now, next)).toHaveLength(2);
  expect(apply(now, edits(now, next))).toBe(next);
});

test("any two texts: applying the edits gives exactly the other", () => {
  let seed = 7;
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let k = 0; k < 3000; k++) {
    const make = () => Array.from({ length: rand(9) }, () => ["", "甲", "乙", "丙", "甲乙", "丁丁"][rand(6)]).join("\n");
    const [a, b] = [make(), make()];
    const list = edits(a, b);
    list.forEach((e, i) => expect(e.from).toBeGreaterThanOrEqual(i ? list[i - 1].to : 0));
    expect(apply(a, list)).toBe(b);
  }
});
