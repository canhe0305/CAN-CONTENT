import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Editor, Placed } from "./editor";
import { cap, necks, ribbon } from "./ribbon";

/** 離開畫面多遠之內還連著 */
const FAR = 60;
/** 上下差這麼多就太陡，會被拉成細絲，不如好好收住。連上後放寬一些，才不會在邊界反覆 */
const STEEP = 150;
const SLACK = 24;
/** 連上與收回各花多久（毫秒）；靜止時一定是完整的，不停在半透明 */
const FADE = 160;

type Options = {
  editor: Editor;
  /** 右邊會捲動的那一欄 */
  pane: RefObject<HTMLElement | null>;
  /** 正文的某一段連到右邊哪些元素 */
  targets: (p: Placed) => Iterable<Element | null>;
  hot: number | null;
  /** 右邊內容有變時重畫 */
  deps: unknown[];
  /** 兩邊有頁碼可以認，太陡的就不必硬連 */
  numbered?: boolean;
  /** 每次重畫時順便擺放的東西 */
  place?: (boxes: ReturnType<Editor["boxes"]>, area: DOMRect) => void;
};

/**
 * 把正文與右邊對應的部分連成一塊。
 * 位置取自編輯器裡隨文字移動的標記，所以打字、捲動時都即時跟著變形，不必等重新比對。
 */
export function useBonds({ editor, pane, targets, hot, deps, numbered, place }: Options) {
  const svg = useRef<SVGSVGElement>(null);
  const latest = useRef({ targets, hot, place });
  latest.current = { targets, hot, place };
  const redraw = useRef(() => {});
  useLayoutEffect(() => {
    const p = pane.current!;
    let frame = 0;
    let last = 0;
    /** 每條連接目前露出多少 */
    const held = new WeakMap<Element, Map<number, number>>();
    const still = matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!editor.scroller.isConnected) return;
      const { targets, hot, place } = latest.current;
      const [a, b] = [editor.scroller.getBoundingClientRect(), p.getBoundingClientRect()];
      const boxes = editor.boxes();
      const away = (q: { top: number; bottom: number }, area: DOMRect) => Math.max(0, area.top - q.bottom, q.top - area.bottom);
      const seen = new Map<Element, typeof boxes>();
      const caps = new Map<(typeof boxes)[number], string>();
      for (const box of boxes) {
        if (box.same && box.id !== hot) continue;
        if (away(box, a) > FAR * 2) continue;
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
      for (const [e, from] of seen) {
        const q = e.getBoundingClientRect();
        if (q.height < 1 || away(q, b) > FAR * 2) continue;
        edge = Math.min(edge, q.left);
        const radius = parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0;
        const all = [...from].sort((x, y) => x.top - y.top);
        necks(all, q).forEach((neck, i) => {
          const box = all[i];
          // 有一邊離開畫面時慢慢淡掉，留下收好的一端
          const drop = Math.abs(neck.top + neck.bottom - box.top - box.bottom) / 2;
          const levels = held.get(e) ?? new Map<number, number>();
          held.set(e, levels);
          const key = box.key ?? box.id;
          const was = levels.get(key);
          const slack = was ? SLACK : 0;
          const on = away(q, b) < FAR + slack && away(box, a) < FAR + slack && (!numbered || box.id === hot || drop < STEEP + slack);
          // 第一次看到的直接就位，之後才有過程
          const shown = was === undefined || still ? +on : Math.max(0, Math.min(1, was + (on ? passed : -passed)));
          levels.set(key, shown);
          if (shown !== +on) moving = true;
          if (shown <= 0) return;
          // 完整連上了，就不需要收住的那一端
          if (shown === 1) caps.delete(box);
          out += `<path d="${ribbon(box.right + 14, box, q.left, neck, radius)}"${shown < 1 ? ` opacity="${shown.toFixed(2)}"` : ""}${box.id === hot ? ' class="hot"' : ""}/>`;
        });
      }
      out = [...caps.values()].join("") + out;
      // 捲出去的部分順著流到畫面外，不擠在邊緣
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
