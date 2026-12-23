import { expect, test } from "vitest";
import { flow, necks, ribbon, tongue, within } from "../src/ribbon";

test("a passage lands level with itself, and several keep their order inside the card", () => {
  expect(necks([{ top: 40, bottom: 60 }], { top: 0, bottom: 100 })[0]).toMatchObject({ top: 40, bottom: 60, above: 40, below: 40 });
  expect(necks([{ top: 300, bottom: 320 }], { top: 0, bottom: 100 })[0]).toMatchObject({ top: 80, bottom: 100, below: 0 });
  for (const from of [[-50, -20, 10, 40], [90, 200, 260, 300], [0, 400, 420, 900]]) {
    const all = necks([{ top: from[0], bottom: from[1] }, { top: from[2], bottom: from[3] }], { top: 0, bottom: 100 });
    expect(all[0].top).toBeGreaterThanOrEqual(-1e-6);
    expect(all[0].bottom).toBeLessThanOrEqual(all[1].top + 1e-6);
    expect(all[1].bottom).toBeLessThanOrEqual(100 + 1e-6);
  }
});

test("scrolling one pixel never makes the shape jump", () => {
  const shape = (y: number) => {
    const a = { top: y, bottom: y + 60 };
    return ribbon(0, a, 90, necks([a], { top: 0, bottom: 300 })[0], 12).match(/-?[\d.]+/g)!.map(Number);
  };
  let worst = 0;
  for (let y = -200; y < 400; y++) {
    const [p, q] = [shape(y), shape(y + 1)];
    expect(q.length).toBe(p.length);
    p.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - q[i]))));
  }
  expect(worst).toBeLessThan(7);
});

test("curves leave and rejoin the straight edge with no change in curvature", () => {
  const all: [number, number][] = [[0, 0], ...flow([0, 0], [50, 0], [90, 20], [90, 50])];
  const bend = (p: number[], q: number[], r: number[], sign = 1) => {
    // 三次曲線在端點的曲率
    const [a, b] = [[q[0] - p[0], q[1] - p[1]], [r[0] - q[0], r[1] - q[1]]];
    return (sign * (2 / 3) * (a[0] * b[1] - a[1] * b[0])) / Math.hypot(a[0], a[1]) ** 3;
  };
  const end = all.length - 1;
  const inside = Math.max(...Array.from({ length: 7 }, (_, k) => Math.abs(bend(all[3 * k + 3], all[3 * k + 4], all[3 * k + 5]))));
  expect(Math.abs(bend(all[0], all[1], all[2]))).toBeLessThan(inside * 0.15);
  expect(Math.abs(bend(all[end], all[end - 1], all[end - 2]))).toBeLessThan(inside * 0.15);
  // 每一截之間方向一致
  for (let k = 3; k < end; k += 3) {
    const [p, q, r] = [all[k - 1], all[k], all[k + 1]];
    expect(Math.abs(Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.atan2(r[1] - q[1], r[0] - q[0]))).toBeLessThan(1e-6);
  }
});

test("a partner that leaves the view takes the link with it, one pixel at a time", () => {
  const a = { top: 200, bottom: 260 };
  const view = { top: 0, bottom: 500 };
  // 卡片越來越高，直到完全離開
  const last = necks([a], within({ top: -99.99, bottom: 0.01 }, view))[0];
  expect(last.bottom - last.top).toBeLessThan(0.02);
  const tip = necks([a], within({ top: -140, bottom: -40 }, view))[0];
  expect([tip.top, tip.bottom]).toEqual([0, 0]);
  let before: number[] | null = null;
  for (let t = 0; t <= 1; t += 0.001) {
    const all = tongue(0, a, 90, tip, t).match(/-?[\d.]+/g)!.map(Number);
    expect(all.every(Number.isFinite)).toBe(true);
    // 尖端的位置；曲線分成幾截會變，形狀不會
    const now = [Math.max(...all.filter((_, i) => i % 2 === 0)), Math.min(...all.filter((_, i) => i % 2))];
    if (before) now.forEach((v, i) => expect(Math.abs(v - before![i])).toBeLessThan(2));
    before = now;
  }
  // 收完就是平常收住的樣子
  const rest = tongue(0, a, 90, tip, 1).match(/-?[\d.]+/g)!.map(Number);
  expect(Math.max(...rest.filter((_, i) => i % 2 === 0))).toBeCloseTo(19, 0);
  expect(Math.min(...rest.filter((_, i) => i % 2))).toBeGreaterThan(198.5);
});
