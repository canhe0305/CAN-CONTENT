import { useEffect, useState } from "react";
import type { Editor } from "./editor";
import { Paint, Popup, type Point } from "../shared/Popup";
import { say } from "../shared/language";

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
    <Popup at={at} label={say.textStyle} close={close}>
      {level !== null && kind !== "a" && (
        <div className="levels" role="radiogroup" aria-label={say.level}>
          {[1, 2, 3, 0].map((n) => (
            <button key={n} role="radio" aria-checked={level === n} className={`level-${n}`} title={`⌘${n}`} onClick={() => (editor.setLevel(n), redraw())}>
              {n ? `H${n}` : say.body}
            </button>
          ))}
        </div>
      )}
      {level !== null && <Paint look={look} extra={editor.colors()} set={(patch, again) => (editor.setLook(patch, again), redraw())} />}
      {own && level !== null && (
        <button role="menuitem" onClick={() => (editor.spreadLook(), redraw())}>
          {say.allLikeThis(kind)}
        </button>
      )}
      <button role="menuitem" onClick={() => done(picture)}>{say.insertImage}</button>
      <button role="menuitem" onClick={() => done(() => editor.addTable())}>{say.insertTable}</button>
      <div className="clip">
        <button role="menuitem" disabled={!chosen} onClick={() => done(async () => (await navigator.clipboard.writeText(chosen), editor.type("")))}>{say.cut}</button>
        <button role="menuitem" disabled={!chosen} onClick={() => done(() => navigator.clipboard.writeText(chosen))}>{say.copy}</button>
        <button role="menuitem" onClick={() => done(async () => editor.type(await navigator.clipboard.readText()))}>{say.paste}</button>
      </div>
    </Popup>
  );
}
