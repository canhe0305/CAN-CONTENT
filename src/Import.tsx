import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Comparison, type ImportPlan, type Incoming, type Parsed, type Snapshot, type Target } from "./api";
import { arrange, compose, NO_CHOICE, type Choice } from "./arrange";
import { Panes } from "./Compare";
import { parsePdf } from "./pdf";
import type { Asset } from "./render";

const isPdf = (path: string) => /\.pdf$/i.test(path);
const nameOf = (path: string) => path.split(/[\\/]/).pop()!;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const OPTIONS: Record<string, [Target, string][]> = {
  docx: [["main", "併入正文"], ["skip", "略過"]],
  pdf: [["main", "併入正文"], ["skip", "略過"]],
  pptx: [["slides", "轉成投影片"], ["main", "併入正文（失去分頁）"], ["skip", "略過"]],
};

const APPLYING = "正在匯入";

/** 一份併入正文的檔案，與輪到它時的正文對照 */
type Step = { path: string; name: string; fresh: boolean; data: Comparison; same: number; similar: number; added: number };

type Props = {
  paths: string[];
  /** 首次開啟雜亂資料夾時自動出現 */
  first: boolean;
  /** 目前的正文 */
  main: string;
  asset: Asset;
  close: () => void;
  done: (snap: Snapshot) => void;
};

