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
  const k = Math.min(1, room / total);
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
export function ribbon(x1: number, a: Bank, x2: number, neck: Neck, radius: number): string {
  const w = x2 - x1;
  const slant = (neck.top + neck.bottom - a.top - a.bottom) / 2;
  // 斜著走時上緣與下緣錯開轉彎，中間才不會變細；本來就厚的不需要，免得擠到隔壁
  const turn = Math.max(-1, Math.min(1, slant / 120)) * w * mix(0.24, 0.08, ease((a.bottom - a.top) / 90));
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
      c1: [x1 + w * mix(0.48, 0.6, up) + shift, y1] as Point,
      c2: [x2 - long * Math.cos(angle) + shift, y - side * long * Math.sin(angle)] as Point,
      /** 卡片自己的圓角 */
      r: inner ? 0 : Math.min(radius, Math.max(0, left)),
      end: inner ? y : y2 + side * room,
    };
  };
  const [t, b] = [edge(-1), edge(1)];
  const p = (...v: number[]) => v.map(n).join(" ");
  const top = flow([x1, t.y1], t.c1, t.c2, [x2, t.y]);
  const bottom = flow([x2, b.y], b.c2, b.c1, [x1, b.y1]);
  // 圓角用三次曲線畫成真正的圓弧
  const q = 0.5523;
  return (
    `M${p(x1, t.y1)}C${p(...top.flat())}` +
    `V${n(t.end + t.r)}C${p(x2, t.end + t.r * (1 - q), x2 + t.r * (1 - q), t.end, x2 + t.r, t.end)}H${n(x2 + radius)}` +
    `V${n(b.end)}H${n(x2 + b.r)}C${p(x2 + b.r * (1 - q), b.end, x2, b.end - b.r * (1 - q), x2, b.end - b.r)}` +
    `V${n(b.y)}C${p(...bottom.flat())}Z`
  );
}

/** 沒有連出去的那一端：圓潤地收住 */
export function cap(x: number, a: Bank): string {
  const r = Math.min(10, (a.bottom - a.top) / 2);
  const q = r * 0.5523;
  // 右邊留出頁碼的位置
  return `M${n(x)} ${n(a.top)}h9c${n(q)} 0 ${n(r)} ${n(r - q)} ${n(r)} ${n(r)}V${n(a.bottom - r)}c0 ${n(q)} ${n(q - r)} ${n(r)} ${n(-r)} ${n(r)}h-9Z`;
}
