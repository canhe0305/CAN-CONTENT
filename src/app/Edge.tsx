import { useEffect, useRef, type RefObject } from "react";
import type { Editor } from "../editor/editor";
import { say } from "../shared/language";
import { applyWidth, LEAST, onWidth, setWidth, USUAL, type Which } from "../shared/width";

/** 寬度一變文字就重新換行，正在看的那一行留在原來的高度 */
export function useWidths(editor: RefObject<Editor | null>) {
  useEffect(() => onWidth(() => editor.current?.hold()), []);
}

/** 可以拖的邊：平時看不見，靠近才浮出把手；點兩下回到原來的寬度。正文左右兩邊一起動 */
export function Edge({ which, side }: { which: Which; side: "left" | "right" }) {
  const own = useRef<HTMLDivElement>(null);
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = own.current!;
    const home = el.parentElement!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    // 抓在哪裡就跟著哪裡，不會一按就跳
    const slip = e.clientX - (box.left + box.width / 2);
    const from = e.clientX;
    // 左欄是前面那一格，插件的那一欄是後面那一格：從現在的寬度加減
    const beside = which === "page" ? null : (which === "tree" ? el.previousElementSibling : el.nextElementSibling)!.getBoundingClientRect().width;
    let to: number | null = null;
    let frame = 0;
    el.dataset.held = "";
    document.documentElement.dataset.sizing = "";
    const move = (e: PointerEvent) => {
      if (to === null && Math.abs(e.clientX - from) < 3) return;
      const x = e.clientX - slip;
      if (beside !== null) to = Math.max(LEAST[which], Math.min(beside + (e.clientX - from) * (which === "tree" ? 1 : -1), home.width * (which === "tree" ? 0.45 : 0.65)));
      else {
        to = Math.max(LEAST.page, Math.abs(x - (home.left + home.width / 2)) * 2);
        // 拖到底就是滿版，視窗變大也跟著
        if (to > home.width - 24) to = 0;
      }
      frame ||= requestAnimationFrame(() => ((frame = 0), applyWidth(which, to!)));
    };
    const up = () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      delete el.dataset.held;
      delete document.documentElement.dataset.sizing;
      if (to !== null) setWidth(which, to);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  };
  return <div ref={own} className="edge" data-which={which} data-side={side} title={say.dragWidth} onPointerDown={down} onDoubleClick={() => setWidth(which, USUAL[which])} />;
}
