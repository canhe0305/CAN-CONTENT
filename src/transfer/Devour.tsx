import { useEffect, useMemo, useRef, useState } from "react";
import type { Noise } from "../shared/api";
import { langOf } from "../shared/render";
import { say } from "../shared/language";

const HOLD = 450;
const EAT = 2100;
const REST = 1700;
const FADE = 320;

export const bytes = (n: number) => (n < 1e6 ? `${Math.max(n > 0 ? 1 : 0, Math.round(n / 1e3)).toLocaleString()} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** 幾份檔案一起匯入時合成一份來看 */
export function together(all: Noise[]): Noise | null {
  const list = all.filter((n) => n?.sample.some(([, keep]) => keep) && n.total > n.kept);
  if (!list.length) return null;
  const sum = (k: "total" | "kept" | "images" | "styles") => list.reduce((s, n) => s + n[k], 0);
  return {
    total: sum("total"),
    kept: sum("kept"),
    images: sum("images"),
    styles: sum("styles"),
    sizes: Math.max(...list.map((n) => n.sizes)),
    fonts: [...new Set(list.flatMap((n) => n.fonts))],
    colors: [...new Set(list.flatMap((n) => n.colors))],
    sample: list.flatMap((n) => n.sample.slice(0, Math.ceil(400 / list.length))),
  };
}

const COLOR = /(?:color w:val|srgbClr val)="([\da-f]{6})"/i;
/** 太接近紙或墨的顏色看不出來，照一般格式碼的灰 */
function tint(code: string) {
  const hex = COLOR.exec(code)?.[1];
  if (!hex) return;
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(...c) - Math.min(...c) > 40 ? `#${hex}` : undefined;
}

/** 檔案原本的樣子：字埋在格式碼裡。格式碼被吃掉，字合攏成正文。按一下或按任意鍵略過。 */
export function Devour({ noise, done }: { noise: Noise; done: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  const [part, setPart] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const finish = useRef(done);
  finish.current = done;
  const colors = useMemo(() => noise.sample.map(([t, keep]) => (keep ? undefined : tint(t))), [noise]);

  useEffect(() => {
    const code = [...sheet.current!.querySelectorAll<HTMLElement>("i")].map((el) => ({ el, text: el.textContent!, left: -1 }));
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now() - (still ? HOLD + EAT : 0);
    let [frame, timer] = [0, 0];
    const leave = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      setLeaving(true);
      timer = window.setTimeout(() => finish.current(), still ? 0 : FADE);
    };
    const step = () => {
      const t = Math.min(1, Math.max(0, (performance.now() - start - HOLD) / EAT));
      const p = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      code.forEach((c, i) => {
        // 由上往下，一段接一段
        const eaten = Math.min(1, Math.max(0, (p - (i / code.length) * 0.8) / 0.2));
        const left = Math.round(c.text.length * (1 - eaten));
        if (left !== c.left) c.el.textContent = c.text.slice(c.text.length - (c.left = left));
      });
      setPart(p);
      if (t < 1) frame = requestAnimationFrame(step);
      else timer = window.setTimeout(leave, REST);
    };
    frame = requestAnimationFrame(step);
    const skip = (e: Event) => (e.preventDefault(), e.stopPropagation(), leave());
    addEventListener("keydown", skip, true);
    addEventListener("pointerdown", skip, true);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      removeEventListener("keydown", skip, true);
      removeEventListener("pointerdown", skip, true);
    };
  }, [noise]);

  const gone = noise.total - noise.kept;
  const counts = ([[say.fontsN, noise.fonts.length], [say.sizesN, noise.sizes], [say.colorsN, noise.colors.length], [say.stylesN, noise.styles]] as const).filter(([, n]) => n);
  return (
    <div className="devour" data-leaving={leaving || undefined} role="status" aria-label={say.ate(bytes(gone)) + say.comma + say.kept(bytes(noise.kept))}>
      <div aria-hidden="true">
        <div className="sheet" ref={sheet} lang={langOf(noise.sample.map(([t, keep]) => (keep ? t : "")).join(""))}>
          {noise.sample.map(([t, keep], i) => (keep ? <span key={i}>{t}</span> : <i key={i} style={{ color: colors[i] }}>{t}</i>))}
        </div>
        <div className="weight">
          <b style={{ flexGrow: noise.kept }} />
          <span style={{ flexGrow: gone * (1 - part) }} />
          <u style={{ flexGrow: gone * part }} />
        </div>
        <p>
          <span>{say.ate(bytes(gone * part))}</span>
          <span>{say.kept(bytes(noise.kept))}{noise.images > 0 && `　${say.imagesN(noise.images)}`}</span>
        </p>
        <small>{counts.map(([said, n]) => said(Math.round(n * part))).join("　")}</small>
      </div>
    </div>
  );
}
