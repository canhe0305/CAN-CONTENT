import { useEffect, useMemo, useRef } from "react";
import { assetUrl } from "./api";
import { renderMarkdown, tokenize } from "./render";
import { chunksOf, MARK, useToday, type Keep } from "./today";

type Props = Keep & {
  /** 回到原本的大小 */
  grow: () => void;
  open: () => void;
  /** 再縮成一顆圓 */
  round: () => void;
};

/** 那顆圓的小樣子，按下去就變成它 */
export const Round = ({ round }: { round: () => void }) => (
  <button className="to-round" aria-label="縮成圓" title="縮成圓" onClick={round}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" /><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="3.6" /><circle cx="12" cy="12" r="0.9" /></svg>
  </button>
);

const MARK_LINE = new RegExp(MARK.source, "m");

/** 縮小的視窗：浮在別的程式上面，拖進來、貼上或寫下的都收進 Daily */
export function Mini({ add, back, clear, grow, open, round }: Props) {
  const { day, text, draft, busy, problem, last, over, undo, catches, field } = useToday({ add, back, clear });
  const page = useRef<HTMLDivElement>(null);
  // 看得到最近的就夠了，整份在大視窗裡
  const html = useMemo(() => {
    const recent = tokenize(chunksOf(text.replace(/^# .*\n*/, "")).slice(-8).join("")).slice(-60).map((t) => t.raw.replace(MARK_LINE, (l) => `####${l}`)).join("");
    return { __html: renderMarkdown(recent, (href) => assetUrl(`~daily/${href.replace(/^\.\//, "")}`, () => 0)) };
  }, [text]);
  useEffect(() => {
    const el = page.current!;
    const end = () => void (el.scrollTop = el.scrollHeight);
    end();
    el.addEventListener("load", end, true);
    return () => el.removeEventListener("load", end, true);
  }, [html]);
  const [, month, date] = day.split("-").map(Number);

  return (
    <section
      className="mini"
      aria-label="Daily"
      data-over={over || undefined}
      onKeyDown={(e) => e.key === "Escape" && !e.nativeEvent.isComposing && e.keyCode !== 229 && round()}
      {...catches}
    >
      <header data-tauri-drag-region>
        <span className="state" data-tauri-drag-region>{month} 月 {date} 日</span>
        <Round round={round} />
        <button aria-label="放大" title="放大" onClick={grow}>⤢</button>
      </header>
      <div className="mini-page" ref={page} role="button" tabIndex={0} title="打開 Daily" data-busy={busy || undefined} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()}>
        <div className="prose" inert dangerouslySetInnerHTML={html} />
      </div>
      {problem && <p role="status">{problem}</p>}
      <footer>
        <textarea {...field} />
        {last && !draft && <button onClick={() => void undo()}>收回</button>}
      </footer>
    </section>
  );
}
