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
      let out = "";
      for (const box of boxes) {
        if (box.same && box.id !== hot) continue;
        const [t1, b1] = [clamp(box.top, a), clamp(box.bottom, a)];
        for (const e of targets(box)) {
          if (!e) continue;
          const q = e.getBoundingClientRect();
          const [t2, b2] = [clamp(q.top, b), clamp(q.bottom, b)];
          // 有一邊在畫面外就不連，免得擠成一束；正在看的那段例外，收成一個尖指出方向
          if (box.id === hot ? b1 - t1 < 1 && b2 - t2 < 1 : b1 - t1 < 1 || b2 - t2 < 1) continue;
          const [x1, x2] = [box.right + 14, q.left];
          const m = (x1 + x2) / 2;
          out += `<path d="M${x1},${t1}C${m},${t1} ${m},${t2} ${x2},${t2}V${b2}C${m},${b2} ${m},${b1} ${x1},${b1}Z"${box.id === hot ? ' class="hot"' : ""}/>`;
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
