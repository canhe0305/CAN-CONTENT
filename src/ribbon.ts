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

/** 很陡的幾條排成一束：各走哪一條線（中段的 x），最寬多少 */
export type Lane = { at: number; width: number };
const slope = (a: Bank, neck: Bank) => (neck.top + neck.bottom - a.top - a.bottom) / 2;
/** 多陡：0 是平緩的，自己走；1 是完全照著排好的線走 */
export const steepness = (a: Bank, neck: Bank) => ease((Math.abs(slope(a, neck)) - 40) / 130);

/**
 * 把同時很陡的連接排成間距一致的一束。weight 是每一條算多少，慢慢變成 0 時旁邊的會慢慢讓回來，不會跳。
 * 由上到下給；往上走的，上面那條在左邊；往下走的相反。
 */
export function lanes(list: { x1: number; a: Bank; x2: number; neck: Bank; weight: number }[]): Lane[] {
  const up = list.map((l) => slope(l.a, l.neck) < 0);
  return list.map((l, i) => {
    const [w, mid] = [l.x2 - l.x1, (l.x1 + l.x2) / 2];
    let [total, before] = [0, 0];
    list.forEach((o, j) => {
      if (up[j] !== up[i]) return;
      total += o.weight;
      if (j < i) before += o.weight;
    });
    const span = Math.min(w * 0.62, total * 30);
    const place = total > 0 ? (before + l.weight / 2) / total - 0.5 : 0;
    return { at: mid + (up[i] ? 1 : -1) * place * span, width: Math.min(24, (span / Math.max(1, total)) * 0.56) };
  });
}

/** 兩條邊之間最窄的地方有多寬 */
function narrowest(a: Point[], b: Point[]): number {
  let least = Infinity;
  for (let i = 3; i < a.length - 3; i += 3)
    for (let j = 0; j + 3 < b.length; j += 3) {
      const [p, q, r] = [a[i], b[j], b[j + 3]];
      const [dx, dy] = [r[0] - q[0], r[1] - q[1]];
      const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / (dx * dx + dy * dy || 1)));
      least = Math.min(least, Math.hypot(p[0] - q[0] - dx * t, p[1] - q[1] - dy * t));
    }
  return least;
}

/**
 * 上下兩條邊各是一條弧，從頭到尾只彎一次。
 * 接點沿著卡片的外框走，包括圓角，並且永遠和它相切，所以不會有缺口；越陡漾得越小，中間才不會被掐細。
 */
function shape(x1: number, a: Bank, x2: number, neck: Neck, radius: number, lane?: Lane) {
  const slant = slope(a, neck);
  const steep = steepness(a, neck);
  const w = x2 - x1;
  const flare = mix(w * 0.5, 16, ease(Math.abs(slant) / 170));
  const thick = (a.bottom - a.top + neck.bottom - neck.top) / 2;
  // 斜著走時上緣與下緣錯開一點，中間才不會變細；本來就厚的不需要，免得擠到隔壁
  const gentle = Math.max(-1, Math.min(1, slant / 120)) * w * mix(0.24, 0.08, ease(thick / 90));
  const { at, width } = lane ?? { at: (x1 + x2) / 2, width: 24 };
  const half = (Math.sign(slant) * Math.min(width, (thick * w) / (1.9 * Math.max(1, Math.abs(slant))) + 3)) / 2;
  /** side 是 -1 上緣、1 下緣 */
  const edge = (side: 1 | -1, more: number) => {
    const [y1, y2, room] = side < 0 ? [a.top, neck.top, Math.max(0, neck.above)] : [a.bottom, neck.bottom, Math.max(0, neck.below)];
    const lined = Math.max(-w * 0.46, Math.min(w * 0.46, (at - side * half - (x1 + x2) / 2) / 0.78));
    const shift = mix(-side * gentle, lined, steep) - side * Math.sign(slant) * more;
    const inner = side < 0 ? !neck.first : !neck.last;
    // 離角落越近，接點越往圓角的另一頭滑，直到和卡片的邊齊平；兩段之間則各讓一半
    const turn = inner ? 1 - ease(room / 6) : 1 - ease((room - flare * 0.5) / (flare * 0.5 + radius));
    const [c, h] = [Math.cos((turn * Math.PI) / 2), Math.sin((turn * Math.PI) / 2)];
    const reach = inner ? Math.min(room, flare) : mix(Math.min(room - radius, flare), room, turn) - radius * (1 - h) * turn;
    const end: Point = [x2 + (inner ? 0 : radius * (1 - c)), y2 + side * Math.max(0, reach)];
    const curve = flow(
      [x1, y1],
      [x1 + w * mix(0.48, 0.6, c) + shift, y1],
      [end[0] - w * 0.48 * h + shift * h, end[1] - side * Math.max(6, Math.abs(end[1] - y2)) * 0.8 * c],
      end,
    );
    return { end, curve };
  };
  // 中段比該有的粗細還細，就把兩條邊再錯開一點
  const least = Math.min(10, width * 0.9, (a.bottom - a.top) * 0.8, (neck.bottom - neck.top) * 0.8);
  let [t, b, more] = [edge(-1, 0), edge(1, 0), 0];
  for (let i = 0; i < 6 && more < w * 0.3; i++) {
    const lack = least - narrowest([[x1, a.top], ...t.curve], [[x1, a.bottom], ...b.curve]);
    if (lack < 0.2) break;
    more = Math.min(w * 0.3, more + lack * 0.6);
    [t, b] = [edge(-1, more), edge(1, more)];
  }
  return { top: t.curve, bottom: [[x1, a.bottom] as Point, ...b.curve].toReversed().slice(1), t: t.end, b: b.end };
}
const p = (...v: number[]) => v.map(n).join(" ");

/** 碰著卡片的那一側：伸進卡片裡，接點之間由卡片自己蓋住 */
const shore = (x2: number, { t, b }: ReturnType<typeof shape>, radius: number) => `L${p(Math.max(t[0], x2 + radius), t[1])}L${p(Math.max(b[0], x2 + radius), b[1])}L${p(...b)}`;

export function ribbon(x1: number, a: Bank, x2: number, neck: Neck, radius: number, lane?: Lane): string {
  const s = shape(x1, a, x2, neck, radius, lane);
  return `M${p(x1, a.top)}C${p(...s.top.flat())}${shore(x2, s, radius)}C${p(...s.bottom.flat())}Z`;
}

/** 離得夠近才連；越拉越遠就慢慢淡掉。0 是連著，1 是完全分開 */
export const apart = (a: Bank, b: Bank) => ease((Math.max(a.top - b.bottom, b.top - a.bottom) - 24) / 90);

/** 沒有連出去的那一端：圓潤地收住 */
export function cap(x: number, a: Bank): string {
  const r = Math.min(10, (a.bottom - a.top) / 2);
  const q = r * 0.5523;
  // 右邊留出頁碼的位置
  return `M${n(x)} ${n(a.top)}h9c${n(q)} 0 ${n(r)} ${n(r - q)} ${n(r)} ${n(r)}V${n(a.bottom - r)}c0 ${n(q)} ${n(q - r)} ${n(r)} ${n(-r)} ${n(r)}h-9Z`;
}
