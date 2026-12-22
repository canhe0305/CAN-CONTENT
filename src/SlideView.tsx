import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { Slide } from "./deck";
import type { Asset } from "./render";
import { fitDensity, slideClass, slideHtml } from "./slide";

type Props = {
  slide: Slide;
  width: number;
  asset: Asset;
  onOverflow?: (overflow: boolean) => void;
  follow?: (href: string) => void;
};

export function SlideView({ slide, width, asset, onOverflow, follow }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const html = useMemo(() => ({ __html: slideHtml(slide, asset) }), [slide, asset]);
  const measure = useCallback(() => {
    if (!el.current) return;
    const { overflow } = fitDensity(el.current, slide.density);
    el.current.parentElement!.classList.toggle("overflowing", overflow);
    onOverflow?.(overflow);
  }, [slide.density, onOverflow]);

  useLayoutEffect(() => {
    measure();
    void document.fonts.ready.then(measure);
  }, [measure, html, slide.layout]);

  return (
    <div className="stage" style={{ width, height: (width * 9) / 16 }}>
      <div
        ref={el}
        className={slideClass(slide)}
        style={{ transform: `scale(${width / 1280})`, transformOrigin: "0 0" }}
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
