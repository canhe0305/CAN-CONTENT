import { useEffect, useRef } from "react";

/** 放在哪裡：第幾頁、同一頁的第幾塊前面、投影片以外，或沒有意義的地方 */
export type Spot = number | `before ${number}` | "out" | null;

type Options<T> = {
  /** 會隨拖動捲動的那一欄 */
  pane: () => HTMLElement;
  spot: (e: Element | null, x: number, y: number, what: T) => Spot;
  /** 拖動途中目標改變；what 為 null 代表結束 */
  over: (what: T | null, at: Spot) => void;
  drop: (what: T, at: Spot) => void;
};

/**
 * 以指標事件實作的拖放。瀏覽器原生的拖放在 WKWebView 裡是否啟動取決於系統的拖曳工作階段，
 * 樣子與取消的時機也無法控制，所以不用它。
 */
export function useDrag<T>(options: Options<T>) {
  const latest = useRef(options);
  latest.current = options;
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);

  return (e: React.PointerEvent, what: T, label: string) => {
    if (e.button !== 0) return;
    stop.current();
    const [x0, y0] = [e.clientX, e.clientY];
    let ghost: HTMLElement | null = null;
    let at: Spot = null;
    let [x, y, frame] = [x0, y0, 0];

    const look = () => {
      const next = latest.current.spot(document.elementFromPoint(x, y), x, y, what);
      if (next !== at) latest.current.over(what, (at = next));
      ghost!.classList.toggle("out", at === "out");
      ghost!.style.transform = `translate(${x + 12}px, ${y + 10}px)`;
    };
    // 靠近上下緣時自動捲動
    const roll = () => {
      const pane = latest.current.pane();
      const box = pane.getBoundingClientRect();
      const by = x < box.left || x > box.right ? 0 : y < box.top + 50 ? -9 : y > box.bottom - 50 ? 9 : 0;
      if (by) (pane.scrollTop += by), look();
      frame = requestAnimationFrame(roll);
    };
    const move = (m: PointerEvent) => {
      [x, y] = [m.clientX, m.clientY];
      if (!ghost) {
        if (Math.hypot(x - x0, y - y0) < 5) return;
        ghost = document.body.appendChild(document.createElement("div"));
        ghost.className = "ghost";
        ghost.textContent = label.replace(/\s+/g, " ").slice(0, 28) || "　";
        document.documentElement.classList.add("dragging");
        frame = requestAnimationFrame(roll);
      }
      look();
    };
    const end = (held = false) => {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", lost);
      removeEventListener("keydown", key, true);
      removeEventListener("selectstart", still);
      document.documentElement.classList.remove("dragging");
      stop.current = () => {};
      if (!ghost) return;
      ghost.remove();
      latest.current.over(null, null);
      // 放開時的那一下不算點擊
      const mute = (c: Event) => (c.stopPropagation(), c.preventDefault());
      addEventListener("click", mute, { capture: true, once: true });
      // 按 Esc 取消時手還沒放開，等放開的那一下過了才算數
      const free = () => setTimeout(() => removeEventListener("click", mute, true));
      if (held === true) addEventListener("pointerup", free, { capture: true, once: true });
      else free();
    };
    const lost = () => end();
    const up = () => {
      const moved = !!ghost;
      const spot = at;
      end();
      if (moved) latest.current.drop(what, spot);
    };
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !ghost) return;
      k.preventDefault();
      k.stopPropagation();
      end(true);
    };
    // 拖過文字時不要反白
    const still = (s: Event) => s.preventDefault();
    addEventListener("selectstart", still);
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", lost);
    addEventListener("keydown", key, true);
    stop.current = lost;
  };
}
