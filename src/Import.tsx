import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Dropped, type ImportPlan, type Incoming, type Parsed, type Piece, type Snapshot, type Target } from "./api";
import { parsePdf } from "./pdf";

const isPdf = (path: string) => /\.pdf$/i.test(path);
const nameOf = (path: string) => path.split(/[\\/]/).pop()!;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const OPTIONS: Record<string, [Target, string][]> = {
  docx: [["main", "併入正文"], ["skip", "略過"]],
  pdf: [["main", "併入正文"], ["skip", "略過"]],
  pptx: [["slides", "轉成投影片"], ["main", "併入正文（失去分頁）"], ["skip", "略過"]],
};

/** 逐字比對，標出兩段各自獨有的部分；過長時不標 */
function marks(a: string, b: string): [boolean[], boolean[]] {
  const [x, y] = [[...a], [...b]];
  const only: [boolean[], boolean[]] = [x.map(() => false), y.map(() => false)];
  if (x.length * y.length > 4e6) return only;
  const w = y.length + 1;
  const t = new Uint16Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  let [i, j] = [0, 0];
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) i++, j++;
    else if (j >= y.length || (i < x.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) only[0][i++] = true;
    else only[1][j++] = true;
  }
  return only;
}

function Marked({ piece, only, className, gone }: { piece: Piece; only: boolean[]; className: string; gone: boolean }) {
  const parts: { text: string; mark: boolean }[] = [];
  [...piece.text].forEach((c, i) => {
    const last = parts.at(-1);
    if (last && last.mark === only[i]) last.text += c;
    else parts.push({ text: c, mark: only[i] });
  });
  return (
    <div className="version" data-gone={gone || undefined}>
      <small>{piece.file}</small>
      <p>{parts.map((p, i) => (p.mark ? <mark key={i} className={className}>{p.text}</mark> : p.text))}</p>
    </div>
  );
}

const key = (id: Piece["id"]) => id?.join("-") ?? "";

function Pair({ old, fresh, dropped, choose }: { old: Piece; fresh: Piece; dropped: Dropped; choose: (d: Dropped) => void }) {
  const only = useMemo(() => marks(old.text, fresh.text), [old.text, fresh.text]);
  const gone = (p: Piece) => p.id !== null && dropped.some((d) => key(d) === key(p.id));
  const value = gone(fresh) ? "old" : gone(old) ? "new" : "both";
  const set = (v: "both" | "old" | "new") => {
    const rest = dropped.filter((d) => key(d) !== key(old.id) && key(d) !== key(fresh.id));
    choose(v === "both" ? rest : [...rest, (v === "old" ? fresh : old).id!]);
  };
  return (
    <li>
      <div className="versions">
        <Marked piece={old} only={only[0]} className="del" gone={value === "new"} />
        <Marked piece={fresh} only={only[1]} className="add" gone={value === "old"} />
      </div>
      <div className="tabs" role="group" aria-label="保留哪一段">
        <button aria-pressed={value === "both"} onClick={() => set("both")}>都保留</button>
        <button aria-pressed={value === "old"} onClick={() => set("old")}>只留左邊</button>
        <button
          aria-pressed={value === "new"}
          disabled={old.id === null}
          title={old.id === null ? "左邊已在 main.md 裡，匯入不會改動既有正文" : undefined}
          onClick={() => set("new")}
        >
          只留右邊
        </button>
      </div>
    </li>
  );
}

type Props = {
  paths: string[];
  /** 首次開啟雜亂資料夾時自動出現 */
  first: boolean;
  close: () => void;
  done: (snap: Snapshot) => void;
};

export function Import({ paths, first, close, done }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState(paths);
  const [parsed, setParsed] = useState<Parsed[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [dropped, setDropped] = useState<Dropped>([]);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const cache = useRef(new Map<string, Incoming>());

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

  useEffect(() => {
    if (!targets.length || targets.length !== files.length || busy) return;
    let live = true;
    api.importPlan(targets, dropped).then(
      (p) => live && setPlan(p),
      (e) => live && setError(message(e)),
    );
    return () => void (live = false);
  }, [targets, dropped, busy]);

  const add = async () => {
    const more = await pickFiles({ multiple: true, title: "選擇文件", filters: [{ name: "文件", extensions: ["docx", "pptx", "pdf"] }] });
    if (more) setFiles((f) => [...f, ...more.filter((m) => !f.includes(m))]);
  };
  const apply = async () => {
    setBusy("正在匯入");
    try {
      done(await api.importApply(targets, dropped));
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  };
  const nothing = !plan || (!plan.added && !plan.slides);

  return (
    <dialog
      className="import"
      ref={box}
      aria-labelledby="import-title"
      onCancel={(e) => {
        e.preventDefault();
        if (busy !== "正在匯入") close();
      }}
    >
      <h2 id="import-title">匯入文件</h2>
      <p className="hint">
        {first ? `這個資料夾裡有 ${paths.length} 份文件，可以整理成一份正文和投影片。` : ""}
        原始檔案不會被改動，匯入後也能從版本歷史還原。
      </p>
      <div className="scroll">
        <ul className="files">
          {files.map((path, i) => {
            const p = parsed[i];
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
                {p?.warnings.map((w) => <small key={w}>{w}</small>)}
              </li>
            );
          })}
        </ul>
        <button className="outlined" disabled={!!busy} onClick={() => void add()}>
          加入其他檔案
        </button>
        {plan && plan.same_slides > 0 && <p className="note">{plan.same_slides} 頁投影片已經匯入過，不再重複加入</p>}
        {plan && plan.duplicates.length > 0 && (
          <details>
            <summary>{plan.duplicates.length} 段與其他檔案完全相同，只留一份</summary>
            <ul className="same">
              {plan.duplicates.map((d, i) => (
                <li key={i}>
                  <small>{d.file}</small>
                  <p>{d.text}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
        {plan && plan.similar.length > 0 && (
          <section>
            <h3>{plan.similar.length} 組內容很像，要留哪一段？</h3>
            <ul className="pairs">
              {plan.similar.map((s) => (
                <Pair key={key(s.new.id)} old={s.old} fresh={s.new} dropped={dropped} choose={setDropped} />
              ))}
            </ul>
          </section>
        )}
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
                      plan.added && `正文 ${plan.added} 段`,
                      plan.slides && `投影片 ${plan.slides} 頁${plan.linked ? `（${plan.linked} 頁連到正文）` : ""}`,
                      plan.images && `圖片 ${plan.images} 張`,
                    ]
                      .filter(Boolean)
                      .join("、")))}
        </span>
        <button disabled={busy === "正在匯入"} onClick={close}>
          {first ? "先不要" : "取消"}
        </button>
        <button className="primary" disabled={!!busy || nothing} onClick={() => void apply()}>
          匯入
        </button>
      </footer>
    </dialog>
  );
}
