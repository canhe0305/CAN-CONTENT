import { useRef, useSyncExternalStore, type RefObject } from "react";
import { api } from "../shared/api";
import { useDrag } from "../shared/drag";
import type { Editor, Piece } from "../editor/editor";
import { journal } from "./journal";
import { Round } from "./Mini";
import { Pad, type PadHandle } from "./Pad";
import { plainText } from "../shared/render";
import { say } from "../shared/language";

type Props = {
  editor: Editor;
  pad: RefObject<PadHandle | null>;
  open: () => void;
  round: () => void;
  fail: (e: unknown) => void;
};

/** 從 Daily 飛到正文裡，看得到它去了哪裡 */
function fly(from: { left: number; top: number }, to: { left: number; top: number }, text: string) {
  if (matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const el = document.body.appendChild(document.createElement("div"));
  el.className = "ghost";
  el.textContent = text.replace(/\s+/g, " ").slice(0, 28) || "　";
  const at = (p: { left: number; top: number }, s: number) => `translate(${p.left}px, ${p.top}px) scale(${s})`;
  el.animate([{ transform: at(from, 1) }, { transform: at(to, 0.96) }], { duration: 190, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }).finished.finally(() => el.remove());
}

/** 正文旁邊的 Daily。拖進正文、按 ← 或 ⌘Enter 都是抄一份過去，Daily 裡的不動 */
export function Days({ editor, pad, open, round, fail }: Props) {
  const mark = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const piece = useRef<Piece | null>(null);
  const cleared = useSyncExternalStore(journal.watch, () => journal.cleared);

  const put = async (p: Piece, line: number, from?: { left: number; top: number }) => {
    let { text } = p;
    const doc = editor.text();
    for (const path of new Set(text.match(/_assets\/[^)\s"'<>]+/g))) text = text.replaceAll(path, await api.dailyUse(path));
    // 存圖片的時候正文又變了，就放到游標那裡
    const at = editor.insert(editor.text() === doc ? line : editor.here(), text, true);
    if (from) fly(from, { top: editor.span(at, at).top, left: editor.scroller.getBoundingClientRect().left + 60 }, plainText(text));
  };
  const send = (p: Piece) => void put(p, editor.here(), p).catch(fail);
  const grab = useDrag<Piece>({
    pane: () => editor.scroller,
    spot: (e, _, y) => {
      const at = e?.closest(".editor") ? editor.gap(y) : null;
      const el = mark.current!;
      el.hidden = !at;
      if (at) Object.assign(el.style, { left: `${at.left}px`, width: `${at.width}px`, top: `${at.y}px` });
      return at && at.line;
    },
    over: (what) => what || (mark.current!.hidden = true),
    drop: (what, at) => typeof at === "number" && void put(what, at).catch(fail),
  });
  const hover = (p: Piece | null) => {
    piece.current = p;
    const el = handle.current!;
    el.hidden = !p;
    if (p) Object.assign(el.style, { left: `${p.left - 30}px`, top: `${p.top}px` });
  };

  return (
    <aside className="beside days" aria-label="Daily">
      <div className="page-name">
        <button onClick={open}>{say.open}</button>
        <button onClick={() => void journal.clear().catch(fail)}>{say.clear}</button>
        {cleared && <button onClick={() => void journal.restore().then(() => pad.current?.focus())}>{say.bringBack}</button>}
        <span />
        <Round round={round} />
      </div>
      <Pad ref={pad} hover={hover} give={send} escape={() => editor.focus()} />
      <button
        className="take"
        ref={handle}
        hidden
        aria-label={say.putInText}
        title={say.putInText}
        onPointerDown={(e) => (e.preventDefault(), piece.current && grab(e, piece.current, plainText(piece.current.text) || say.image))}
        onMouseLeave={(e) => !(e.relatedTarget as Element | null)?.closest?.(".pad") && hover(null)}
        onClick={() => piece.current && send(piece.current)}
      >
        ←
      </button>
      <div className="landing" ref={mark} hidden />
    </aside>
  );
}
