import type { Token, Tokens } from "marked";
import { plainText, tokenize } from "../shared/render";

/**
 * Daily 的圓：一條折過去的紙帶，和 App 圖示裡的是同一條。今天每收進一樣就接上一面，長短與顏色來自那一樣東西；
 * 剛收的最寬，朝著螢幕裡面，先收的往另一頭擠。還沒收東西時就是一張白紙。
 * 這裡只管形狀與動作，不知道視窗與檔案；靜止時完全不重畫。
 */

export type Panel = { kind: "text" | "head" | "list" | "link" | "image"; weight: number; seed: number; image?: string };

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 一天的內容 → 紙帶上的每一面，照收進來的順序 */
export function panelsOf(md: string): Panel[] {
  return tokenize(md)
    .filter((t, i) => i || t.type !== "heading")
    .map((t): Panel => {
      const image = /!\[[^\]]*\]\(([^)\s]+)\)/.exec(t.raw)?.[1];
      const only = (t as Tokens.Paragraph).tokens as Token[] | undefined;
      const long = plainText(t.raw).length;
      const kind = image ? "image" : t.type === "heading" ? "head" : t.type === "list" || t.type === "table" ? "list" : only?.length === 1 && only[0].type === "link" ? "link" : "text";
      return { kind, image, weight: image ? 2.6 : Math.min(2.6, 0.7 + Math.log10(long + 1) * 0.7), seed: hash(t.raw.trim()) };
    });
}

/** 紙帶有多長、舊的多快被擠窄（以圓的半徑、份量計） */
const LONG = 2.25;
const CROWD = 7;
/** 每一面從哪裡到哪裡，從最先收的那一頭算起。總長有限、越舊越窄，所以永遠放得下；多一樣只是接著擠一點，不會跳 */
export function layout(weights: number[]): [number, number][] {
  const total = weights.reduce((a, b) => a + b, 0);
  const none = Math.exp(-total / CROWD);
  const long = (LONG * -Math.expm1(-total * 1.4)) / Math.max(1e-9, 1 - none);
  let left = total;
  let at = 0;
  return weights.map((w) => {
    left -= w;
    const from = at;
    return [from, (at = long * (Math.exp(-Math.max(0, left) / CROWD) - none))];
  });
}

const ease = (t: number) => ((t) => t * t * (3 - 2 * t))(Math.max(0, Math.min(1, t)));
/** 紙帶的中線：平著進來、折上去、再平著出去。半徑 1，往下為正；有東西要進來時整條往下讓 */
export const fold = (x: number, open = 0) => 0.42 + 0.16 * open - (0.84 - 0.36 * open) * ease((x + 0.58) / 1.06);
/** 紙帶的半寬，與每一面斜切多少 */
const HALF = 0.35;
const CUT = 0.11;
/** 紙帶從圓的邊外開始 */
const START = -1.12;

export type Meal = { kind: "image"; picture: HTMLImageElement } | { kind: "text"; words: string } | { kind: "page"; lines: number[] };
type Eating = { meal: Meal | null; x: number; y: number; at: number; /** 停在中間等存好 */ held: boolean; since: number; done?: () => void };

/** 彈簧：k 越大越快，c 越小越會晃 */
class Spring {
  v = 0;
  constructor(public x: number, public to = x, private k = 210, private c = 19) {}
  step(dt: number) {
    this.v += ((this.to - this.x) * this.k - this.v * this.c) * dt;
    this.x += this.v * dt;
    if (Math.abs(this.to - this.x) < 0.002 && Math.abs(this.v) < 0.02) (this.x = this.to), (this.v = 0);
    return this.x !== this.to;
  }
}

export const SIZE = 160;
const TAU = Math.PI * 2;
const small = (r: number) => r / 24;

export class Orb {
  private g: CanvasRenderingContext2D;
  private frame = 0;
  private last = 0;
  private r = new Spring(0, 24, 420, 30);
  private base = 24;
  private x: Spring;
  private open = new Spring(0, 0, 160, 21);
  /** 表面的晃動 */
  private jelly = new Spring(0, 0, 260, 9);
  private pull = new Spring(0, 0, 170, 17);
  private angle = 0;
  private panels: { panel: Panel; grown: Spring }[] = [];
  /** 紙帶朝哪邊：新的一頭永遠朝螢幕裡面，換邊時整條翻過去 */
  private lean: Spring;
  private eating: Eating[] = [];
  private bad = new Spring(0, 0, 60, 14);
  private tints = new Map<string, string>();
  /** 完全靜下來時通知一次 */
  rest = () => {};

