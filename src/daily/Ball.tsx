import { emitTo, listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { api, assetUrl, type Shape, type Wrote } from "../shared/api";
import { docked, keepDock, keepProblem } from "../shared/dock";
import { read, take, type Grabbed } from "./grab";
import { answerSave, journal } from "./journal";
import { Orb, ringsOf, SIZE, toneOf, type Meal } from "./orb";
import { Pad, type PadHandle } from "./Pad";
import { plainText, tokenize } from "../shared/render";
import { today, todayOf } from "../shared/today";
import { say, useLanguage } from "../shared/language";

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

/** 紙縮回圓裡要多久，和 daily.css 一致 */
const FOLD = matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 200;
const PIN = "daily-pin";

/**
 * Daily 收起來的樣子：一顆靠在螢幕邊上的圓，是今天的年輪。東西丟進來就吞下。
 * 點一下，紙從它長出來，它成了紙的一角；在原地再點一下，紙縮回圓裡。圓和紙是同一個視窗，不互換。
 */
export function Ball() {
  useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const pad = useRef<PadHandle>(null);
  /** 一直置頂：做別的事時紙也不收回去 */
  const [pinned, setPinned] = useState(() => localStorage.getItem(PIN) === "1");
  const pin = useRef(pinned);
  pin.current = pinned;
  const act = useRef<Record<"leave" | "enter" | "exit" | "press" | "cancel" | "toggle" | "drag" | "whole" | "daily", () => void> & { close: (back: boolean) => void } & { drop: (g: Grabbed, x: number, y: number) => void; reach: (x: number, y: number) => void }>(null!);

  useEffect(() => {
    const el = canvas.current!;
    let dock = docked();
    let day = "";
    const side = () => void (root.current!.dataset.side = dock.right ? "right" : "left");
    side();
    const orb = new Orb(el, edgeOf(dock.right), matchMedia?.("(prefers-reduced-motion: reduce)").matches, (window as { ballThere?: boolean }).ballThere);
    /** 視窗正從圓裡流出來，流完圓就走 */
    let leaving = 0;
    /** 視窗平時只有露出來的那麼大，才不會擋到旁邊；動起來才放大 */
    let shape: Shape = "idle";
    let sized: Promise<unknown> = Promise.resolve();
    const fit = (to: Shape, focus = false) => (shape === to && !focus ? sized : ((shape = to), (sized = api.ballSize(to, dock.right, focus))));
    /** 紙往哪邊打開；下面放不下就往上 */
    const way = () => (dock.y * screen.availHeight + 340 > screen.availHeight - 16 ? "up" : "down");
    /** 按著，還不知道是要打開還是要拖 */
    let pressed = false;
    let inside = false;
    let hovering = 0;
    let away = 0;
    let busy = 0;
    let dragging = false;
    /** 紙打開著 */
    let opened = false;
    let folding = 0;
    const come = () => {
      clearTimeout(away);
      if (shape === "idle") void fit("wide");
      orb.place(true);
    };
    const go = (after = 420) => {
      clearTimeout(away);
      away = window.setTimeout(() => {
        if (inside || pressed || busy || dragging || opened || folding) return;
        orb.place(false);
      }, after);
    };
    orb.rest = () => {
      if (!orb.out && !inside && !pressed && !opened && !folding) void fit("idle");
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
      const rings = ringsOf(`# Daily\n\n${todayOf(text, day)}`);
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
    const off = listen<Wrote>("daily", ({ payload: d }) => !(d.from === "ball" && busy) && show(d.text, true));
    const midnight = setInterval(load, 30_000);
    // 先整顆出現，讓人看見它去了哪裡
    come();
    go(1600);
    // 視窗放大、畫好之後才接手
    void sized.finally(() => requestAnimationFrame(() => requestAnimationFrame(() => void api.ballHere())));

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
    const open = async () => {
      if (leaving) return;
      clearTimeout(folding);
      clearTimeout(away);
      folding = 0;
      opened = true;
      pressed = false;
      // 圓可能還在邊上：紙從它現在的位置長出來，不是從它要去的地方
      const leaf = root.current!.querySelector<HTMLElement>(".leaf")!;
      if (getComputedStyle(leaf).visibility === "hidden") {
        leaf.style.transition = "none";
        leaf.style.setProperty("--lag", `${orb.lag}px`);
        void leaf.offsetWidth;
        leaf.style.transition = "";
      }
      orb.place(true);
      orb.size(14);
      // 按下去時視窗已經備好了，放開就直接長；從快捷鍵來的才要等
      const ready = shape === way() ? sized : null;
      root.current!.toggleAttribute("data-up", way() === "up");
      const front = fit(way(), true);
      await (ready ?? front);
      if (!opened) return;
      root.current!.dataset.open = "";
      leaf.style.setProperty("--lag", "0px");
      pad.current!.end();
    };
    const close = (back: boolean) => {
      if (!opened) return;
      opened = false;
      delete root.current!.dataset.open;
      orb.size(inside ? 27 : 24);
      void journal.flush();
      if (back) void api.ballBack();
      clearTimeout(folding);
      folding = window.setTimeout(() => {
        folding = 0;
        void fit("wide");
        go(500);
      }, FOLD);
    };
    // 去做別的事就收回；釘著的不收
    const blur = () => !pin.current && close(false);
    addEventListener("blur", blur);
    const whole = async () => {
      if (!(await journal.flush())) return;
      await api.whole();
    };
    const heard = [
      answerSave(),
      listen("shut", () => close(true)),
      listen("summon", () => (opened && document.hasFocus() ? close(true) : void open())),
      // 完整的視窗打開了：存好、等它整個流出去就走，釘著的紙留下
      listen<number>("leave", async ({ payload: after }) => {
        if (opened && pin.current) return;
        const since = performance.now();
        clearTimeout(leaving);
        leaving = -1;
        if (!(await journal.flush())) return void (leaving = 0);
        const gone = async () => ((await journal.flush()) ? void (await api.ballGone()) : void (leaving = 0));
        if (!after || leaving !== -1) return after ? undefined : gone();
        close(false);
        leaving = window.setTimeout(() => {
          orb.size(0);
          leaving = window.setTimeout(gone, 170);
        }, after - (performance.now() - since));
      }),
      // 還沒走又收了起來
      listen("stay", () => {
        if (!leaving) return;
        clearTimeout(leaving);
        leaving = 0;
        orb.size(24);
        come();
        go(900);
      }),
      listen("gulp", () => orb.gulp()),
    ];
    act.current = {
      // 打開著：一按就收。收著：一按就把視窗備好、圓跟著一沉，放開才打開，因為也可能是要拖
      press: () => {
        if (opened || leaving) return;
        pressed = true;
        clearTimeout(away);
        orb.place(true);
        orb.size(21);
        root.current!.toggleAttribute("data-up", way() === "up");
        void fit(way());
      },
      cancel: () => ((pressed = false), !opened && !folding && (void fit("wide"), orb.size(inside ? 27 : 24), go())),
      toggle: () => (opened ? close(true) : void open()),
      close,
      whole: () => void whole(),
      daily: () => void journal.flush().then((ok) => (ok ? emitTo("main", "open-daily") : undefined)),
      enter: () => ((inside = true), !opened && !folding && (come(), orb.size(27))),
      exit: () => ((inside = false), !dragging && !opened && orb.size(24), go()),
      reach: (x, y) => {
        come();
        orb.reach({ x, y });
        // 有些程式拖走時不會通知
        clearTimeout(hovering);
        hovering = window.setTimeout(act.current.leave, 700);
      },
      leave: () => (clearTimeout(hovering), orb.reach(null), go(300)),
      drop,
      drag: () => {
        if (opened || folding) return;
        dragging = true;
        pressed = false;
        orb.size(27);
        void fit("wide").then(() => api.ballDrag()).then((d) => {
          dragging = false;
          if (d) {
            keepDock((dock = d));
            side();
            orb.place(true, edgeOf(d.right));
          }
          inside = false;
          orb.size(24);
          go(500);
        });
      },
    };
    return () => (removeEventListener("blur", blur), clearTimeout(folding), heard.forEach((h) => void h.then((f) => f())), void off.then((f) => f()), clearInterval(midnight), clearTimeout(away), clearTimeout(hovering), orb.stop());
  }, []);

  const from = useRef<{ x: number; y: number } | null>(null);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const label = pinned ? say.unpin : say.pin;
  return (
    <div
      className="ball"
      ref={root}
      onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "copy"), act.current.reach(...at(e)))}
      onDragLeave={(e) => !e.relatedTarget && act.current.leave()}
      onDrop={(e) => (e.preventDefault(), act.current.drop(read(e.dataTransfer, true), ...at(e)))}
    >
      <div className="leaf">
        <section className="mini" aria-label="Daily">
          <header>
            <button className="state" title={say.openDailyHere} onClick={() => act.current.daily()}>Daily</button>
            <span />
            <button
              className="pin"
              aria-label={label}
              title={label}
              aria-pressed={pinned}
              onClick={() => (localStorage.setItem(PIN, pinned ? "0" : "1"), setPinned(!pinned), pad.current?.focus())}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 1.8h5.6M6.2 1.8v4.4L4 9h8L9.8 6.2V1.8M8 9v5.2" /></svg>
            </button>
            <button aria-label={say.openApp} title={say.openApp} onClick={() => act.current.whole()}>⤢</button>
          </header>
          <Pad ref={pad} escape={() => act.current.close(true)} />
        </section>
      </div>
      <canvas ref={canvas} />
      <div
        className="knob"
        role="button"
        tabIndex={0}
        aria-label="Daily"
        onPointerEnter={() => act.current.enter()}
        onPointerLeave={() => act.current.exit()}
        onContextMenu={(e) => (e.preventDefault(), void api.ballMenu())}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          from.current = null;
          if (e.button !== 0) return;
          if (root.current!.dataset.open !== undefined) return act.current.close(true);
          from.current = { x: e.screenX, y: e.screenY };
          e.currentTarget.setPointerCapture(e.pointerId);
          act.current.press();
        }}
        onPointerCancel={() => from.current && ((from.current = null), act.current.cancel())}
        onPointerMove={(e) => {
          const p = from.current;
          if (!p || Math.hypot(e.screenX - p.x, e.screenY - p.y) < 5) return;
          from.current = null;
          act.current.drag();
        }}
        onPointerUp={() => {
          if (from.current) act.current.toggle();
          from.current = null;
        }}
        onKeyDown={(e) => e.key === "Enter" && act.current.toggle()}
      />
    </div>
  );
}
