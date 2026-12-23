import { useEffect, useState } from "react";
import { api, type HistoryItem } from "./api";

const time = new Intl.DateTimeFormat("zh-Hant", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** 今年的不寫年份 */
function when(i: HistoryItem) {
  const d = new Date(i.timestamp);
  return (d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}/`) + time.format(d);
}

/** 有命名就用名字，否則時間已經說明一切 */
export const nameOf = (i: HistoryItem) => i.label || when(i);

type Props = {
  /** 磁碟或歷史有變時遞增，觸發重新讀取 */
  revision: number;
  save: (label: string) => Promise<void>;
  rename: (id: string, label: string) => Promise<void>;
  /** 正在對照的版本 */
  open: string | null;
  select: (item: HistoryItem | null) => void;
  fail: (e: unknown) => void;
};

export function History({ revision, save, rename, open, select, fail }: Props) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [label, setLabel] = useState("");

  useEffect(() => {
    let live = true;
    api.history().then((h) => live && setItems(h), fail);
    return () => void (live = false);
  }, [revision]);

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
          placeholder="名稱"
          aria-label="版本名稱"
        />
        <button className="primary">保存</button>
      </form>
      <ol>
        {items.map((i) => (
          <li key={i.id}>
            {open === i.id ? (
              // 打開的這一版直接改名字；留空就回到時間
              <div className="row" aria-current="true">
                <input
                  key={i.label}
                  defaultValue={i.label}
                  placeholder="名稱"
                  aria-label="改這一版的名稱"
                  onBlur={(e) => e.target.value.trim() !== i.label && void rename(i.id, e.target.value.trim())}
                  onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
                />
                <small>{when(i)}</small>
              </div>
            ) : (
            <button
              className="row"
              disabled={!i.restorable}
              onClick={() => select(i)}
            >
              <span data-named={!!i.label || undefined}>{nameOf(i)}</span>
              {(i.label || !i.restorable || i.trigger === "before_outside") && (
                <small>
                  {i.label && when(i)}
                  {!i.label && i.trigger === "before_outside" && "外部修改前"}
                  {!i.restorable && " 已損壞"}
                </small>
              )}
            </button>
            )}
          </li>
        ))}
      </ol>
    </aside>
  );
}
