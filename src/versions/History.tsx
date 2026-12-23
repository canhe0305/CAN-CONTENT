import { useEffect, useState } from "react";
import { api, type HistoryItem } from "../shared/api";
import { language, say } from "../shared/language";

const time = {
  zh: new Intl.DateTimeFormat("zh-Hant", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  en: new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  /** 今年以前的 */
  past: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
};

/** 今年的不寫年份 */
function when(i: HistoryItem) {
  const d = new Date(i.timestamp);
  const old = d.getFullYear() !== new Date().getFullYear();
  if (language() !== "zh") return (old ? time.past : time.en).format(d);
  return (old ? `${d.getFullYear()}/` : "") + time.zh.format(d);
}

/** 有命名就用名字，否則時間已經說明一切 */
export const nameOf = (i: HistoryItem) => i.label || when(i);

type Props = {
  /** 磁碟或歷史有變時遞增，觸發重新讀取 */
  revision: number;
  save: (label: string) => Promise<void>;
  select: (item: HistoryItem) => void;
  fail: (e: unknown) => void;
};

function useHistory(revision: number, fail: (e: unknown) => void) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  useEffect(() => {
    let live = true;
    api.history().then((h) => live && setItems(h), fail);
    return () => void (live = false);
  }, [revision]);
  return items;
}

/** 正文右邊：先是每一版，點一版就在同一個位置換成那一版 */
export function History({ revision, save, select, fail }: Props) {
  const items = useHistory(revision, fail);
  const [label, setLabel] = useState("");
  return (
    <aside className="history" aria-label={say.versions}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(label).then(() => setLabel(""));
        }}
      >
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={say.name} aria-label={say.versionName} />
        <button className="primary">{say.save}</button>
      </form>
      <ol>
        {items.map((i) => (
          <li key={i.id}>
            <button className="row" disabled={!i.restorable} onClick={() => select(i)}>
              <span data-named={!!i.label || undefined}>{nameOf(i)}</span>
              {(i.label || !i.restorable || i.trigger === "before_outside") && (
                <small>
                  {i.label && when(i)}
                  {!i.label && i.trigger === "before_outside" && say.beforeOutside}
                  {!i.restorable && say.damaged}
                </small>
              )}
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}

/** 正在對照的這一版：回清單、直接改名字、換前後一版。留空的名字就回到時間 */
export function Version({ id, revision, rename, select, back, done, fail }: Pick<Props, "revision" | "select" | "fail"> & { id: string; rename: (id: string, label: string) => Promise<void>; back: () => void; /** 改完名字接著寫 */ done: () => void }) {
  const items = useHistory(revision, fail);
  const at = items.findIndex((i) => i.id === id);
  const item = items[at];
  const near = (step: 1 | -1) => {
    let k = at + step;
    while (items[k] && !items[k].restorable) k += step;
    return at < 0 ? undefined : items[k];
  };
  const [newer, older] = [near(-1), near(1)];
  return (
    <>
      <button className="back" aria-label={say.allVersions} title={say.allVersions} onClick={back}>‹</button>
      <input
        key={`${id}:${item?.label}`}
        defaultValue={item?.label}
        placeholder={item ? when(item) : ""}
        title={item && when(item)}
        aria-label={say.renameVersion}
        onBlur={(e) => item && e.target.value.trim() !== item.label && void rename(id, e.target.value.trim())}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") (e.preventDefault(), (e.currentTarget.value = item?.label ?? ""));
          if (e.key === "Enter" || e.key === "Escape") (e.preventDefault(), e.currentTarget.blur(), done());
        }}
      />
      <button aria-label={say.newer} title={say.newer} disabled={!newer} onClick={() => select(newer!)}>↑</button>
      <button aria-label={say.older} title={say.older} disabled={!older} onClick={() => select(older!)}>↓</button>
    </>
  );
}
