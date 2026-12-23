import { expect, test } from "vitest";
import { apart, flow, necks, ribbon } from "../src/editor/ribbon";

const nums = (d: string) => d.match(/-?[\d.]+/g)!.map(Number);

test("the links of one card share its whole edge, in order, with nothing left over", () => {
  expect(necks([{ top: 300, bottom: 320 }], { top: 0, bottom: 100 })).toEqual([{ top: 0, bottom: 100, up: 0, down: 0 }]);
  for (const from of [[-50, -20, 10, 40], [90, 200, 260, 300], [0, 400, 420, 900], [-900, -800, 700, 800]]) {
    const all = necks([{ top: from[0], bottom: from[1] }, { top: from[2], bottom: from[3] }], { top: 0, bottom: 100 });
    expect(all[0].top).toBe(0);
    expect(all[0].bottom).toBe(all[1].top);
    expect(all[1].bottom).toBe(100);
    for (const o of all) expect(o.bottom - o.top - o.up - o.down).toBeGreaterThan(10);
  }
});

test("however far away, both edges arrive level with the card and never cross", () => {
  for (const y of [-900, -200, 0, 130, 290, 500, 1500]) {
    const a = { top: y, bottom: y + 40 };
    const d = ribbon(0, a, 80, necks([a], { top: 0, bottom: 300 })[0], 12);
    const top = [0, y, ...nums(d.slice(d.indexOf("C"), d.indexOf("H")))];
    expect(top.slice(-2)).toEqual([80, 0]);
    expect(top.at(-3)).toBe(0); // 最後一段是水平的
    const bottom = nums(d.slice(d.lastIndexOf("H"))).slice(1);
    expect(bottom[1]).toBe(300);
    // 每個接點都由左往右，不回頭
    for (let i = 6; i < top.length; i += 6) expect(top[i]).toBeGreaterThanOrEqual(top[i - 6]);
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

test("how far apart two passages are, whichever is higher", () => {
  const a = { top: 200, bottom: 260 };
  expect(apart(a, { top: 300, bottom: 380 })).toBe(40);
  expect(apart(a, { top: 60, bottom: 150 })).toBe(50);
  expect(apart(a, { top: 220, bottom: 380 })).toBeLessThan(0);
});
