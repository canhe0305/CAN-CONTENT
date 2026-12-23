import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, assetUrl, type Added } from "./api";
import { takeProblem } from "./dock";
import { read, take, type Grabbed } from "./grab";
import { renderMarkdown } from "./render";

const two = (n: number) => String(n).padStart(2, "0");
/** 今天，以這台電腦的時間為準 */
export const today = () => ((d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`)(new Date());

type Props = {
  /** 寫進今天；開著的正好是今天時，畫面也要跟上 */
  add: (day: string, text: string) => Promise<Added>;
  back: (day: string, last: Added) => Promise<string>;
  /** 回到原本的大小 */
  grow: () => void;
  open: () => void;
  /** 再縮成一顆圓 */
  round: () => void;
};

/** 縮小的視窗：浮在別的程式上面，拖進來、貼上或寫下的都收進今天 */
export function Mini({ add, back, grow, open, round }: Props) {
  const [day, setDay] = useState(today);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState("");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const [problem, setProblem] = useState("");
  const [last, setLast] = useState<Added | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(() => {
    const now = today();
    setDay((d) => (d !== now && setLast(null), now));
    void api.daily(now).then(setText, (e) => setProblem(String(e)));
    const said = takeProblem();
    if (said) setProblem(said);
  }, []);
  useEffect(() => {
    load();
    addEventListener("focus", load);
    return () => removeEventListener("focus", load);
  }, [load]);

  /** 一件一件來，連續拖好幾樣也照順序 */
  const put = (make: (day: string) => Promise<{ text: string; problems: string[] }>) => {
    setBusy((n) => n + 1);
    setProblem("");
    const job = queue.current.then(async () => {
      const day = today();
      const got = await make(day);
      if (got.problems.length) setProblem(got.problems.join("　"));
      if (!got.text) return true;
      const done = await add(day, got.text);
      setDay(day);
      setText(done.text);
      setLast(done);
      return true;
    }).catch((e) => (setProblem(String(e)), false)).finally(() => setBusy((n) => n - 1));
    queue.current = job;
    return job;
  };
  const catchIt = (g: Grabbed) => void put((day) => take(g, day));
  const write = async () => {
    const said = draft.trim();
    if (!said) return;
    setDraft("");
    // 沒寫成就還給作者
    if (!(await put(async () => ({ text: said, problems: [] })))) setDraft((d) => d || said);
  };
  const undo = async () => {
    if (!last) return;
    try {
      setText(await back(day, last));
      setProblem("");
    } catch (e) {
      setProblem(String(e));
    }
    setLast(null);
  };

  const html = useMemo(() => ({ __html: renderMarkdown(text.replace(/^# .*\n*/, ""), (href) => assetUrl(`~daily/${day}/${href.replace(/^\.\//, "")}`, () => 0)) }), [text, day]);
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
      onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "copy"), setOver(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => (e.preventDefault(), setOver(false), catchIt(read(e.dataTransfer, true)))}
      onPaste={(e) => {
        const [c, inField] = [e.clipboardData, (e.target as Element).closest("textarea")];
        if (inField && c.types.includes("text/plain") && !c.files.length) return;
        e.preventDefault();
        catchIt(read(c, false));
      }}
    >
      <header data-tauri-drag-region>
        <span className="state" data-tauri-drag-region>{month} 月 {date} 日</span>
        <button aria-label="縮成圓" title="縮成圓" onClick={round}>●</button>
        <button aria-label="放大" title="放大" onClick={grow}>⤢</button>
      </header>
      <div className="mini-page" ref={page} role="button" tabIndex={0} title="打開今天" data-busy={busy > 0 || undefined} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()}>
        <div className="prose" inert dangerouslySetInnerHTML={html} />
      </div>
      {problem && <p role="status">{problem}</p>}
      <footer>
        <textarea
          rows={1}
          aria-label="記一筆"
          placeholder="記一筆"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && (e.preventDefault(), void write())}
        />
        {last && !draft && <button onClick={() => void undo()}>收回</button>}
      </footer>
    </section>
  );
}
