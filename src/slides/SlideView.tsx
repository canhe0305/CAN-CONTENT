import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef } from "react";
import type { Slide } from "./deck";
import type { Mark } from "../shared/ink";
import type { Asset } from "../shared/render";
import { applyLooks, fitDensity, slideClass, slideColors, slideHtml } from "./slide";

/** 正文裡上過色的字 */
export const Marks = createContext<Mark[]>([]);

type Props = {
  slide: Slide;
  width: number;
  asset: Asset;
  onOverflow?: (overflow: boolean) => void;
  follow?: (href: string) => void;
};

export function SlideView({ slide, width, asset, onOverflow, follow }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const marks = useContext(Marks);
  const html = useMemo(() => ({ __html: slideHtml(slide, asset, marks) }), [slide, asset, marks]);
  const colors = slideColors(slide);
  useLayoutEffect(() => void (el.current!.style.cssText = `transform:scale(${width / 1280});transform-origin:0 0;${colors}`), [width, colors]);
  const measure = useCallback(() => {
    if (!el.current) return;
    const { overflow } = fitDensity(el.current, slide.density);
    el.current.parentElement!.classList.toggle("overflowing", overflow);
    onOverflow?.(overflow);
  }, [slide.density, onOverflow]);

  useLayoutEffect(() => applyLooks(el.current!, slide), [html, slide]);
  useLayoutEffect(() => {
    measure();
    void document.fonts.ready.then(measure);
  }, [measure, html, slide.layout, slide.looks]);

  return (
    <div className="stage" style={{ width, height: (width * 9) / 16 }}>
      <div
        ref={el}
        className={slideClass(slide)}
        dangerouslySetInnerHTML={html}
        onLoadCapture={measure}
        onClickCapture={(e) => {
          const a = (e.target as Element).closest("a");
          if (!a) return;
          e.preventDefault();
          if (!follow) return; // 縮圖上的連結只當成選取
          e.stopPropagation(); // 點連結不能順便翻頁
          follow(a.getAttribute("href")!);
        }}
      />
    </div>
  );
}
