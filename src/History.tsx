import { useEffect, useState } from "react";
import { api, type HistoryItem } from "./api";

export const time = new Intl.DateTimeFormat("zh-Hant", { dateStyle: "medium", timeStyle: "short" });

export function title(i: HistoryItem) {
  if (i.label) return i.label;
  if (i.trigger.startsWith("rollback_to:")) return "還原後的版本";
  if (i.trigger === "before_rollback") return "還原前自動保存";
  if (i.trigger === "before_import") return "匯入前自動保存";
  if (i.trigger === "before_merge") return "套用對照前自動保存";
  if (i.trigger === "import_merge") return "匯入合併";
  return "快照";
}

type Props = {
  /** 磁碟或歷史有變時遞增，觸發重新讀取 */
  revision: number;
  save: (label: string) => Promise<void>;
  /** 正在對照的版本 */
  open: string | null;
  select: (item: HistoryItem | null) => void;
  fail: (e: unknown) => void;
};

export function History({ revision, save, open, select, fail }: Props) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [filter, setFilter] = useState<"all" | "main" | "milestone">("all");
  const [label, setLabel] = useState("");

  useEffect(() => {
    let live = true;
    api.history().then((h) => live && setItems(h), fail);
    return () => void (live = false);
  }, [revision]);

  const shown = items.filter(
    (i) => filter === "all" || (filter === "main" ? i.main_changed : i.label !== ""),
  );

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
              aria-pressed={open === i.id}
              disabled={!i.restorable}
              onClick={() => select(open === i.id ? null : i)}
            >
              <span>{title(i)}</span>
              <small>
                {time.format(new Date(i.timestamp))}
                {!i.restorable && "，校驗未通過，無法還原"}
              </small>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
