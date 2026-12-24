import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Look } from "./ink";
import { say } from "./language";

export const SWATCHES = [
  ["red", "#b23a2a"], ["orange", "#bd6a1c"], ["yellow", "#96771a"], ["green", "#43784d"],
  ["teal", "#2c7a80"], ["blue", "#3a63a0"], ["purple", "#7a5396"], ["gray", "#7c7d73"],
] as const;

export type Point = { x: number; y: number };

/** 選單裡用方向鍵走。處理了就回傳 true */
export function walk(root: HTMLElement | null, key: string) {
  if (!root || document.activeElement?.matches("input, textarea")) return false;
  const all = [...root.querySelectorAll<HTMLElement>("button:not(:disabled)")];
  const at = all.indexOf(document.activeElement as HTMLElement);
  const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at < 0 ? all.length - 1 : at - 1, ArrowLeft: at < 0 ? all.length - 1 : at - 1, Home: 0, End: all.length - 1 }[key];
  if (to === undefined || !all.length) return false;
  all[(to + all.length) % all.length].focus();
  return true;
}

/** 浮在某一點旁邊的選單：不超出視窗，點別處或按 Esc 就收起 */
export function Popup({ at, label, close, narrow, kind, children }: { at: Point; label: string; close: () => void; narrow?: boolean; kind?: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);
  useLayoutEffect(() => {
    const { width, height } = root.current!.getBoundingClientRect();
    setPlace({ x: Math.max(8, Math.min(at.x, innerWidth - width - 8)), y: Math.max(8, Math.min(at.y, innerHeight - height - 8)) });
  }, [at.x, at.y]);
  // 開著時鍵盤歸選單，收起後還回去
  useLayoutEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    root.current!.focus({ preventScroll: true });
    const own = root.current!;
    return () => {
      if (own.contains(document.activeElement) || document.activeElement === document.body) was?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const away = (e: Event) => {
      if (!(e instanceof KeyboardEvent)) return void (root.current?.contains(e.target as Node) || close());
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    addEventListener("pointerdown", away, true);
    addEventListener("keydown", away, true);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("keydown", away, true);
    };
  }, [close]);
  return (
    <div ref={root} tabIndex={-1} onClick={() => root.current?.contains(document.activeElement) || root.current?.focus({ preventScroll: true })} onKeyDown={(e) => (e.stopPropagation(), (walk(root.current, e.key) || (e.key === "Backspace" && !(e.target as Element).matches("input"))) && e.preventDefault())} className="text-menu" data-narrow={narrow || undefined} data-kind={kind} role={kind ? "dialog" : "menu"} aria-label={label} style={{ left: place.x, top: place.y }} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>
  );
}

type PaintProps = {
  look: Look;
  min?: number;
  /** 用過的其他顏色 */
  extra?: string[];
  /** again：拖動取色器時的後續調整，只算一步撤銷 */
  set: (patch: Look, again?: boolean) => void;
};

/** 字號與顏色 */
export function Paint({ look, min = 6, extra = [], set }: PaintProps) {
  const picking = useRef(false);
  const size = (to: number) => {
    const next = Math.min(96, Math.max(min, Math.round(to)));
    if (Number.isFinite(next) && next !== look.size) set({ size: next });
  };
  const others = extra.filter((c) => !SWATCHES.some(([, x]) => x === c)).slice(-4);
  const known = [...SWATCHES.map(([, c]) => c as string), ...others].includes(look.color ?? "");
  return (
    <>
      {look.size !== undefined && (
        <div className="sizes" role="group" aria-label={say.size}>
          <button aria-label={say.smaller} onClick={() => size(Math.ceil(look.size! - 1))}>A</button>
          <input
            key={look.size}
            aria-label={say.size}
            inputMode="decimal"
            defaultValue={look.size}
            onBlur={(e) => Number(e.target.value) !== look.size && size(Number(e.target.value) || look.size!)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <button aria-label={say.larger} onClick={() => size(Math.floor(look.size! + 1))}>A</button>
        </div>
      )}
      <div className="swatches" role="radiogroup" aria-label={say.color}>
        <button role="radio" aria-checked={!look.color} aria-label={say.originalColor} title={say.originalColor} className="none" onClick={() => set({ color: undefined })} />
        {[...SWATCHES.map(([name, c]) => [say[name], c] as const), ...others.map((c) => [c, c] as const)].map(([name, c]) => (
          <button key={c} role="radio" aria-checked={look.color === c} aria-label={name} title={name} style={{ background: c }} onClick={() => set({ color: c })} />
        ))}
        <label className="wheel" title={say.customColor} data-on={(look.color && !known) || undefined}>
          <input
            type="color"
            aria-label={say.customColor}
            value={look.color ?? "#b23a2a"}
            onChange={(e) => {
              set({ color: e.target.value }, picking.current);
              picking.current = true;
            }}
            onBlur={() => (picking.current = false)}
          />
        </label>
      </div>
    </>
  );
}
