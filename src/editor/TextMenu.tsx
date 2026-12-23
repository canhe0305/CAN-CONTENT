import { useEffect, useState } from "react";
import type { Editor } from "./editor";
import { Paint, Popup, type Point } from "../shared/Popup";

type Props = { at: Point; editor: Editor; picture: () => void; close: () => void; fail: (e: unknown) => void };

/** 正文的右鍵選單：這段是什麼、多大、什麼顏色 */
export function TextMenu({ at, editor, picture, close, fail }: Props) {
  const [, setN] = useState(0);
  const redraw = () => setN((n) => n + 1);
  const { kind, level, look, own } = editor.target();
  const chosen = editor.selected();

  useEffect(() => {
    editor.scroller.addEventListener("scroll", close);
    return () => editor.scroller.removeEventListener("scroll", close);
  }, [close, editor]);

  const done = (act: () => unknown) => {
    close();
    void Promise.resolve(act()).catch(fail);
  };

  return (
    <Popup at={at} label="文字" close={close}>
      {level !== null && kind !== "a" && (
        <div className="levels" role="radiogroup" aria-label="層級">
          {[1, 2, 3, 0].map((n) => (
            <button key={n} role="radio" aria-checked={level === n} className={`level-${n}`} title={`⌘${n}`} onClick={() => (editor.setLevel(n), redraw())}>
              {n ? `H${n}` : "內文"}
            </button>
          ))}
        </div>
      )}
      {level !== null && <Paint look={look} extra={editor.colors()} set={(patch, again) => (editor.setLook(patch, again), redraw())} />}
      {own && level !== null && (
        <button role="menuitem" onClick={() => (editor.spreadLook(), redraw())}>
          所有{kind === "a" ? "連結" : kind === "p" ? "內文" : ` ${kind.toUpperCase()} `}都這樣
        </button>
      )}
      <button role="menuitem" onClick={() => done(picture)}>插入圖片</button>
      <button role="menuitem" onClick={() => done(() => editor.addTable())}>插入表格</button>
      <div className="clip">
        <button role="menuitem" disabled={!chosen} onClick={() => done(async () => (await navigator.clipboard.writeText(chosen), editor.type("")))}>剪下</button>
        <button role="menuitem" disabled={!chosen} onClick={() => done(() => navigator.clipboard.writeText(chosen))}>拷貝</button>
        <button role="menuitem" onClick={() => done(async () => editor.type(await navigator.clipboard.readText()))}>貼上</button>
      </div>
    </Popup>
  );
}
