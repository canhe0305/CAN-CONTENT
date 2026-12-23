import { pick as pickFiles } from "../shared/ask";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, DOCUMENTS, type Comparison, type Noise, type ImportPlan, type Incoming, type Parsed, type Snapshot, type Target } from "../shared/api";
import { append, telling } from "../shared/arrange";
import type { Reference } from "../versions/Beside";
import { say } from "../shared/language";

const isPdf = (path: string) => /\.pdf$/i.test(path);
const nameOf = (path: string) => path.split(/[\\/]/).pop()!;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** beside：不寫進正文，匯入後放在正文旁邊對照 */
type Dest = Target | "beside";
const TEXT: [Dest, "text" | "beside" | "skip" | "slides"][] = [["main", "text"], ["beside", "beside"], ["skip", "skip"]];
const OPTIONS: Record<string, typeof TEXT> = { docx: TEXT, pdf: TEXT, md: TEXT, pptx: [["slides", "slides"], ...TEXT] };

/** 一份文字檔案，與輪到它時的正文對照 */
type Step = { dest: Dest; mix: number[] | null };

type Props = {
  paths: string[];
  /** 目前的正文 */
  main: string;
  /** 讀完就寫入，不問；出了問題才停下來讓人看 */
  auto?: boolean;
  close: () => void;
  /** wrote：正文或投影片有變；beside：要放在旁邊對照的內容；main：字進了正文的檔案 */
  done: (snap: Snapshot, wrote: boolean, beside: Reference[], text: string, warnings: string[], noise: Noise[], main: string[]) => void;
};

