import { expect, test } from "vitest";
import { layout, ringsOf, toneOf } from "../src/orb";

test("every thing collected in a day is one ring, in order", () => {
  const rings = ringsOf("# 12 月 23 日\n\n一段話。\n\n![](_assets/a.png)\n\n- 買紙\n- 打樣\n\n[a.com](https://a.com)\n\n## 筆記\n");
  expect(rings.map((r) => r.kind)).toEqual(["text", "image", "list", "link", "head"]);
  expect(rings[1].image).toBe("_assets/a.png");
  expect(ringsOf("")).toEqual([]);
  // 後面再加一樣，前面的樣子不變
  expect(ringsOf("# 日\n\n甲。\n\n乙。\n")[0]).toEqual(ringsOf("# 日\n\n甲。\n")[0]);
});

test("rings never overlap and always fit, however full the day", () => {
  for (const n of [1, 5, 40, 400])
    for (const open of [0, 0.5, 1]) {
      const bands = layout(Array.from({ length: n }, (_, i) => 1 + (i % 3)), open);
      bands.forEach(([from, to], i) => {
        expect(to).toBeGreaterThan(from);
        if (i) expect(from).toBeGreaterThanOrEqual(bands[i - 1][1]);
        expect(to).toBeLessThan(0.95);
      });
    }
});

test("a picture's colour is not washed out by its white background", () => {
  const px = new Uint8ClampedArray(Array.from({ length: 100 }, (_, i) => (i < 80 ? [255, 255, 255, 255] : [200, 40, 30, 255])).flat());
  const [r, g] = toneOf(px).match(/\d+/g)!.map(Number);
  expect(r - g).toBeGreaterThan(90);
});
