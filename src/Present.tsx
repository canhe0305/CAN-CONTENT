import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import type { Slide } from "./deck";
import type { Asset } from "./render";
import { SlideView } from "./SlideView";

type Props = {
  slides: Slide[];
  lang: string;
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

  const go = (by: number) => {
    const next = slides[index + by];
    if (next) select(next.id);
  };
  useEffect(() => {
    if (paused) return;
    const key = (e: KeyboardEvent) => {
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) go(1);
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) go(-1);
      else if (e.key === "Escape") close();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  if (!slides[index]) return null;
  return (
    <div className="present" lang={lang} onClick={() => go(1)}>
      <SlideView key={slides[index].id} slide={slides[index]} width={width} asset={asset} follow={follow} />
    </div>
  );
}