export function Import({ paths, main, auto, close, done }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState(paths);
  const [parsed, setParsed] = useState<Parsed[]>([]);
  /** 用戶指定的去處；null 是自動：和正文是同一份內容的放旁邊，其餘接在正文後面 */
  const [picked, setPicked] = useState<(Dest | null)[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [result, setResult] = useState(main);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState("");
  /** 已經在寫入，不能取消 */
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const cache = useRef(new Map<string, Incoming>());
  const compared = useRef(new Map<string, Promise<Comparison>>());
  /** 開啟匯入時的正文；對照與寫入都以它為準 */
  const base = useRef(main).current;

  useEffect(() => {
    box.current!.showModal();
    return () => void api.importCancel();
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      setPlan(null);
      setError("");
      const incoming: Incoming[] = [];
      for (const path of files) {
        let item = cache.current.get(path);
        if (!item) {
          setBusy(say.reading(nameOf(path)));
          item = { path };
          if (isPdf(path)) {
            try {
              Object.assign(item, await (await import("./pdf")).parsePdf(await api.readPdf(path)));
            } catch (e) {
              item.error = message(e);
            }
          }
          if (!live) return;
          cache.current.set(path, item);
        }
        incoming.push(item);
      }
      try {
        const next = files.length ? await api.importParse(incoming) : [];
        if (!live) return;
        setParsed(next);
        setPicked((old) => next.map((p, i) => (p.error ? "skip" : (old[i] ?? null))));
      } catch (e) {
        if (live) setError(message(e));
      }
      if (live) setBusy("");
    })();
    return () => void (live = false);
  }, [files]);

  const targets = (list: Step[]) => list.map((s): Target => (s.dest === "beside" ? "skip" : s.dest));

  // 依序處理：每一份都和「到目前為止的正文」對照
  useEffect(() => {
    if (!picked.length || picked.length !== files.length || busy) return;
    let live = true;
    void (async () => {
      let text = base;
      const next: Step[] = [];
      // 指定為正文的先放，其餘才和它對照
      const order = parsed.map((_, i) => i).sort((a, b) => Number(picked[b] === "main") - Number(picked[a] === "main"));
      for (const i of order) {
        const p = parsed[i];
        const want = picked[i] ?? (p.kind === "pptx" ? "slides" : null);
        if (want === "slides" || want === "skip") {
          next[i] = { dest: want, mix: null };
          continue;
        }
        const key = `${text}\u0000${p.text}`;
        if (!compared.current.has(key)) compared.current.set(key, api.compare(text, p.text));
        const data = await compared.current.get(key)!;
        if (!live) return;
        const same = data.right.filter((r) => r.same).length;
        const linked = data.right.filter((r) => r.link !== null).length;
        const dest = want ?? (data.related ? "beside" : "main");
        next[i] = { dest, mix: linked ? [same, linked - same, data.right.length - linked] : null };
        if (dest === "main") text = append(text, data);
      }
      const plan = await api.importPlan(targets(next), text);
      if (!live) return;
      setSteps(next);
      setResult(text);
      setPlan(plan);
    })().catch((e) => live && setError(message(e)));
    return () => void (live = false);
  }, [parsed, picked, busy]);

  const add = async () => {
    const more = await pickFiles({ multiple: true, title: say.chooseFiles, filters: DOCUMENTS });
    if (more) setFiles((f) => [...f, ...more.filter((m) => !f.includes(m))]);
  };
  const apply = async () => {
    setApplying(true);
    setBusy(say.importing);
    try {
      // 解析結果在匯入後就會釋放，並排的內容先把圖片帶走
      const beside: Reference[] = [];
      for (const [i, s] of steps.entries()) {
        if (s.dest !== "beside") continue;
        const images = new Map<string, Blob>();
        for (const [, path] of parsed[i].text.matchAll(/!\[[^\]]*\]\((_assets\/[^)\s]+)\)/g)) {
          const type = path.endsWith(".svg") ? "image/svg+xml" : "";
          if (!images.has(path)) images.set(path, new Blob([await api.importImage(path)], { type }));
        }
        beside.push({ id: files[i], name: parsed[i].name, text: parsed[i].text, images });
      }
      // PDF 在介面端解析，統計也在這裡
      const noises = steps.flatMap((s, i) => (s.dest === "skip" ? [] : [cache.current.get(files[i])?.noise ?? parsed[i].noise]));
      const wrote = result !== base || !!plan!.slides;
      done(await api.importApply(targets(steps), base, result), wrote, beside, result, parsed.flatMap((p) => p.warnings), noises, files.filter((_, i) => steps[i].dest === "main"));
    } catch (e) {
      setError(message(e));
      setApplying(false);
      setBusy("");
    }
  };
  const beside = steps.filter((s) => s.dest === "beside").length;
  const nothing = !plan || (result === base && !plan.slides && !beside);
  // 準備好了，Enter 就匯入
  const ready = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!busy && !nothing && !document.activeElement?.matches("select, input")) ready.current?.focus();
  }, [busy, nothing]);
  const started = useRef(false);
  useEffect(() => {
    if (!auto || started.current || busy || nothing || error || parsed.some((p) => p.error)) return;
    started.current = true;
    void apply();
  });
  const leads = useMemo(() => parsed.map((p, i) => p.text && telling(parsed.map((x) => x.text), i)), [parsed]);

  return (
    <dialog
      className="import"
      data-quiet={(auto && !error && !parsed.some((p) => p.error) && (!plan || !nothing)) || undefined}
      ref={box}
      aria-labelledby="import-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!applying) close();
      }}
    >
      <h2 id="import-title">{say.import}</h2>
      <div className="scroll">
        <ul className="files">
          {files.map((path, i) => {
            const p = parsed[i];
            const s = steps[i];
            return (
              <li key={path}>
                <div title={path}>
                  {p?.text && <p>{leads[i]}</p>}
                  <small>{nameOf(path)}</small>
                </div>
                {p && !p.error && (
                  <select
                    aria-label={say.destination(p.name)}
                    value={picked[i] ?? s?.dest ?? OPTIONS[p.kind][0][0]}
                    disabled={!!busy}
                    onChange={(e) => setPicked(picked.with(i, e.target.value as Dest))}
                  >
                    {OPTIONS[p.kind].map(([v, name]) => (
                      <option key={v} value={v}>
                        {say[name]}
                      </option>
                    ))}
                  </select>
                )}
                {p?.error && <small className="error">{p.error}</small>}
                {s?.mix && (
                  <div className="mix" aria-label={say.mix(s.mix[0], s.mix[1], s.mix[2])}>
                    {s.mix.map((n, k) => (
                      <i key={k} style={{ flexGrow: n }} />
                    ))}
                  </div>
                )}
                {p?.warnings.map((w) => <small key={w}>{w}</small>)}
              </li>
            );
          })}
        </ul>
        <button className="add" aria-label={say.addFiles} disabled={!!busy} onClick={() => void add()}>
          ＋
        </button>
      </div>
      <footer>
        <span role="status">
          {error ||
            (busy
              ? `${busy}…`
              : plan &&
                (nothing
                  ? (parsed.every((p) => p.error || !p.text) && !parsed.some((p) => p.slides) ? say.noTextFound : say.alreadyIn)
                  : [
                      result !== base && say.text,
                      beside && say.besideN(beside),
                      plan.slides && say.slidesN(plan.slides),
                      plan.images && say.imagesN(plan.images),
                    ]
                      .filter(Boolean)
                      .join("　")))}
        </span>
        <button disabled={applying} onClick={close}>
          {say.cancel}
        </button>
        <button className="primary" ref={ready} disabled={!!busy || nothing} onClick={() => void apply()}>
          {say.import}
        </button>
      </footer>
    </dialog>
  );
}
