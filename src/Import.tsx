import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Dropped, type ImportPlan, type Incoming, type Pair, type Parsed, type Piece, type Snapshot, type Target } from "./api";
import { Passage } from "./Compare";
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

const key = (p: Piece) => (p.id ? p.id.join("-") : `main:${p.text}`);

/** 互相相似的段落歸成一組；第一段是最先出現的，放在左欄 */
export function groupPairs(pairs: Pair[]): Piece[][] {
  const groups: Piece[][] = [];
  for (const { old, new: fresh } of pairs) {
    const group = groups.find((g) => g.some((p) => key(p) === key(old)));
    if (group) group.push(fresh);
    else groups.push([old, fresh]);
  }
  return groups;
}

type GroupProps = { pieces: Piece[]; dropped: Set<string>; toggle: (p: Piece) => void; asset: Asset };

function Group({ pieces: [first, ...rest], dropped, toggle, asset }: GroupProps) {
  const kept = [first, ...rest].filter((p) => !dropped.has(key(p))).length;
  const cell = (p: Piece, side: "left" | "right", other: string) => {
    const gone = dropped.has(key(p));
    return (
      <div key={key(p)} className={side} data-gone={gone || undefined}>
        <small>{p.file}</small>
        <Passage text={p.text} other={other} side={side} asset={asset} />
        {p.id ? (
          <button className="outlined" disabled={!gone && kept === 1} onClick={() => toggle(p)}>
            {gone ? "留下這段" : "不要這段"}
          </button>
        ) : (
          <small>已在正文裡，不會改動</small>
        )}
      </div>
    );
  };
  return (
    <div className="pair">
      {cell(first, "left", rest[0].text)}
      <div className="stack">{rest.map((p) => cell(p, "right", first.text))}</div>
    </div>
  );
}

type Props = {
  paths: string[];
  /** 首次開啟雜亂資料夾時自動出現 */
  first: boolean;
  asset: Asset;
  close: () => void;
  done: (snap: Snapshot) => void;
};

export function Import({ paths, first, asset, close, done }: Props) {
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
  const groups = useMemo(() => groupPairs(plan?.similar ?? []), [plan]);
  const gone = useMemo(() => new Set(dropped.map((d) => d.join("-"))), [dropped]);
  const toggle = (p: Piece) =>
    setDropped(gone.has(key(p)) ? dropped.filter((d) => d.join("-") !== key(p)) : [...dropped, p.id!]);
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
            <summary>{plan.duplicates.length} 段完全相同，只留左邊那份</summary>
            <div className="rows">
              {plan.duplicates.map((d) => (
                <div key={key(d.new)} className="pair" data-same>
                  <div>
                    <small>{d.old.file}</small>
                    <Passage text={d.old.text} side="left" asset={asset} />
                  </div>
                  <div data-gone>
                    <small>{d.new.file}</small>
                    <Passage text={d.new.text} side="right" asset={asset} />
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}
        {groups.length > 0 && (
          <section>
            <div className="heading">
              <h3>{groups.length} 處內容相似，要留哪些？</h3>
              <button aria-pressed={!dropped.length} onClick={() => setDropped([])}>
                全部保留
              </button>
              <button
                aria-pressed={groups.every(([l, ...r]) => !gone.has(key(l)) && r.every((p) => gone.has(key(p))))}
                onClick={() => setDropped(groups.flatMap(([, ...r]) => r.map((p) => p.id!)))}
              >
                都只留左邊
              </button>
            </div>
            <div className="rows">
              {groups.map((g) => (
                <Group key={key(g[0])} pieces={g} dropped={gone} toggle={toggle} asset={asset} />
              ))}
            </div>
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
