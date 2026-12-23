import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Editor } from "./editor";
import type { Look } from "./ink";

export const SWATCHES = [
  ["紅", "#b23a2a"], ["橙", "#bd6a1c"], ["黃", "#96771a"], ["綠", "#43784d"],
  ["青", "#2c7a80"], ["藍", "#3a63a0"], ["紫", "#7a5396"], ["灰", "#7c7d73"],
] as const;

type Props = { at: { x: number; y: number }; editor: Editor; picture: () => void; close: () => void; fail: (e: unknown) => void };

/** 右鍵選單：這段是什麼、多大、什麼顏色 */
export function TextMenu({ at, editor, picture, close, fail }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [, redraw] = useState(0);
  const [place, setPlace] = useState(at);
  /** 取色器正在連續調整 */
  const picking = useRef(false);
  const { kind, level, look, own } = editor.target();
  const chosen = editor.selected();

  useLayoutEffect(() => {
    const { width, height } = root.current!.getBoundingClientRect();
    setPlace({ x: Math.max(8, Math.min(at.x, innerWidth - width - 8)), y: Math.max(8, Math.min(at.y, innerHeight - height - 8)) });
  }, [at]);
  useEffect(() => {
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) close();
    };
    addEventListener("pointerdown", away);
    addEventListener("keydown", away);
    editor.scroller.addEventListener("scroll", close);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", away);
      editor.scroller.removeEventListener("scroll", close);
    };
  }, [close, editor]);

  const set = (patch: Look, again = false) => (editor.setLook(patch, again), redraw((n) => n + 1));
  const size = (by: number) => set({ size: Math.min(96, Math.max(6, Math.round(look.size! + by))) });
  const done = (act: () => unknown) => {
    close();
    void Promise.resolve(act()).catch(fail);
  };
  const extra = editor.colors().filter((c) => !SWATCHES.some(([, x]) => x === c)).slice(-4);
  const custom = look.color && !SWATCHES.some(([, x]) => x === look.color) ? look.color : null;

  return (
    <div ref={root} className="text-menu" role="menu" aria-label="文字" style={{ left: place.x, top: place.y }} onContextMenu={(e) => e.preventDefault()}>
      {level !== null && kind !== "a" && (
        <div className="levels" role="radiogroup" aria-label="層級">
          {[1, 2, 3, 0].map((n) => (
            <button key={n} role="radio" aria-checked={level === n} className={`level-${n}`} title={`⌘${n}`} onClick={() => (editor.setLevel(n), redraw((x) => x + 1))}>
              {n ? `H${n}` : "內文"}
            </button>
          ))}
        </div>
      )}
      {level !== null && look.size !== undefined && (
        <div className="sizes" role="group" aria-label="字號">
          <button aria-label="縮小" onClick={() => size(-1)}>A</button>
          <input
            key={look.size}
            aria-label="字號"
            inputMode="numeric"
            defaultValue={look.size}
            onBlur={(e) => size((Number(e.target.value) || look.size!) - look.size!)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <button aria-label="放大" onClick={() => size(1)}>A</button>
        </div>
      )}
      {level !== null && (
        <div className="swatches" role="radiogroup" aria-label="顏色">
          <button role="radio" aria-checked={!look.color} aria-label="原色" title="原色" className="none" onClick={() => set({ color: undefined })} />
          {[...SWATCHES, ...extra.map((c) => [c, c] as const)].map(([name, c]) => (
            <button key={c} role="radio" aria-checked={look.color === c} aria-label={name} title={name} style={{ background: c }} onClick={() => set({ color: c })} />
          ))}
          <label className="wheel" title="自選顏色" data-on={custom !== null || undefined}>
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
      )}
      {own && level !== null && (
        <button role="menuitem" onClick={() => (editor.spreadLook(), redraw((n) => n + 1))}>
          所有{kind === "a" ? "連結" : kind === "p" ? "內文" : ` ${kind.toUpperCase()} `}都這樣
        </button>
      )}
      <button role="menuitem" onClick={() => done(picture)}>插入圖片</button>
      <div className="clip">
        <button role="menuitem" disabled={!chosen} onClick={() => done(async () => (await navigator.clipboard.writeText(chosen), editor.type("")))}>剪下</button>
        <button role="menuitem" disabled={!chosen} onClick={() => done(() => navigator.clipboard.writeText(chosen))}>拷貝</button>
        <button role="menuitem" onClick={() => done(async () => editor.type(await navigator.clipboard.readText()))}>貼上</button>
      </div>
    </div>
  );
}
