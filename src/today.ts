import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Added } from "./api";
import { takeProblem } from "./dock";
import { read, take, type Grabbed } from "./grab";

const two = (n: number) => String(n).padStart(2, "0");
/** 今天，以這台電腦的時間為準 */
export const today = () => ((d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`)(new Date());

/** 內文裡的日期，和 Rust 那邊寫下的一樣 */
export const MARK = /^## (\d+) 年 (\d+) 月 (\d+) 日$/;
/** 今天收的那些 */
export function todayOf(text: string, day: string) {
  const mark = `\n## ${day.split("-").map(Number).map((n, i) => `${n} ${"年月日"[i]}`).join(" ")}\n`;
  const at = `\n${text}`.lastIndexOf(mark);
  return at < 0 ? "" : `\n${text}`.slice(at + mark.length);
}

/**
 * 一直往下接會很長，切成小塊才能只處理看得到的：每個日期、或夠長又剛好是新的一段時切開。
 * 清單、引用、表格與程式碼中間不切。接起來就是原文
 */
export function chunksOf(text: string): string[] {
  const out: string[] = [];
  let [from, at, fence, blank] = [0, 0, "", false];
  for (const line of text.split("\n")) {
    if (!fence && at > from && (MARK.test(line) || (blank && at - from > 4000 && /^[^\s\-*+>|\d`~=<]/.test(line)))) {
      out.push(text.slice(from, at));
      from = at;
    }
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (f && !fence) fence = f;
    else if (f && f.startsWith(fence)) fence = "";
    blank = !line.trim();
    at += line.length + 1;
  }
  out.push(text.slice(from));
  return out;
}

export type Keep = {
  /** 接在 Daily 最後；開著的正好是它時，畫面也要跟上 */
  add: (day: string, text: string) => Promise<Added>;
  back: (last: Added) => Promise<string>;
  clear: () => Promise<Added>;
};

/** 收進 Daily：丟進來、貼上或寫下的都走這裡，大視窗和小紙是同一套 */
export function useToday({ add, back, clear }: Keep, revision = 0) {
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
    void api.daily().then((d) => setText(d.text), (e) => setProblem(String(e)));
    const said = takeProblem();
    if (said) setProblem(said);
  }, []);
  useEffect(() => {
    load();
    addEventListener("focus", load);
    return () => removeEventListener("focus", load);
  }, [load, revision]);

  /** 一件一件來，連續拖好幾樣也照順序 */
  const put = (make: () => Promise<{ text: string; problems: string[] }>) => {
    setBusy((n) => n + 1);
    setProblem("");
    const job = queue.current.then(async () => {
      const got = await make();
      const day = today();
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
  const catchIt = (g: Grabbed) => void put(() => take(g));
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
      setText(await back(last));
      setProblem("");
    } catch (e) {
      setProblem(String(e));
    }
    setLast(null);
  };

  const empty = () => {
    setProblem("");
    queue.current = queue.current.then(clear).then((done) => (setText(done.text), setLast(done)), (e) => setProblem(String(e)));
  };

  return {
    empty,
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
