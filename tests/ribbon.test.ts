import { expect, test } from "vitest";
import { apart, flow, lanes, necks, ribbon } from "../src/ribbon";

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

test("a link lets go gradually as the two sides drift apart", () => {
  const a = { top: 200, bottom: 260 };
  const at = (y: number) => apart(a, { top: y, bottom: y + 80 });
  expect(at(220)).toBe(0);
  expect(at(400)).toBe(1);
  expect(at(0)).toBe(1);
  for (let y = 0; y < 500; y++) expect(Math.abs(at(y + 1) - at(y))).toBeLessThan(0.02);
});

test("several steep links run as one evenly spaced bundle, and one leaving never makes the rest jump", () => {
  const at = (n: number, last = 1) => lanes(Array.from({ length: n }, (_, i) => ({ x1: 0, x2: 120, a: { top: 600 + i * 70, bottom: 650 + i * 70 }, neck: { top: i * 70, bottom: 50 + i * 70 }, weight: i === n - 1 ? last : 1 })));
  const five = at(5);
  const gaps = five.slice(1).map((l, i) => l.at - five[i].at);
  gaps.forEach((g) => expect(g).toBeCloseTo(gaps[0], 6));
  expect(gaps[0] - five[0].width).toBeGreaterThan(5);
  expect(five[0].at + five[4].at).toBeCloseTo(120, 6);
  at(5, 0).slice(0, 4).forEach((l, i) => expect(l.at).toBeCloseTo(at(4)[i].at, 6));
});
