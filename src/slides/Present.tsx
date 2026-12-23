import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import type { Slide } from "./deck";
import type { Asset } from "../shared/render";
import { SlideView } from "./SlideView";

type Props = {
  slides: Slide[];
  lang: string | undefined;
  current: string | null;
  asset: Asset;
  select: (id: string) => void;
  follow: (href: string) => void;
  close: () => void;
  /** 原文面板開著時，鍵盤交給面板 */
  paused: boolean;
};

const size = () => Math.min(innerWidth, (innerHeight * 16) / 9);

export function Present({ slides, lang, current, asset, select, follow, close, paused }: Props) {
  const index = Math.max(0, slides.findIndex((s) => s.id === current));
  const [width, setWidth] = useState(size);

  useEffect(() => {
    const resize = () => setWidth(size());
    addEventListener("resize", resize);
    const w = getCurrentWindow();
    void w.setFullscreen(true);
    return () => {
      removeEventListener("resize", resize);
      void w.setFullscreen(false);
    };
  }, []);

  // 放映時的每一個鍵都是翻頁，不會打進正文；結束後回到原本在寫的地方
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paused) return;
    const was = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => {
      const page = document.querySelector<HTMLElement>('.thumb[aria-current="true"]');
      (was?.isConnected && !was.matches(".thumb") ? was : (page ?? was))?.focus?.({ preventScroll: true });
    };
  }, [paused]);
  // 不動的滑鼠不擋畫面
  const [idle, setIdle] = useState(true);
  const resting = useRef(0);
  useEffect(() => () => clearTimeout(resting.current), []);
  const wake = () => {
    setIdle(false);
    clearTimeout(resting.current);
    resting.current = window.setTimeout(() => setIdle(true), 1500);
  };

  const at = (n: number) => slides[n] && select(slides[n].id);
  const go = (by: number) => at(index + by);
  useEffect(() => {
    if (paused) return;
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey) return;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) go(1);
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) go(-1);
      else if (e.key === "Home") at(0);
      else if (e.key === "End") at(slides.length - 1);
      else if (e.key === "Escape") close();
      e.preventDefault();
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  });

  if (!slides[index]) return null;
  return (
    <div className="present" ref={root} tabIndex={-1} data-idle={idle || undefined} onMouseMove={wake} lang={lang} onClick={() => go(1)}>
      <SlideView key={slides[index].id} slide={slides[index]} width={width} asset={asset} follow={follow} />
    </div>
  );
}
