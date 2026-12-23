/** 一段正文的右緣，與它要連到的那張卡片 */
export type Bank = { top: number; bottom: number };
/** neck 是連接碰到卡片的那一截；above、below 是上下還空著多少；edge 表示那一側就是卡片的邊，不是另一段連接 */
export type Neck = Bank & { above: number; below: number; first: boolean; last: boolean };

const ease = (t: number) => ((t) => t * t * (3 - 2 * t))(Math.max(0, Math.min(1, t)));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const n = (v: number) => v.toFixed(2);

/**
 * 每一段在卡片上靠岸的位置：盡量和原文同高，所以連接是平的；
 * 超出卡片才移進來，好幾段時依序排開，放不下就一起縮。
 */
export function necks(from: Bank[], card: Bank): Neck[] {
  const room = card.bottom - card.top;
  const total = from.reduce((s, f) => s + f.bottom - f.top, 0);
  const k = total > 0 ? Math.min(1, Math.max(0, room) / total) : 1;
  const gap = from.length > 1 ? Math.max(0, Math.min(18, (room - total * k) / (from.length - 1))) : 0;
  const out: Bank[] = [];
  let y = card.top;
  for (const f of from) {
    const top = Math.max(f.top, y);
    out.push({ top, bottom: top + (f.bottom - f.top) * k });
    y = out.at(-1)!.bottom + gap;
  }
  // 從底下往上推回卡片裡
  let end = card.bottom;
  for (const o of out.toReversed()) {
    const over = Math.max(0, o.bottom - end);
    o.top -= over;
    o.bottom -= over;
    end = o.top - gap;
  }
  return out.map((o, i) => {
    const [first, last] = [i === 0, i === out.length - 1];
    return { ...o, first, last, above: first ? o.top - card.top : (o.top - out[i - 1].bottom) / 2, below: last ? card.bottom - o.bottom : (out[i + 1].top - o.bottom) / 2 };
  });
}

type Point = [number, number];
const PIECES = 8;
/**
 * 兩端曲率都是零的曲線：從直線慢慢彎起來，再慢慢回到直線，看不出在哪裡接上。
 * 前三個控制點在起點的切線上，後三個在終點的切線上；SVG 只有三次曲線，所以分成幾截畫。
 */
export function flow(from: Point, a: Point, b: Point, to: Point): Point[] {
  const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const c = [from, mid(from, a), a, b, mid(b, to), to];
  const at = (list: Point[], t: number): Point => (list.length === 1 ? list[0] : at(list.slice(1).map((q, i) => [mix(list[i][0], q[0], t), mix(list[i][1], q[1], t)] as Point), t));
  const speed = c.slice(1).map((q, i): Point => [(5 * (q[0] - c[i][0])) / (3 * PIECES), (5 * (q[1] - c[i][1])) / (3 * PIECES)]);
  const out: Point[] = [];
  for (let k = 0; k < PIECES; k++) {
    const [t, u] = [k / PIECES, (k + 1) / PIECES];
    const [p, q, dp, dq] = [at(c, t), at(c, u), at(speed, t), at(speed, u)];
    out.push([p[0] + dp[0], p[1] + dp[1]], [q[0] - dq[0], q[1] - dq[1]], q);
  }
  return out;
}

/**
 * 像水滴碰到水滴：以原文的高度平平地過去，靠岸時向上下漾開，順著卡片的邊緣收掉。
 * 靠近卡片的角時，漾開的弧線與圓角逐漸合成一條，所以捲動時形狀是連續變化的，不會跳。
 */
function shape(x1: number, a: Bank, x2: number, neck: Neck, radius: number) {
  const w = x2 - x1;
  const slant = (neck.top + neck.bottom - a.top - a.bottom) / 2;
  // 斜著走時上緣與下緣錯開轉彎，中間才不會變細；本來就厚的不需要，免得擠到隔壁
  const thick = (a.bottom - a.top + neck.bottom - neck.top) / 2;
  const gentle = w * mix(0.24, 0.08, ease(thick / 90));
  // 很陡時橫著看的寬度就是全部：太寬的收成一束，才不會和旁邊幾條糊在一起
  const across = (thick * w) / (1.9 * Math.max(1, Math.abs(slant)));
  const slim = Math.max(-w * 0.2, Math.min(gentle, (11 - across) * 0.64));
  const turn = Math.max(-1, Math.min(1, slant / 120)) * mix(gentle, slim, ease((Math.abs(slant) - 110) / 160));
  /** side 是 -1 上緣、1 下緣 */
  const edge = (side: 1 | -1) => {
    const [y1, y2, room] = side < 0 ? [a.top, neck.top, neck.above] : [a.bottom, neck.bottom, neck.below];
    const flare = Math.min(Math.max(room, 0), w * 0.5);
    const left = room - flare;
    const inner = side < 0 ? !neck.first : !neck.last;
    // 旁邊還有別的連接時，兩邊的弧在中間相會
    const up = inner ? ease(room / 5) : ease(left / 22);
    const y = y2 + side * flare;
    const angle = (up * Math.PI) / 2;
    const long = mix(w * 0.48, flare * 0.72, up);
    const shift = -side * turn * (1 - up);
    return {
      y1,
      y,
      // 往旁邊漾開的那一側也要提早轉彎，不然會貼到對面那條邊，中間被掐細
      c1: [x1 + w * mix(0.48, 0.6, up) - side * turn, y1] as Point,
      c2: [x2 - long * Math.cos(angle) + shift, y - side * long * Math.sin(angle)] as Point,
      /** 卡片自己的圓角 */
      r: inner ? 0 : Math.min(radius, Math.max(0, left)),
      end: inner ? y : y2 + side * room,
    };
  };
  const [t, b] = [edge(-1), edge(1)];
  return { t, b, top: flow([x1, t.y1], t.c1, t.c2, [x2, t.y]), bottom: flow([x2, b.y], b.c2, b.c1, [x1, b.y1]) };
}
const p = (...v: number[]) => v.map(n).join(" ");

