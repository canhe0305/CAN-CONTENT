import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Editor, Placed } from "./editor";
import { apart, cap, necks, ribbon, type Neck } from "./ribbon";

/** 離得比這近就連著；連著的要再遠一點才放開，不會在邊界反覆 */
const NEAR = 64;
const LET_GO = 100;
/** 連上或放開花多久（毫秒）。平常只有連著和分開，而且從頭到尾都是實色 */
const FADE = 150;

type Options = {
  editor: Editor;
  /** 右邊會捲動的那一欄 */
  pane: RefObject<HTMLElement | null>;
  /** 正文的某一段連到右邊哪些元素 */
  targets: (p: Placed) => Iterable<Element | null>;
  hot: number | null;
  /** 同一張卡片的連接是一個整體：卡片看得到，或正在寫的就是它，離多遠都全部連著 */
  whole?: boolean;
  /** 右邊內容有變時重畫 */
  deps: unknown[];
  /** 每次重畫時順便擺放的東西 */
  place?: (boxes: ReturnType<Editor["boxes"]>, area: DOMRect) => void;
};

/**
 * 把正文與右邊對應的部分連成一塊。
 * 位置取自編輯器裡隨文字移動的標記，所以打字、捲動時都即時跟著變形，不必等重新比對。
 */
export function useBonds({ editor, pane, targets, hot, whole: always, deps, place }: Options) {
  const svg = useRef<SVGSVGElement>(null);
  const latest = useRef({ targets, hot, place });
  latest.current = { targets, hot, place };
  const redraw = useRef(() => {});
  useLayoutEffect(() => {
    const p = pane.current!;
    let frame = 0;
    let last = 0;
    /** 每一條目前連著多少 */
    const held = new WeakMap<Element, Map<number, { on: boolean; shown: number; turn: number }>>();
    let turn = 0;
    const still = matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!editor.scroller.isConnected) return;
      const { targets, hot, place } = latest.current;
      const [a, b] = [editor.scroller.getBoundingClientRect(), p.getBoundingClientRect()];
      turn++;
      // 離畫面太遠的不可能連著
      const boxes = editor.boxes(always ? Infinity : LET_GO * 2);
      const seen = new Map<Element, typeof boxes>();
      const caps = new Map<(typeof boxes)[number], string>();
      for (const box of boxes) {
        // 名字在頂欄，開頭的大標題沒有高度
        if ((box.same && box.id !== hot) || box.bottom - box.top < 1) continue;
        const mark = box.id === hot ? ' class="hot"' : "";
        caps.set(box, `<path d="${cap(box.right + 14, box)}"${mark}/>`);
        for (const e of targets(box)) if (e) seen.set(e, [...(seen.get(e) ?? []), box]);
      }
      const now = performance.now();
      // 停了一陣子之後的第一格只算一格的時間
      const passed = Math.min(now - last, 17) / FADE;
      last = now;
      let moving = false;
      let out = "";
      let edge = b.left;
      const drawn: { x1: number; a: { top: number; bottom: number }; x2: number; neck: Neck; radius: number; t: number; mark: string }[] = [];
      for (const [e, from] of seen) {
        const whole = e.getBoundingClientRect();
        if (whole.height < 1) continue;
        // 只連到看得見的部分；快捲完時就放開，不會拉到欄外被切掉
        const q = { left: whole.left, top: Math.max(whole.top, b.top), bottom: Math.min(whole.bottom, b.bottom) };
        const there = q.bottom - q.top >= Math.min(28, whole.height * 0.9);
        const off = Math.max(b.top - whole.bottom, whole.top - b.bottom);
        const all = [...from].sort((x, y) => x.top - y.top);
        const levels = held.get(e) ?? new Map<number, { on: boolean; shown: number; turn: number }>();
        held.set(e, levels);
        const loose = all.map((box) => {
          const key = box.key ?? box.id;
          const old = levels.get(key);
          const was = old && old.turn >= turn - 1 ? old : undefined;
          const on = always ? all.some((o) => o.id === hot) || off < (was?.on ? LET_GO : 0) : there && apart(box, q) < (was?.on ? LET_GO : NEAR);
          // 第一次看到的直接就位，之後才有過程
          const shown = !was || still ? +on : Math.max(0, Math.min(1, was.shown + (on ? passed : -passed)));
          levels.set(key, { on, shown, turn });
          if (shown !== +on) moving = true;
          return 1 - shown;
        });
        if (loose.every((t) => t >= 1)) continue;
        edge = Math.min(edge, q.left);
        const radius = parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0;
        const card = { top: whole.top, bottom: whole.bottom };
        // 鬆開的那些把位置讓出來
        const seats = necks(all.map((box, i) => ({ top: box.top, bottom: box.bottom - (box.bottom - box.top) * loose[i] })), card);
        all.forEach((box, i) => {
          const t = loose[i];
          if (t >= 1) return;
          // 連著時不需要收住的那一端；放開的途中它就在底下
          if (!t) caps.delete(box);
          // 整條都在畫面外的不用畫
          if (Math.max(box.bottom, card.bottom) < b.top || Math.min(box.top, card.top) > b.bottom) return;
          drawn.push({ x1: box.right + 14, a: box, x2: q.left, neck: seats[i], radius, t, mark: box.id === hot ? ' class="hot"' : "" });
        });
      }
      // 正在看的那一頁畫在最上面，不會被別頁的連接切斷
      drawn.sort((x, y) => +!!x.mark - +!!y.mark || x.a.top + x.a.bottom - y.a.top - y.a.bottom || x.neck.top - y.neck.top);
      drawn.forEach(({ x1, a, x2, neck, radius, t, mark }, i) => {
        const d = ribbon(x1, a, x2, neck, radius);
        // 途中是實色的一段，從正文這邊伸出去或收回來
        const to = x1 + 9 + (x2 + radius - x1 - 9) * (1 - t) ** 2;
        const cut = t > 0 ? ` clip-path="url(#reach-${i})"` : "";
        if (cut) out += `<clipPath id="reach-${i}"><rect x="0" y="-9999" width="${to.toFixed(1)}" height="29999"/></clipPath>`;
        out += `<path d="${d}"${mark}${cut}/>`;
      });
      out = [...caps.values()].join("") + out;
      // 兩邊各自的上緣
      const px = (...v: number[]) => v.map((n) => `${n}px`).join(" ");
      svg.current!.style.clipPath = `polygon(${[px(a.left, a.top), px(edge, a.top), px(edge, b.top), px(b.right, b.top), px(b.right, b.bottom), px(a.left, a.bottom)].join(",")})`;
      svg.current!.innerHTML = out;
      place?.(boxes, a);
      if (moving) later();
    };
    const later = () => void (frame ||= requestAnimationFrame(draw));
    redraw.current = draw;
    const off = editor.onLayout(later);
    const size = new ResizeObserver(later);
    size.observe(p);
    size.observe(editor.scroller);
    editor.scroller.addEventListener("scroll", later);
    p.addEventListener("scroll", later);
    p.addEventListener("load", later, true);
    return () => {
      cancelAnimationFrame(frame);
      off();
      size.disconnect();
      editor.scroller.removeEventListener("scroll", later);
      p.removeEventListener("scroll", later);
      p.removeEventListener("load", later, true);
    };
  }, [editor, pane]);
  useLayoutEffect(() => redraw.current(), [hot, ...deps]);
  return svg;
}
