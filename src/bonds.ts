import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Editor, Placed } from "./editor";

type Options = {
  editor: Editor;
  /** 右邊會捲動的那一欄 */
  pane: RefObject<HTMLElement | null>;
  /** 正文的某一段連到右邊哪些元素 */
  targets: (p: Placed) => Iterable<Element | null>;
  hot: number | null;
  /** 右邊內容有變時重畫 */
  deps: unknown[];
  /** 每次重畫時順便擺放的東西 */
  place?: (boxes: ReturnType<Editor["boxes"]>, area: DOMRect) => void;
};

/**
 * 把正文與右邊對應的部分連成一塊。
 * 位置取自編輯器裡隨文字移動的標記，所以打字、捲動時都即時跟著變形，不必等重新比對。
 */
export function useBonds({ editor, pane, targets, hot, deps, place }: Options) {
  const svg = useRef<SVGSVGElement>(null);
  const latest = useRef({ targets, hot, place });
  latest.current = { targets, hot, place };
  const redraw = useRef(() => {});
  useLayoutEffect(() => {
    const p = pane.current!;
    let frame = 0;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!editor.scroller.isConnected) return;
      const { targets, hot, place } = latest.current;
      const [a, b] = [editor.scroller.getBoundingClientRect(), p.getBoundingClientRect()];
      const clamp = (y: number, area: DOMRect) => Math.min(Math.max(y, area.top), area.bottom);
      const boxes = editor.boxes();
      // 兩邊都看得到才連。同一頁來自好幾處時，各佔它的一截，不疊在一起
      const seen = new Map<Element, { box: (typeof boxes)[number]; top: number; height: number }[]>();
      for (const box of boxes) {
        if (box.same && box.id !== hot) continue;
        const top = clamp(box.top, a);
        const height = clamp(box.bottom, a) - top;
        if (height < 1) continue;
        for (const e of targets(box)) if (e) seen.set(e, [...(seen.get(e) ?? []), { box, top, height }]);
      }
      let out = "";
      for (const [e, from] of seen) {
        const q = e.getBoundingClientRect();
        const [top, bottom] = [clamp(q.top, b), clamp(q.bottom, b)];
        if (bottom - top < 1) continue;
        const total = from.reduce((n, f) => n + f.height, 0);
        let t2 = top;
        for (const { box, top: t1, height } of from) {
          const b1 = t1 + height;
          const b2 = t2 + ((bottom - top) * height) / total;
          const [x1, x2] = [box.right + 14, q.left];
          // 斜得厲害時，上緣與下緣錯開轉彎，中間才不會變細
          const slant = (t2 + b2 - t1 - b1) / 2;
          const turn = Math.max(-1, Math.min(1, slant / 160)) * (x2 - x1) * 0.2;
          const [m, n] = [(x1 + x2) / 2 + turn, (x1 + x2) / 2 - turn];
          // 蓋住右邊那塊的左上、左下圓角；沒有連接時它就是完整的圓角
          const into = Math.min(9, (b2 - t2) / 2);
          // 快離開畫面時淡掉，不擠成一個尖
          const fade = Math.min(1, height / 26, (bottom - top) / 40);
          out += `<path d="M${x1},${t1}C${m},${t1} ${m},${t2} ${x2},${t2}h${into}V${b2}h${-into}C${n},${b2} ${n},${b1} ${x1},${b1}Z"${fade < 1 ? ` opacity="${fade.toFixed(2)}"` : ""}${box.id === hot ? ' class="hot"' : ""}/>`;
          t2 = b2;
        }
      }
      svg.current!.innerHTML = out;
      place?.(boxes, a);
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
