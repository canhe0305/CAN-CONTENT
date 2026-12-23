import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Look } from "./ink";

export const SWATCHES = [
  ["紅", "#b23a2a"], ["橙", "#bd6a1c"], ["黃", "#96771a"], ["綠", "#43784d"],
  ["青", "#2c7a80"], ["藍", "#3a63a0"], ["紫", "#7a5396"], ["灰", "#7c7d73"],
] as const;

export type Point = { x: number; y: number };

/** 浮在某一點旁邊的選單：不超出視窗，點別處或按 Esc 就收起 */
export function Popup({ at, label, close, narrow, children }: { at: Point; label: string; close: () => void; narrow?: boolean; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);
  useLayoutEffect(() => {
    const { width, height } = root.current!.getBoundingClientRect();
    setPlace({ x: Math.max(8, Math.min(at.x, innerWidth - width - 8)), y: Math.max(8, Math.min(at.y, innerHeight - height - 8)) });
  }, [at.x, at.y]);
  useEffect(() => {
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) close();
    };
    addEventListener("pointerdown", away, true);
    addEventListener("keydown", away);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("keydown", away);
    };
  }, [close]);
  return (
    <div ref={root} className="text-menu" data-narrow={narrow || undefined} role="menu" aria-label={label} style={{ left: place.x, top: place.y }} onContextMenu={(e) => e.preventDefault()}>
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
        <div className="sizes" role="group" aria-label="字號">
          <button aria-label="縮小" onClick={() => size(Math.ceil(look.size! - 1))}>A</button>
          <input
            key={look.size}
            aria-label="字號"
            inputMode="decimal"
            defaultValue={look.size}
            onBlur={(e) => Number(e.target.value) !== look.size && size(Number(e.target.value) || look.size!)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <button aria-label="放大" onClick={() => size(Math.floor(look.size! + 1))}>A</button>
        </div>
      )}
      <div className="swatches" role="radiogroup" aria-label="顏色">
        <button role="radio" aria-checked={!look.color} aria-label="原色" title="原色" className="none" onClick={() => set({ color: undefined })} />
        {[...SWATCHES, ...others.map((c) => [c, c] as const)].map(([name, c]) => (
          <button key={c} role="radio" aria-checked={look.color === c} aria-label={name} title={name} style={{ background: c }} onClick={() => set({ color: c })} />
        ))}
        <label className="wheel" title="自選顏色" data-on={(look.color && !known) || undefined}>
          <input
            type="color"
            aria-label="自選顏色"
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
