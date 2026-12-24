import { useEffect, useMemo, useState } from "react";
import { api, type HistoryItem } from "../shared/api";
import { language, say } from "../shared/language";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const days = {
  zh: new Intl.DateTimeFormat("zh-Hant", { month: "long", day: "numeric" }),
  en: new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }),
  /** 今年以前的 */
  zhPast: new Intl.DateTimeFormat("zh-Hant", { year: "numeric", month: "long", day: "numeric" }),
  enPast: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" }),
};

/** 今天、昨天，再早的寫日期；今年的不寫年份 */
export function dayName(time: number | string, now = new Date()) {
  const d = new Date(time);
  const back = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).toDateString();
  if (d.toDateString() === back(0)) return say.today;
  if (d.toDateString() === back(1)) return say.yesterday;
  const past = d.getFullYear() !== now.getFullYear();
  return (language() === "zh" ? (past ? days.zhPast : days.zh) : past ? days.enPast : days.en).format(d);
}
const timeOf = (i: HistoryItem) => clock.format(new Date(i.timestamp));

const WHY: Record<string, "beforeDelete" | "beforeImport" | "afterImport" | "beforeOutside" | "beforeRestore"> = {
  before_delete: "beforeDelete",
  before_import: "beforeImport",
  import_merge: "afterImport",
  before_outside: "beforeOutside",
  before_rollback: "beforeRestore",
};
/** 有名字的用名字，其餘說明那是什麼時候的樣子 */
const about = (i: HistoryItem) => i.label || (i.trigger.startsWith("rollback_to:") ? say.afterRestore : WHY[i.trigger] ? say[WHY[i.trigger]] : "");
export const nameOf = (i: HistoryItem) => i.label || `${dayName(i.timestamp)} ${timeOf(i)}`;

function useHistory(revision: number, fail: (e: unknown) => void) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  useEffect(() => {
    let live = true;
    // 空白文件匯入前的那一筆什麼都沒有，不必列出來
    api.history().then((h) => live && setItems(h.filter((i) => i.label || i.main_changed || i.slides_changed)), fail);
    return () => void (live = false);
  }, [revision]);
  return items;
}

type Props = {
  /** 磁碟或歷史有變時遞增，觸發重新讀取 */
  revision: number;
  select: (item: HistoryItem) => void;
  fail: (e: unknown) => void;
};

/** 正文右邊：以前的每一刻，依日子排。點一個就在同一個位置換成那時的樣子 */
export function History({ revision, select, shut, fail }: Props & { shut: () => void }) {
  const items = useHistory(revision, fail);
  const groups = useMemo(() => {
    const by = new Map<string, HistoryItem[]>();
    for (const i of items) {
      const day = new Date(i.timestamp).toDateString();
      by.set(day, [...(by.get(day) ?? []), i]);
    }
    return [...by];
  }, [items]);
  return (
    <aside className="history" aria-label={say.goBack}>
      <div className="page-name">
        <b>{say.goBack}</b>
        <span />
        <button aria-label={say.close} onClick={shut}>✕</button>
      </div>
      <div className="moments">
        {groups.map(([day, all]) => (
          <section key={day} aria-label={dayName(all[0].timestamp)}>
            <h4>{dayName(all[0].timestamp)}</h4>
            <ol>
              {all.map((i) => (
                <li key={i.id}>
                  <button className="row" disabled={!i.restorable} onClick={() => select(i)}>
                    <time>{timeOf(i)}</time>
                    <span data-named={!!i.label || undefined}>{about(i)}{!i.restorable && say.damaged}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </aside>
  );
}

/** 正在對照的那一刻：回清單、換前後一個 */
export function Moment({ id, revision, select, back, fail }: Props & { id: string; back: () => void }) {
  const items = useHistory(revision, fail);
  const at = items.findIndex((i) => i.id === id);
  const near = (step: 1 | -1) => {
    let k = at + step;
    while (items[k] && !items[k].restorable) k += step;
    return at < 0 ? undefined : items[k];
  };
  const [newer, older] = [near(-1), near(1)];
  return (
    <>
      <button className="back" aria-label={say.allMoments} title={say.allMoments} onClick={back}>‹</button>
      <b title={items[at] && `${dayName(items[at].timestamp)} ${timeOf(items[at])}`}>{items[at] && nameOf(items[at])}</b>
      <button aria-label={say.newer} title={say.newer} disabled={!newer} onClick={() => select(newer!)}>↑</button>
      <button aria-label={say.older} title={say.older} disabled={!older} onClick={() => select(older!)}>↓</button>
    </>
  );
}