  /** there：畫面上已經有一顆整顆出來的，直接接著它 */
  constructor(private canvas: HTMLCanvasElement, private edge: number, private still = false, there = false) {
    const k = Math.max(2, devicePixelRatio || 1);
    canvas.width = canvas.height = SIZE * k;
    this.g = canvas.getContext("2d")!;
    this.g.scale(k, k);
    this.x = new Spring(there ? this.home : edge, edge, 420, 34);
    this.lean = new Spring(this.inward, this.inward, 120, 17);
    if (there) this.r.x = this.base;
    this.wake();
  }

  /** 停在邊上，或整顆出來 */
  place(out: boolean, edge = this.edge) {
    this.edge = edge;
    this.x.to = out ? this.home : edge;
    this.lean.to = this.inward;
    this.wake();
  }
  get out() {
    return this.x.to !== this.edge;
  }
  private get inward() {
    return this.edge > SIZE / 2 ? -1 : 1;
  }
  /** 整顆出來時離螢幕邊 30：原本停在邊上的滑鼠仍然在它上面，不必追過去 */
  private get home() {
    return this.edge > SIZE / 2 ? this.edge - 30 : this.edge + 30;
  }
  /** 離整顆出來的位置還差多少 */
  get lag() {
    return Math.abs(this.x.x - this.home);
  }
  size(r: number) {
    this.r.to = this.base = r;
    this.wake();
  }
  /** 整個視窗剛吞下去：脹一下再收回來 */
  gulp() {
    if (this.still) return;
    this.r.v += 260;
    this.jelly.v += 16;
    this.wake();
  }
  /** 有東西在上面：張開，表面朝它鼓起來 */
  reach(at: { x: number; y: number } | null) {
    this.open.to = at || this.eating.length ? 1 : 0;
    this.pull.to = at ? 1 : 0;
    this.r.to = this.base + (at ? 12 : this.eating.length ? 8 : 0);
    // 張開時往裡面讓一點，不會被螢幕邊切掉
    if (this.out) this.x.to = this.home + (at || this.eating.length ? (this.edge > SIZE / 2 ? -14 : 14) : 0);
    if (at) this.angle = Math.atan2(at.y - SIZE / 2, at.x - this.x.x);
    this.wake();
  }
  tint(image: string, color: string) {
    this.tints.set(image, color);
    this.wake();
  }
  /** 換成這一天的紙帶；多出來的從無到有接上去 */
  show(panels: Panel[], grow: boolean) {
    const old = this.panels;
    this.panels = panels.map((panel, i) => {
      const same = old[i]?.panel.seed === panel.seed ? old[i] : null;
      return same ?? { panel, grown: new Spring(grow && !this.still ? 0 : 1, 1, 90, 12) };
    });
    this.wake();
  }
  /** 開始吞；回傳的函式在存好（或失敗）時呼叫，吞完才會繼續 */
  eat(x: number, y: number): { shape: (m: Meal) => void; end: (ok: boolean) => Promise<void> } {
    const e: Eating = { meal: null, x, y, at: 0, held: true, since: 0 };
    this.eating.push(e);
    this.reach(null);
    return {
      shape: (m) => (e.meal ??= m),
      end: (ok) =>
        new Promise((done) => {
          e.held = false;
          e.done = () => {
            this.eating = this.eating.filter((o) => o !== e);
            this.jelly.v += this.still ? 0 : 26;
            if (!ok) (this.bad.x = 1), (this.jelly.v += this.still ? 0 : 30);
            this.reach(null);
            done();
          };
          if (this.still) e.at = 1;
          this.wake();
        }),
    };
  }
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = -1;
  }

  wake() {
    if (this.frame) return;
    this.last = 0;
    this.frame = requestAnimationFrame(this.tick);
  }
  private tick = (now: number) => {
    const dt = Math.min(0.034, this.last ? (now - this.last) / 1000 : 0.016);
    this.last = now;
    let moving = this.eating.length > 0;
    const springs = [this.r, this.x, this.open, this.jelly, this.pull, this.bad, this.lean, ...this.panels.map((r) => r.grown)];
    // 分兩小步，快的彈簧才穩
    for (const s of springs) {
      if (this.still) (s.x = s.to), (s.v = 0);
      else moving = [s.step(dt / 2), s.step(dt / 2)].some(Boolean) || moving;
    }
    for (const e of [...this.eating]) {
      e.since += dt;
      e.at = Math.min(e.held ? 0.55 : 1, e.at + dt / 0.75);
      if (e.at >= 1) e.done?.();
    }
    this.draw(now / 1000);
    this.frame = moving ? requestAnimationFrame(this.tick) : 0;
    if (!moving) this.rest();
  };

  /** 表面在這個角度離中心多遠 */
  private skin(a: number, r: number, time: number) {
    const d = Math.atan2(Math.sin(a - this.angle), Math.cos(a - this.angle));
    const j = this.jelly.x;
    return r * (1 + 0.24 * this.pull.x * Math.exp(-(d * d) / 0.5) - 0.05 * this.pull.x + j * 0.035 * Math.cos(2 * a + time * 3) + j * 0.022 * Math.cos(3 * a - time * 4));
  }
  private loop(at: (a: number) => number, x: number, y: number, back = false) {
    const n = 72;
    for (let i = 0; i <= n; i++) {
      const a = ((back ? n - i : i) / n) * TAU;
      const r = Math.max(0, at(a));
      this.g[i ? "lineTo" : "moveTo"](x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    this.g.closePath();
  }

  private draw(time: number) {
    const { g, canvas } = this;
    const css = getComputedStyle(canvas);
    const [ink, paper, wrong, link] = [css.color, css.caretColor, css.outlineColor, css.columnRuleColor];
    // 同一類相鄰的兩面，一面向光、一面背光
    const faces = { text: [css.borderTopColor, css.borderRightColor], list: [css.borderBottomColor, css.borderLeftColor], head: [ink, css.textDecorationColor], link: [link, css.webkitTextStrokeColor], image: [css.borderTopColor, css.borderRightColor] };
    const [x, y, r] = [this.x.x, SIZE / 2, Math.max(0, this.r.x)];
    g.clearRect(0, 0, SIZE, SIZE);
    if (r < 0.5) return;
    const disc = () => {
      g.beginPath();
      this.loop((a) => this.skin(a, r, time), x, y);
      g.fill();
    };
    g.fillStyle = paper;
    disc();
    if (this.bad.x > 0.01) {
      g.globalAlpha = Math.min(1, this.bad.x);
      g.fillStyle = wrong;
      disc();
      g.globalAlpha = 1;
    }

    const open = Math.max(0, Math.min(1, this.open.x));
    const lean = this.lean.x;
    const mid = (u: number) => fold(u, open) + this.jelly.x * 0.03 * Math.sin(3 * u + time * 4);
    const bands = layout(this.panels.map((o) => o.panel.weight * Math.max(0.001, o.grown.x)));
    g.save();
    // 只畫在紙上，不用裁切，圓的邊才不會多一圈淺色
    g.globalCompositeOperation = "source-atop";
    g.translate(x, y);
    g.scale(r * lean, r);
    // 新的先畫、舊的蓋上去，兩面之間不會有縫
    for (let i = bands.length - 1; i >= 0; i--) {
      const [from, to] = bands[i];
      if (to - from < 0.004) continue;
      const { panel } = this.panels[i];
      const end = START + to;
      g.fillStyle = (panel.image && this.tints.get(panel.image)) || faces[panel.kind][i % 2];
      g.beginPath();
      g.moveTo(START - CUT, mid(START - CUT) - HALF);
      for (let u = START; u < end - CUT; u += 0.05) g.lineTo(u, mid(u) - HALF);
      g.lineTo(end - CUT, mid(end - CUT) - HALF);
      g.lineTo(end + CUT, mid(end + CUT) + HALF);
      for (let u = end; u > START; u -= 0.05) g.lineTo(u, mid(u) + HALF);
      g.lineTo(START - CUT, mid(START - CUT) + HALF);
      g.fill();
    }
    g.restore();

    g.save();
    g.globalCompositeOperation = "destination-over";
    g.shadowColor = "rgba(0,0,0,0.26)";
    g.shadowBlur = 5 * small(r) * (Number(g.getTransform().a) || 1);
    g.shadowOffsetY = 1.5 * (Number(g.getTransform().a) || 1);
    g.fillStyle = paper;
    disc();
    g.restore();

    // 吞進去的走到紙帶新的那一頭，在那裡成為下一面
    const tip = Math.min(0.5, START + (bands.at(-1)?.[1] ?? 0.9));
    for (const e of this.eating) this.meal(e, x, y, r, ink, faces.text[0], [x + tip * lean * r, y + mid(tip) * r]);
  }

  private meal(e: Eating, x: number, y: number, r: number, ink: string, sheet: string, [tx, ty]: [number, number]) {
    const { g } = this;
    const t = ease(e.at);
    const spin = t * 2.4 + (e.held ? e.since * 1.3 : 0);
    const [dx, dy] = [e.x - x, e.y - y];
    const far = Math.min(Math.hypot(dx, dy), r * 1.1) * (1 - t);
    const from = Math.atan2(dy, dx);
    const [cx, cy] = [x + (tx - x) * t, y + (ty - y) * t];
    const [mx, my] = [cx + Math.cos(from + spin) * far, cy + Math.sin(from + spin) * far];
    const size = 1 - ease((e.at - 0.45) / 0.55);
    g.save();
    if (e.meal?.kind === "image") {
      const p = e.meal.picture;
      const [w, h] = [p.naturalWidth || 1, p.naturalHeight || 1];
      const k = ((r * 1.15) / Math.max(w, h)) * size;
      // 邊越吸越圓
      const c = (Math.min(w, h) * k * ease(e.at / 0.55)) / 2;
      g.translate(mx, my);
      g.rotate(t * 0.9);
      g.beginPath();
      g.roundRect((-w * k) / 2, (-h * k) / 2, w * k, h * k, c);
      g.clip();
      if (size > 0.01) g.drawImage(p, (-w * k) / 2, (-h * k) / 2, w * k, h * k);
    } else if (e.meal?.kind === "text") {
      const words = [...e.meal.words];
      g.fillStyle = ink;
      g.textAlign = "center";
      g.textBaseline = "middle";
      words.forEach((c, i) => {
        // 一個接一個：前面的字先進去
        const u = ease(e.at * 1.5 - (i / words.length) * 0.5);
        const a = from + (i / words.length) * TAU + u * 3.4 + (e.held ? e.since * 0.9 : 0);
        const d = r * 0.62 * (1 - u) + 1;
        g.globalAlpha = 1 - ease((u - 0.75) / 0.25);
        g.font = `600 ${Math.max(1, 12 * (1 - u * 0.65))}px system-ui, "PingFang TC", sans-serif`;
        g.fillText(c, x + (tx - x) * u + Math.cos(a) * d, y + (ty - y) * u + Math.sin(a) * d);
      });
    } else if (e.meal?.kind === "page") {
      const lines = e.meal.lines;
      g.strokeStyle = ink;
      g.lineCap = "round";
      g.globalAlpha = 0.7;
      lines.forEach((n, i) => {
        // 一行一行順著紙帶彎過去，貼上那一頭
        const u = ease(e.at * 1.3 - (i / lines.length) * 0.3);
        const long = r * (0.5 + 0.6 * n) * (1 - u * 0.75);
        const bend = Math.max(0.001, u * 1.4);
        const rad = long / bend;
        const off = (i - (lines.length - 1) / 2) * 5.5 * (1 - u);
        g.lineWidth = 2.6 * (1 - u * 0.55);
        g.save();
        g.translate(mx + (tx - mx) * u, my + (ty - my) * u + off);
        g.rotate(-this.lean.x * u * 0.8);
        g.beginPath();
        g.arc(0, rad * (1 - u), rad, -Math.PI / 2 - bend / 2, -Math.PI / 2 + bend / 2);
        g.globalAlpha = 0.7 * (1 - ease((u - 0.8) / 0.2));
        g.stroke();
        g.restore();
      });
    } else {
      // 還不知道是什麼：一張小紙片
      const w = r * 0.3 * (1 + 0.1 * Math.sin(e.since * 6)) * Math.max(0.05, size);
      g.fillStyle = sheet;
      g.translate(mx, my);
      g.rotate(spin * 0.6);
      g.beginPath();
      g.moveTo(-w * 0.7, -w);
      g.lineTo(w, -w);
      g.lineTo(w * 0.7, w);
      g.lineTo(-w, w);
      g.closePath();
      g.fill();
    }
    g.restore();
  }
}

/** 一張圖的主色：越鮮明的地方份量越重，大片的白底不會把它洗掉 */
export function toneOf(px: Uint8ClampedArray): string {
  let [r, g, b, n] = [0, 0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const [hi, lo] = [Math.max(px[i], px[i + 1], px[i + 2]), Math.min(px[i], px[i + 1], px[i + 2])];
    const w = 0.04 + (hi - lo) / 255 + (255 - hi) / 2000;
    (r += px[i] * w), (g += px[i + 1] * w), (b += px[i + 2] * w), (n += w);
  }
  return n ? `rgb(${[r, g, b].map((v) => Math.round(v / n)).join(" ")})` : "rgb(128 128 128)";
}
