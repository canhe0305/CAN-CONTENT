import { useEffect, useState } from "react";
import { api, type DiffLine, type HistoryDiff, type HistoryItem } from "./api";

const time = new Intl.DateTimeFormat("zh-Hant", { dateStyle: "medium", timeStyle: "short" });

function title(i: HistoryItem) {
  if (i.label) return i.label;
  if (i.trigger.startsWith("rollback_to:")) return "還原後的版本";
  if (i.trigger === "before_rollback") return "還原前自動保存";
  if (i.trigger === "import_merge") return "匯入合併";
  return "快照";
}

function Diff({ name, lines }: { name: string; lines: DiffLine[] }) {
  if (!lines.length) return null;
  return (
    <figure className="diff">
      <figcaption>{name}</figcaption>
      <pre>
        {lines.map((l, i) => (
          <div key={i} className={{ "+": "add", "-": "del", "@": "sep", " ": "" }[l.tag]}>
            {l.tag === "@" ? "⋯" : `${l.tag} ${l.text}`}
          </div>
        ))}
      </pre>
    </figure>
  );
}

type Props = {
  /** 磁碟或歷史有變時遞增，觸發重新讀取 */
  revision: number;
  save: (label: string) => Promise<void>;
  restore: (id: string, mainOnly: boolean) => Promise<void>;
  fail: (e: unknown) => void;
};

export function History({ revision, save, restore, fail }: Props) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [filter, setFilter] = useState<"all" | "main" | "milestone">("all");
  const [label, setLabel] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [diff, setDiff] = useState<HistoryDiff | null>(null);
  const [mainOnly, setMainOnly] = useState(false);

  useEffect(() => {
    let live = true;
    api.history().then((h) => live && setItems(h), fail);
    return () => void (live = false);
  }, [revision]);

  useEffect(() => {
    let live = true;
    setDiff(null);
    if (open) api.historyDiff(open).then((d) => live && setDiff(d), fail);
    return () => void (live = false);
  }, [open, revision]);

  const shown = items.filter(
    (i) => filter === "all" || (filter === "main" ? i.main_changed : i.label !== ""),
  );
  const same = diff && !diff.main.length && !diff.slides.length;

  return (
    <aside className="history" aria-label="版本歷史">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(label).then(() => setLabel(""));
        }}
      >
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="版本名稱（可留空）"
          aria-label="版本名稱"
        />
        <button className="primary">保存快照</button>
      </form>
      <div className="filters" role="group" aria-label="篩選">
        {([["all", "全部"], ["main", "正文"], ["milestone", "里程碑"]] as const).map(([k, name]) => (
          <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {name}
          </button>
        ))}
      </div>
      {!shown.length && <p className="empty">{items.length ? "沒有符合的版本" : "還沒有快照"}</p>}
      <ol>
        {shown.map((i) => (
          <li key={i.id}>
            <button
              className="row"
              aria-expanded={open === i.id}
              disabled={!i.restorable}
              onClick={() => setOpen(open === i.id ? null : i.id)}
            >
              <span>{title(i)}</span>
              <small>
                {time.format(new Date(i.timestamp))}
                {!i.restorable && "，校驗未通過，無法還原"}
              </small>
            </button>
            {open === i.id && diff && (
              <div className="detail">
                {same ? (
                  <p className="empty">與目前內容相同</p>
                ) : (
                  <>
                    <p className="empty">還原後會發生的改動</p>
                    <Diff name="main.md" lines={diff.main} />
                    {!mainOnly && <Diff name="slides.json" lines={diff.slides} />}
                    {diff.slides.length > 0 && (
                      <label>
                        <input
                          type="checkbox"
                          checked={mainOnly}
                          onChange={(e) => setMainOnly(e.target.checked)}
                        />
                        僅還原 main.md，保留目前的 slides.json
                      </label>
                    )}
                    <button onClick={() => void restore(i.id, mainOnly).then(() => setOpen(null))}>
                      還原到這個版本
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
    </aside>
  );
}
