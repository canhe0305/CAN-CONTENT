import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Added } from "./api";
import { takeProblem } from "./dock";
import { read, take, type Grabbed } from "./grab";

const two = (n: number) => String(n).padStart(2, "0");
/** 今天，以這台電腦的時間為準 */
export const today = () => ((d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`)(new Date());

export type Keep = {
  /** 寫進今天；開著的正好是今天時，畫面也要跟上 */
  add: (day: string, text: string) => Promise<Added>;
  back: (day: string, last: Added) => Promise<string>;
};

/** 收進今天：丟進來、貼上或寫下的都走這裡，大視窗和小紙是同一套 */
export function useToday({ add, back }: Keep) {
  const [over, setOver] = useState(false);
  const [day, setDay] = useState(today);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(0);
  const [problem, setProblem] = useState("");
  const [last, setLast] = useState<Added | null>(null);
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

  return {
    day, text, draft, busy: busy > 0, problem, last, over, undo,
    /** 整塊都能丟、能貼 */
    catches: {
      onDragOver: (e: React.DragEvent) => (e.preventDefault(), (e.dataTransfer.dropEffect = "copy"), setOver(true)),
      onDragLeave: (e: React.DragEvent) => void (!e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)),
      onDrop: (e: React.DragEvent) => (e.preventDefault(), setOver(false), catchIt(read(e.dataTransfer, true))),
      onPaste: (e: React.ClipboardEvent) => {
        const [c, inField] = [e.clipboardData, (e.target as Element).closest("textarea")];
        if (inField && c.types.includes("text/plain") && !c.files.length) return;
        e.preventDefault();
        catchIt(read(c, false));
      },
    },
    field: {
      rows: 1,
      "aria-label": "記一筆",
      placeholder: "記一筆",
      value: draft,
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDraft(e.target.value),
      onKeyDown: (e: React.KeyboardEvent) => void (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && (e.preventDefault(), void write())),
    },
  };
}
