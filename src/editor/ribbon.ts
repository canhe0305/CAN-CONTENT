/** 一段正文的右緣，與它要連到的那張卡片 */
export type Bank = { top: number; bottom: number };
/** 一條連接占卡片外框的哪一截；up、down 是和隔壁那條之間的空隙收尾的半徑，0 表示那一側就是卡片自己的邊 */
export type Neck = Bank & { up: number; down: number };

const n = (v: number) => v.toFixed(2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * 同一張卡片的連接把它的左緣從頭到尾分完：第一條的上緣就是卡片的上緣，最後一條的下緣就是卡片的下緣。
 * 分界盡量落在兩段原文之間，超出卡片才移進來，放不下就一起縮。
 */
export function necks(from: Bank[], card: Bank): Neck[] {
  const room = Math.max(0, card.bottom - card.top);
  const least = Math.min(24, room / Math.max(1, from.length));
  const cuts = from.slice(1).map((f, i) => (from[i].bottom + f.top) / 2);
  cuts.forEach((c, i) => (cuts[i] = Math.max(c, (cuts[i - 1] ?? card.top) + least)));
  for (let i = cuts.length - 1; i >= 0; i--) cuts[i] = Math.min(cuts[i], (cuts[i + 1] ?? card.bottom) - least);
  const tip = (i: number) => (i < 0 || i >= cuts.length ? 0 : Math.max(0, Math.min(6, least / 3, (from[i + 1].top - from[i].bottom) / 2)));
  return from.map((_, i) => ({ top: cuts[i - 1] ?? card.top, bottom: cuts[i] ?? card.bottom, up: tip(i - 1), down: tip(i) }));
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
 * 上下兩條邊各是一條 S：水平離開正文，水平抵達卡片的外框，中間只轉一次，所以連接和卡片是同一個輪廓。
 * 卡片的圓角整個在裡面，不會露出來。
 */
export function ribbon(x1: number, a: Bank, x2: number, neck: Neck, radius: number): string {
  const w = x2 - x1;
  // 越斜，看起來就越細：很細的補一點，厚的讓一點給旁邊的空隙
  const slant = Math.abs(neck.top + neck.bottom - a.top - a.bottom) / 2;
  const thick = (((a.bottom - a.top + neck.bottom - neck.top) / 2) * w) / Math.hypot(w, slant * 1.9);
  const inset = Math.max(-8, Math.min(5, (thick - 14) / 2));
  /** side 是 -1 上緣、1 下緣；空隙的尾端是一個半圓 */
  const edge = (side: 1 | -1, y1: number, y2: number, r: number) => {
    const to: Point = [x2 - r, y2 - side * r];
    const dy = to[1] - y1;
    const shift = side * inset * (dy / (Math.abs(dy) + 60));
    return flow([x1, y1], [x1 + (to[0] - x1) * 0.56 + shift, y1], [to[0] - (to[0] - x1) * 0.56 + shift, to[1]], to);
  };
  const q = 0.4477;
  const top = edge(-1, a.top, neck.top, neck.up);
  const bottom = [[x1, a.bottom] as Point, ...edge(1, a.bottom, neck.bottom, neck.down)].toReversed();
  const [u, d, t, b] = [neck.up, neck.down, neck.top, neck.bottom];
  // 伸進卡片裡一個圓角那麼深，接縫由同色的卡片蓋住
  return `M${p(x1, a.top)}C${p(...top.flat())}${u ? `C${p(x2 - u * q, t + u, x2, t + u * q, x2, t)}` : ""}H${n(x2 + radius)}V${n(b)}H${n(x2)}${d ? `C${p(x2, b - d * q, x2 - d * q, b - d, x2 - d, b - d)}` : ""}C${p(...bottom.slice(1).flat())}Z`;
}
const p = (...v: number[]) => v.map(n).join(" ");

/** 上下離多遠；有重疊時是負的 */
export const apart = (a: Bank, b: Bank) => Math.max(a.top - b.bottom, b.top - a.bottom);

/** 沒有連出去的那一端：圓潤地收住 */
export function cap(x: number, a: Bank): string {
  const r = Math.min(10, (a.bottom - a.top) / 2);
  const q = r * 0.5523;
  // 右邊留出頁碼的位置
  return `M${n(x)} ${n(a.top)}h9c${n(q)} 0 ${n(r)} ${n(r - q)} ${n(r)} ${n(r)}V${n(a.bottom - r)}c0 ${n(q)} ${n(q - r)} ${n(r)} ${n(-r)} ${n(r)}h-9Z`;
}
