import type { Token, Tokens } from "marked";
import { plainText, tokenize } from "../shared/render";

/**
 * Daily 的圓：今天的年輪。每收進一樣就多一圈，圈的粗細、起伏與顏色都來自那一樣東西。
 * 這裡只管形狀與動作，不知道視窗與檔案；靜止時完全不重畫。
 */

export type Ring = { kind: "text" | "head" | "list" | "link" | "image"; weight: number; seed: number; image?: string };

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 一天的內容 → 年輪，先收的在裡面 */
export function ringsOf(md: string): Ring[] {
  return tokenize(md)
    .filter((t, i) => i || t.type !== "heading")
    .map((t): Ring => {
      const image = /!\[[^\]]*\]\(([^)\s]+)\)/.exec(t.raw)?.[1];
      const only = (t as Tokens.Paragraph).tokens as Token[] | undefined;
      const long = plainText(t.raw).length;
      const kind = image ? "image" : t.type === "heading" ? "head" : t.type === "list" || t.type === "table" ? "list" : only?.length === 1 && only[0].type === "link" ? "link" : "text";
      return { kind, image, weight: image ? 2.6 : Math.min(2.6, 0.7 + Math.log10(long + 1) * 0.7), seed: hash(t.raw.trim()) };
    });
}

/** 每一圈的內緣與外緣，以半徑 1 計；多了就一起變細，永遠放得下 */
export function layout(weights: number[], open = 0): [number, number][] {
  const [inner, outer] = [0.13 + open * 0.52, 0.86 + open * 0.05];
  const total = weights.reduce((a, b) => a + b, 0);
  const unit = Math.min(0.078, (outer - inner) / Math.max(total, 1e-6));
  let at = inner;
  return weights.map((w) => {
    const from = at;
    at += w * unit;
    return [from, at - w * unit * 0.32];
  });
}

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
const ease = (t: number) => ((t) => t * t * (3 - 2 * t))(Math.max(0, Math.min(1, t)));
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
  private rings: { ring: Ring; grown: Spring }[] = [];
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
    if (there) this.r.x = this.base;
    this.wake();
  }

  /** 停在邊上，或整顆出來 */
  place(out: boolean, edge = this.edge) {
    this.edge = edge;
    this.x.to = out ? this.home : edge;
    this.wake();
  }
  get out() {
    return this.x.to !== this.edge;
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
  /** 換成這一天的年輪；多出來的從無到有長出來 */
  show(rings: Ring[], grow: boolean) {
    const old = this.rings;
    this.rings = rings.map((ring, i) => {
      const same = old[i]?.ring.seed === ring.seed ? old[i] : null;
      return same ?? { ring, grown: new Spring(grow && !this.still ? 0 : 1, 1, 90, 12) };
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
    const springs = [this.r, this.x, this.open, this.jelly, this.pull, this.bad, ...this.rings.map((r) => r.grown)];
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
    const [x, y, r] = [this.x.x, SIZE / 2, Math.max(0, this.r.x)];
    g.clearRect(0, 0, SIZE, SIZE);
    if (r < 0.5) return;
    const skin = (a: number) => this.skin(a, r, time);

    g.save();
    g.shadowColor = "rgba(0,0,0,0.26)";
    g.shadowBlur = 5 * small(r) * (Number(g.getTransform().a) || 1);
    g.shadowOffsetY = 1.5 * (Number(g.getTransform().a) || 1);
    g.fillStyle = paper;
    g.beginPath();
    this.loop(skin, x, y);
    g.fill();
    g.restore();
    if (this.bad.x > 0.01) {
      g.globalAlpha = Math.min(1, this.bad.x);
      g.fillStyle = wrong;
      g.beginPath();
      this.loop(skin, x, y);
      g.fill();
      g.globalAlpha = 1;
    }

    // 芯：一天還沒開始時就只有它
    const open = Math.max(0, Math.min(1, this.open.x));
    g.fillStyle = ink;
    g.globalAlpha = 0.5 * (1 - open);
    g.beginPath();
    g.arc(x, y, r * 0.055, 0, TAU);
    g.fill();

    const bands = layout(this.rings.map((o) => o.ring.weight * Math.max(0.001, o.grown.x)), open);
    this.rings.forEach(({ ring, grown }, i) => {
      const [from, to] = bands[i];
      const p = [0, 1, 2].map((k) => ((ring.seed >>> (k * 9)) % 628) / 100);
      const wave = (a: number) => 1 + 0.03 * Math.cos(2 * a + p[0]) + 0.02 * Math.cos(3 * a + p[1]) + 0.011 * Math.cos(5 * a + p[2]);
      const thick = (a: number) => (to - from) * (0.72 + 0.28 * Math.cos(a + p[1]) + 0.16 * Math.cos(4 * a + p[0]));
      const by = (a: number, v: number) => v * wave(a) * skin(a);
      g.beginPath();
      this.loop((a) => by(a, from + thick(a)), x, y);
      this.loop((a) => by(a, from), x, y, true);
      const picture = ring.image && this.tints.get(ring.image);
      g.fillStyle = picture || (ring.kind === "link" ? link : ink);
      g.globalAlpha = Math.max(0, Math.min(1, grown.x)) * (picture ? 0.92 : { head: 0.82, text: 0.5, list: 0.62, link: 0.6, image: 0.3 }[ring.kind]);
      g.fill();
    });
    g.globalAlpha = 1;
    for (const e of this.eating) this.meal(e, x, y, r, ink);
  }

  private meal(e: Eating, x: number, y: number, r: number, ink: string) {
    const { g } = this;
    const t = ease(e.at);
    const spin = t * 2.4 + (e.held ? e.since * 1.3 : 0);
    const [dx, dy] = [e.x - x, e.y - y];
    const far = Math.min(Math.hypot(dx, dy), r * 1.1) * (1 - t);
    const from = Math.atan2(dy, dx);
    const [mx, my] = [x + Math.cos(from + spin) * far, y + Math.sin(from + spin) * far];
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
        g.fillText(c, x + Math.cos(a) * d, y + Math.sin(a) * d);
      });
    } else if (e.meal?.kind === "page") {
      const lines = e.meal.lines;
      g.strokeStyle = ink;
      g.lineCap = "round";
      g.globalAlpha = 0.7;
      lines.forEach((n, i) => {
        // 直的一條，越靠近中心越彎，最後就是一圈
        const u = ease(e.at * 1.3 - (i / lines.length) * 0.3);
        const long = r * (0.5 + 0.6 * n) * (1 - u * 0.5);
        const bend = Math.max(0.001, u * 5.2);
        const rad = long / bend;
        const off = (i - (lines.length - 1) / 2) * 5.5 * (1 - u);
        g.lineWidth = 2.6 * (1 - u * 0.55);
        g.save();
        g.translate(mx + (x - mx) * u, my + (y - my) * u + off);
        g.rotate(u * 3 + (e.held ? e.since : 0) * u);
        g.beginPath();
        g.arc(0, rad * (1 - u), rad, -Math.PI / 2 - bend / 2, -Math.PI / 2 + bend / 2);
        g.globalAlpha = 0.7 * (1 - ease((u - 0.8) / 0.2));
        g.stroke();
        g.restore();
      });
    } else {
      // 還不知道是什麼：一滴墨
      g.fillStyle = ink;
      g.globalAlpha = 0.6;
      g.beginPath();
      g.arc(mx, my, r * 0.12 * (1 + 0.18 * Math.sin(e.since * 6)) * Math.max(0.05, size), 0, TAU);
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