export function ribbon(x1: number, a: Bank, x2: number, neck: Neck, radius: number): string {
  const { t, b, top, bottom } = shape(x1, a, x2, neck, radius);
  // 圓角用三次曲線畫成真正的圓弧
  const q = 0.5523;
  return (
    `M${p(x1, t.y1)}C${p(...top.flat())}` +
    `V${n(t.end + t.r)}C${p(x2, t.end + t.r * (1 - q), x2 + t.r * (1 - q), t.end, x2 + t.r, t.end)}H${n(x2 + radius)}` +
    `V${n(b.end)}H${n(x2 + b.r)}C${p(x2 + b.r * (1 - q), b.end, x2, b.end - b.r * (1 - q), x2, b.end - b.r)}` +
    `V${n(b.y)}C${p(...bottom.flat())}Z`
  );
}

/** 只留下看得見的部分；整個在外面時是邊緣上的一點 */
export const within = (q: Bank, area: Bank): Bank => {
  const top = Math.max(area.top, Math.min(area.bottom, q.top));
  return { top, bottom: Math.max(top, Math.min(area.bottom, q.bottom)) };
};

/** 曲線從起點走到 x 為止的那一截，以及停下來時的方向 */
function until(from: Point, curve: Point[], x: number): { points: Point[]; end: Point; way: Point } {
  const out: Point[] = [];
  let a = from;
  for (let k = 0; k < curve.length; k += 3) {
    const [b, c, d] = curve.slice(k, k + 3);
    if (d[0] < x && k + 3 < curve.length) {
      out.push(b, c, (a = d));
      continue;
    }
    let [lo, hi] = [0, 1];
    const cut = (t: number) => {
      const m = (p: Point, q: Point): Point => [mix(p[0], q[0], t), mix(p[1], q[1], t)];
      const [ab, bc, cd] = [m(a, b), m(b, c), m(c, d)];
      const [abc, bcd] = [m(ab, bc), m(bc, cd)];
      return { ab, abc, bcd, at: m(abc, bcd) };
    };
    for (let i = 0; i < 22; i++) {
      const t = (lo + hi) / 2;
      if (cut(t).at[0] < x) lo = t;
      else hi = t;
    }
    const { ab, abc, bcd, at } = cut(hi);
    const [dx, dy] = [bcd[0] - abc[0], bcd[1] - abc[1]];
    const long = Math.hypot(dx, dy) || 1;
    return { points: [...out, ab, abc, at], end: at, way: [dx / long, dy / long] };
  }
  return { points: out, end: a, way: [1, 0] };
}

/**
 * 收回到一半的連接。t 是 0 時碰著對岸，是 1 時就是 cap 的樣子；
 * 中間像水滴離開水面，圓圓的一端沿著原本的曲線退回來。
 */
export function tongue(x1: number, a: Bank, x2: number, neck: Neck, t: number): string {
  // 最後一段完全放平，和 cap 接得上
  const flat = ease((t - 0.8) / 0.2);
  const { b, top, bottom } = shape(x1, a, x2, { ...neck, top: mix(neck.top, a.top, flat), bottom: mix(neck.bottom, a.bottom, flat), above: neck.above * (1 - flat), below: neck.below * (1 - flat) }, 0);
  const x = mix(x2, x1 + 9, t);
  const back = [...bottom.toReversed().slice(1), [x2, b.y] as Point];
  const [up, down] = [until([x1, a.top], top, x), until([x1, a.bottom], back, x)];
  const gap: Point = [down.end[0] - up.end[0], down.end[1] - up.end[1]];
  const long = Math.hypot(...gap) || 1;
  const across: Point = [gap[0] / long, gap[1] / long];
  let way: Point = [up.way[0] + down.way[0], up.way[1] + down.way[1]];
  const size = Math.hypot(...way) || 1;
  way = [way[0] / size, way[1] / size];
  const r = Math.min(10, long / 2);
  const at = (o: Point, f: number, c: number): Point => [o[0] + way[0] * r * f + across[0] * r * c, o[1] + way[1] * r * f + across[1] * r * c];
  const q = 0.5523;
  const nose = [at(up.end, q, 0), at(up.end, 1, 1 - q), at(up.end, 1, 1)];
  const chin = [at(down.end, 1, q - 1), at(down.end, q, 0), down.end];
  const home = [[x1, a.bottom] as Point, ...down.points].toReversed().slice(1);
  return `M${p(x1, a.top)}C${p(...up.points.flat())}C${p(...nose.flat())}L${p(...at(down.end, 1, -1))}C${p(...chin.flat())}C${p(...home.flat())}Z`;
}

/** 沒有連出去的那一端：圓潤地收住 */
export function cap(x: number, a: Bank): string {
  const r = Math.min(10, (a.bottom - a.top) / 2);
  const q = r * 0.5523;
  // 右邊留出頁碼的位置
  return `M${n(x)} ${n(a.top)}h9c${n(q)} 0 ${n(r)} ${n(r - q)} ${n(r)} ${n(r)}V${n(a.bottom - r)}c0 ${n(q)} ${n(q - r)} ${n(r)} ${n(-r)} ${n(r)}h-9Z`;
}
