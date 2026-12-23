import { expect, test } from "vitest";
import { fold, layout, panelsOf, toneOf } from "../src/daily/orb";
import { dated, todayOf } from "../src/shared/today";

test("every thing collected in a day is one panel of the band, in order", () => {
  const panels = panelsOf("# 12 月 23 日\n\n一段話。\n\n![](_assets/a.png)\n\n- 買紙\n- 打樣\n\n[a.com](https://a.com)\n\n## 筆記\n");
  expect(panels.map((r) => r.kind)).toEqual(["text", "image", "list", "link", "head"]);
  expect(panels[1].image).toBe("_assets/a.png");
  expect(panelsOf("")).toEqual([]);
  // 後面再加一樣，前面的樣子不變
  expect(panelsOf("# 日\n\n甲。\n\n乙。\n")[0]).toEqual(panelsOf("# 日\n\n甲。\n")[0]);
});

const day = (n: number) => Array.from({ length: n }, (_, i) => 0.9 + (i % 4) * 0.55);

test("panels follow one another without gaps and always fit, however full the day", () => {
  for (const n of [1, 5, 40, 400]) {
    const bands = layout(day(n));
    expect(bands[0][0]).toBe(0);
    bands.forEach(([from, to], i) => {
      expect(to).toBeGreaterThan(from);
      if (i) expect(from).toBe(bands[i - 1][1]);
    });
    // 整條紙帶從圓外開始，最長也只剛好走完整個圓
    expect(bands[n - 1][1]).toBeLessThanOrEqual(2.25);
    // 剛收的一定看得見
    expect(bands[n - 1][1] - bands[n - 1][0]).toBeGreaterThan(0.2);
  }
  expect(layout([])).toEqual([]);
});

test("one thing is already enough to reach past the middle, so half a circle shows it", () => {
  expect(layout([0.9])[0][1]).toBeGreaterThan(1.12);
});

test("a new panel grows from nothing: the ones before it slide, never jump, and never move forward", () => {
  for (const n of [1, 5, 40]) {
    let before = layout(day(n));
    // 剛出現的那一刻，前面的完全不動
    layout([...day(n), 0.001]).slice(0, n).forEach(([, to], i) => expect(Math.abs(to - before[i][1])).toBeLessThan(0.002));
    for (let g = 0.02; g <= 1; g += 0.02) {
      const now = layout([...day(n), 1.8 * g]);
      before.forEach(([from, to], i) => {
        expect(Math.abs(now[i][1] - to)).toBeLessThan(0.05);
        if (n > 1 && i < n - 1) expect(now[i][1]).toBeLessThanOrEqual(to + 1e-9);
        expect(now[i][0]).toBeGreaterThanOrEqual(Math.min(0, from));
      });
      before = now.slice(0, n);
    }
  }
});

test("the band is one smooth fold inside the circle, and sinks to make room", () => {
  for (const open of [0, 0.5, 1])
    for (let x = -1.2; x < 1.2; x += 0.01) {
      expect(Math.abs(fold(x + 0.01, open) - fold(x, open))).toBeLessThan(0.02);
      expect(fold(x + 0.01, open)).toBeLessThanOrEqual(fold(x, open));
      expect(Math.abs(fold(x, open))).toBeLessThan(0.65);
    }
  for (let x = -1; x <= 1; x += 0.1) expect(fold(x, 1)).toBeGreaterThan(fold(x, 0));
});

test("a picture's colour is not washed out by its white background", () => {
  const px = new Uint8ClampedArray(Array.from({ length: 100 }, (_, i) => (i < 80 ? [255, 255, 255, 255] : [200, 40, 30, 255])).flat());
  const [r, g] = toneOf(px).match(/\d+/g)!.map(Number);
  expect(r - g).toBeGreaterThan(90);
});

test("one document holds every day; the circle shows only today", () => {
  const text = "# Daily\n\n## 2026 年 12 月 2 日\n\n早的\n\n## 2026 年 12 月 23 日\n\n甲\n\n## 自己的標題\n\n乙\n";
  expect(todayOf(text, "2026-12-23").trim()).toBe("甲\n\n## 自己的標題\n\n乙");
  expect(todayOf(text, "2026-12-24")).toBe("");
  expect(todayOf("", "2026-12-24")).toBe("");
});

test("a new day gets one small date; nothing already written is touched", () => {
  const a = dated("", "2026-12-23");
  expect(a).toBe("# Daily\n\n## 2026 年 12 月 23 日\n\n");
  expect(dated(a, "2026-12-23")).toBe(a);
  expect(dated("# Daily\n\n甲\n\n## 2030 年 1 月 1 日", "2026-12-24")).toBe("# Daily\n\n甲\n\n## 2030 年 1 月 1 日\n\n## 2026 年 12 月 24 日\n\n");
});