export function Import({ paths, first, main, asset, close, done }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState(paths);
  const [parsed, setParsed] = useState<Parsed[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [steps, setSteps] = useState<Step[]>([]);
  const [result, setResult] = useState(main);
  /** 正在對照的檔案；null 是檔案清單 */
  const [open, setOpen] = useState<string | null>(null);
  const [images, setImages] = useState<Map<string, string>>(new Map());
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState("");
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
          setBusy(`正在讀取 ${nameOf(path)}`);
          item = { path };
          if (isPdf(path)) {
            try {
              Object.assign(item, await parsePdf(await api.readPdf(path)));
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
        setTargets((old) => next.map((p, i) => (p.error ? "skip" : (old[i] ?? OPTIONS[p.kind][0][0]))));
      } catch (e) {
        if (live) setError(message(e));
      }
      if (live) setBusy("");
    })();
    return () => void (live = false);
  }, [files]);

  // 依序併入：每一份都和「到目前為止的正文」對照
  useEffect(() => {
    if (!targets.length || targets.length !== files.length || busy) return;
    let live = true;
    void (async () => {
      let text = base;
      const next: Step[] = [];
      for (const [i, p] of parsed.entries()) {
        if (targets[i] !== "main") continue;
        const key = `${text}\u0000${p.text}`;
        if (!compared.current.has(key)) compared.current.set(key, api.compare(text, p.text));
        const data = await compared.current.get(key)!;
        if (!live) return;
        const made = arrange(data, choices[files[i]] ?? NO_CHOICE, { all: true, inline: data.related });
        next.push({
          path: files[i],
          name: p.name,
          fresh: !text.trim(),
          data,
          same: data.right.filter((r) => r.same).length,
          similar: data.right.filter((r) => r.link !== null && !r.same).length,
          added: made.taken.filter(Boolean).length,
        });
        text = compose(text, data, made);
      }
      const plan = await api.importPlan(targets, text);
      if (!live) return;
      setSteps(next);
      setResult(text);
      setPlan(plan);
    })().catch((e) => live && setError(message(e)));
    return () => void (live = false);
  }, [parsed, targets, choices, busy]);

  // 圖片要到確認匯入才寫進專案，先從解析結果取來預覽
  useEffect(() => {
    let live = true;
    const urls = new Map<string, string>();
    void (async () => {
      const paths = new Set(parsed.flatMap((p) => [...p.text.matchAll(/!\[[^\]]*\]\((_assets\/[^)\s]+)\)/g)].map((m) => m[1])));
      for (const path of paths) {
        const type = path.endsWith(".svg") ? "image/svg+xml" : "";
        const bytes = await api.importImage(path).catch(() => null);
        if (!live) return;
        if (bytes) urls.set(path, URL.createObjectURL(new Blob([bytes], { type })));
      }
      setImages(urls);
    })();
    return () => {
      live = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [parsed]);
  const preview = useCallback<Asset>((href) => images.get(href) ?? asset(href), [images, asset]);

  const add = async () => {
    const more = await pickFiles({ multiple: true, title: "選擇文件", filters: [{ name: "文件", extensions: ["docx", "pptx", "pdf"] }] });
    if (more) setFiles((f) => [...f, ...more.filter((m) => !f.includes(m))]);
  };
  const apply = async () => {
    setBusy(APPLYING);
    try {
      done(await api.importApply(targets, base, result));
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  };
  const nothing = !plan || (result === base && !plan.slides);
  const added = steps.reduce((n, s) => n + s.added, 0);
  const pending = steps.filter((s) => !s.fresh && (s.same > 0 || s.similar > 0));
  const step = steps.find((s) => s.path === open);

  return (
    <dialog
      className="import"
      data-wide={!!step || undefined}
      ref={box}
      aria-labelledby="import-title"
      onCancel={(e) => {
        e.preventDefault();
        if (busy !== APPLYING) close();
      }}
    >
      <h2 id="import-title">{step ? "對照內容" : "匯入文件"}</h2>
      <p className="hint" hidden={!!step}>
        {first ? `這個資料夾裡有 ${paths.length} 份文件，可以整理成一份正文和投影片。` : ""}
        原始檔案不會被改動，匯入後也能從版本歷史還原。
      </p>
      {step && (
        <>
          <div className="tabs" role="group" aria-label="檔案">
            {steps
              .filter((s) => !s.fresh)
              .map((s) => (
                <button key={s.path} aria-pressed={s === step} onClick={() => setOpen(s.path)}>
                  {s.name}
                </button>
              ))}
          </div>
          <Panes
            key={step.path}
            data={step.data}
            names={["正文（匯入後的樣子）", step.name]}
            asset={preview}
            edit={{
              choice: choices[step.path] ?? NO_CHOICE,
              set: (c) => setChoices({ ...choices, [step.path]: c }),
              all: true,
              inline: step.data.related,
            }}
          />
        </>
      )}
      <div className="scroll" hidden={!!step}>
        <ul className="files">
          {files.map((path, i) => {
            const p = parsed[i];
            const s = steps.find((x) => x.path === path);
            return (
              <li key={path}>
                <span title={path}>{nameOf(path)}</span>
                {p && !p.error && (
                  <select
                    aria-label={`${p.name} 的去處`}
                    value={targets[i]}
                    disabled={!!busy}
                    onChange={(e) => setTargets(targets.with(i, e.target.value as Target))}
                  >
                    {OPTIONS[p.kind].map(([v, name]) => (
                      <option key={v} value={v}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
                {p?.error && <small className="error">{p.error}</small>}
                {s && !s.fresh && (s.same > 0 || s.similar > 0) && (
                  <small>
                    {[s.same && `${s.same} 段正文已有，不重複加入`, s.similar && `${s.similar} 段和正文很像`].filter(Boolean).join("；")}
                  </small>
                )}
                {p?.warnings.map((w) => <small key={w}>{w}</small>)}
              </li>
            );
          })}
        </ul>
        <button className="outlined" disabled={!!busy} onClick={() => void add()}>
          加入其他檔案
        </button>
        {plan && plan.same_slides > 0 && <p className="note">{plan.same_slides} 頁投影片已經匯入過，不再重複加入</p>}
      </div>
      <footer>
        <span role="status">
          {error ||
            (busy
              ? `${busy}…`
              : plan &&
                (nothing
                  ? "沒有新內容可以匯入"
                  : [
                      added && `正文 ${added} 段`,
                      plan.slides && `投影片 ${plan.slides} 頁${plan.linked ? `（${plan.linked} 頁連到正文）` : ""}`,
                      plan.images && `圖片 ${plan.images} 張`,
                    ]
                      .filter(Boolean)
                      .join("、")))}
        </span>
        {step ? (
          <button onClick={() => setOpen(null)}>返回檔案清單</button>
        ) : (
          <>
            <button disabled={busy === APPLYING} onClick={close}>
              {first ? "先不要" : "取消"}
            </button>
            {steps.some((s) => !s.fresh) && (
              <button
                className="outlined"
                disabled={!!busy}
                onClick={() => setOpen((pending[0] ?? steps.find((s) => !s.fresh)!).path)}
              >
                對照內容
              </button>
            )}
          </>
        )}
        <button className="primary" disabled={!!busy || nothing} onClick={() => void apply()}>
          匯入
        </button>
      </footer>
    </dialog>
  );
}
