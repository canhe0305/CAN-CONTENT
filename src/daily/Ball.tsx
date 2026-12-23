import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { api, assetUrl, type Wrote } from "../shared/api";
import { docked, keepDock, keepProblem } from "../shared/dock";
import { read, take, type Grabbed } from "./grab";
import { Orb, ringsOf, SIZE, toneOf, type Meal } from "./orb";
import { plainText, tokenize } from "../shared/render";
import { today, todayOf } from "../shared/today";

/** 螢幕的邊在畫布上的位置；視窗小的時候也對得上，見 .ball 的 CSS */
const edgeOf = (right: boolean) => (right ? SIZE - 16 : 16);
const picture = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => ok(i);
    i.onerror = no;
    i.src = src;
  });

/** 丟進來的當下就看得出是什麼；網頁上的圖要等存好才拿得到 */
async function look(g: Grabbed): Promise<Meal | null> {
  const file = g.files.find((f) => f.type.startsWith("image/"));
  if (file) {
    const url = URL.createObjectURL(file);
    return picture(url).then((p) => ({ kind: "image", picture: p }) as const, () => null).finally(() => setTimeout(() => URL.revokeObjectURL(url), 5000));
  }
  if (g.files.length || (g.html && /<img\b/i.test(g.html)) || !g.text.trim()) return null;
  if (g.html && g.text.trim().includes("\n")) return pageOf(g.text.split("\n"));
  return { kind: "text", words: g.text.replace(/\s+/g, "").slice(0, 14) };
}
const pageOf = (lines: string[]): Meal => ({ kind: "page", lines: lines.filter((l) => l.trim()).slice(0, 6).map((l) => Math.min(1, l.length / 60)) });

/** Daily 收起來的樣子：一顆靠在螢幕邊上的圓，是今天的年輪。東西丟進來就吞下，點一下打開 */
export function Ball() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const act = useRef<Record<"leave" | "enter" | "exit" | "open" | "drag", () => void> & { drop: (g: Grabbed, x: number, y: number) => void; reach: (x: number, y: number) => void }>(null!);

  useEffect(() => {
    const el = canvas.current!;
    let dock = docked();
    let day = "";
    el.dataset.side = dock.right ? "right" : "left";
    const orb = new Orb(el, edgeOf(dock.right), matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    /** 視窗平時只有露出來的那麼大，才不會擋到旁邊；動起來才放大 */
    let wide = false;
    let inside = false;
    let hovering = 0;
    let away = 0;
    let busy = 0;
    let dragging = false;
    const come = () => {
      clearTimeout(away);
      if (!wide) void api.ballSize((wide = true), dock.right);
      orb.place(true);
    };
    const go = (after = 420) => {
      clearTimeout(away);
      away = window.setTimeout(() => {
        if (inside || busy || dragging) return;
        orb.place(false);
      }, after);
    };
    orb.rest = () => {
      if (!orb.out && wide && !inside) void api.ballSize((wide = false), dock.right);
    };

    const url = (path: string) => assetUrl(`~daily/${path.replace(/^\.\//, "")}`, () => 0);
    const known = new Set<string>();
    const paint = (path: string) => {
      const src = url(path);
      if (!src || known.has(src)) return;
      known.add(src);
      picture(src).then((p) => {
        const c = document.createElement("canvas");
        c.width = c.height = 24;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        g.drawImage(p, 0, 0, 24, 24);
        orb.tint(path, toneOf(g.getImageData(0, 0, 24, 24).data));
      }, () => {});
    };
    const show = (text: string, grow: boolean) => {
      const rings = ringsOf(`# 今天\n\n${todayOf(text, day)}`);
      for (const r of rings.slice(-40)) if (r.image) paint(r.image);
      orb.show(rings, grow);
    };
    const load = () => {
      const now = today();
      if (now === day) return;
      day = now;
      void api.daily().then((d) => day === now && show(d.text, true), () => {});
    };
    load();
    // 別的視窗寫了，也多一圈
    const off = listen<Wrote>("daily", ({ payload: d }) => d.from !== "ball" && show(d.text, true));
    const midnight = setInterval(load, 30_000);
    // 先整顆出現，讓人看見它去了哪裡
    come();
    go(1600);

    let queue: Promise<unknown> = Promise.resolve();
    const drop = (g: Grabbed, x: number, y: number) => {
      clearTimeout(hovering);
      come();
      busy++;
      const bite = orb.eat(x, y);
      const seen = look(g).then((m) => m && bite.shape(m));
      queue = queue
        .then(async () => {
          load();
          const got = await take(g);
          await seen;
          if (got.problems.length) keepProblem(got.problems.join("　"));
          if (!got.text) return void (await bite.end(false));
          const first = /!\[[^\]]*\]\(([^)\s]+)\)/.exec(got.text)?.[1];
          const src = first && url(first);
          if (src) await picture(src).then((p) => bite.shape({ kind: "image", picture: p }), () => {});
          bite.shape(pageOf(tokenize(got.text).map((t) => plainText(t.raw))));
          const done = await api.dailyAdd(day, got.text);
          await bite.end(true);
          show(done.text, true);
        })
        .catch((e) => (keepProblem(String(e)), bite.end(false)))
        .finally(() => (busy--, go(900)));
    };
    act.current = {
      enter: () => ((inside = true), come(), orb.size(27)),
      exit: () => ((inside = false), !dragging && orb.size(24), go()),
      reach: (x, y) => {
        come();
        orb.reach({ x, y });
        // 有些程式拖走時不會通知
        clearTimeout(hovering);
        hovering = window.setTimeout(act.current.leave, 700);
      },
      leave: () => (clearTimeout(hovering), orb.reach(null), go(300)),
      drop,
      open: () => void queue.then(() => api.ball(false, dock)),
      drag: () => {
        dragging = true;
        void api.ballDrag().then((d) => {
          dragging = false;
          if (d) {
            keepDock((dock = d));
            el.dataset.side = d.right ? "right" : "left";
            orb.place(true, edgeOf(d.right));
          }
          inside = false;
          orb.size(24);
          go(500);
        });
      },
    };
    return () => (void off.then((f) => f()), clearInterval(midnight), clearTimeout(away), clearTimeout(hovering), orb.stop());
  }, []);

  const from = useRef<{ x: number; y: number } | null>(null);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  return (
    <div
      className="ball"
      role="button"
      tabIndex={0}
      aria-label="Daily"
      onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "copy"), act.current.reach(...at(e)))}
      onDragLeave={(e) => !e.relatedTarget && act.current.leave()}
      onDrop={(e) => (e.preventDefault(), act.current.drop(read(e.dataTransfer, true), ...at(e)))}
      onPointerEnter={() => act.current.enter()}
      onPointerLeave={() => act.current.exit()}
      onPointerDown={(e) => (from.current = e.button === 0 ? { x: e.screenX, y: e.screenY } : null)}
      onPointerMove={(e) => {
        const p = from.current;
        if (!p || Math.hypot(e.screenX - p.x, e.screenY - p.y) < 5) return;
        from.current = null;
        act.current.drag();
      }}
      onPointerUp={() => {
        if (from.current) act.current.open();
        from.current = null;
      }}
      onContextMenu={(e) => (e.preventDefault(), void api.ballMenu())}
      onKeyDown={(e) => e.key === "Enter" && act.current.open()}
    >
      <canvas ref={canvas} />
    </div>
  );
}
