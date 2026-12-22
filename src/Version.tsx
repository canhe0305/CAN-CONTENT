import { useEffect, useMemo, useState } from "react";
import { api, type HistoryItem, type VersionCompare } from "./api";
import { Names, Rows } from "./Compare";
import { compareDecks } from "./deck";
import { time, title } from "./History";
import type { Asset } from "./render";

type Props = {
  item: HistoryItem;
  revision: number;
  asset: Asset;
  restore: (id: string, mainOnly: boolean) => Promise<void>;
  close: () => void;
  fail: (e: unknown) => void;
};

/** 目前內容與某個歷史版本的左右對照 */
export function Version({ item, revision, asset, restore, close, fail }: Props) {
  const [data, setData] = useState<VersionCompare | null>(null);
  const [tab, setTab] = useState<"main" | "slides">("main");
  const [mainOnly, setMainOnly] = useState(false);

  useEffect(() => {
    let live = true;
    api.historyCompare(item.id).then((d) => {
      if (!live) return;
      setData(d);
      if (!d.main_changed && d.slides_changed) setTab("slides");
    }, fail);
    return () => void (live = false);
  }, [item.id, revision]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [close]);

  const slides = useMemo(() => (data ? compareDecks(data.slides_now ?? "", data.slides_then ?? "") : []), [data]);
  const changed = data && { main: data.main_changed, slides: data.slides_changed };
  const same = changed && !changed.main && !changed.slides;
  return (
    <section className="version" aria-label="版本對照">
      <div className="tools">
        <div className="tabs" role="group" aria-label="對照內容">
          {(["main", "slides"] as const).map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t === "main" ? "正文" : "投影片"}
              {changed && !changed[t] && "（相同）"}
            </button>
          ))}
        </div>
        {changed?.slides && (
          <label>
            <input type="checkbox" checked={mainOnly} onChange={(e) => setMainOnly(e.target.checked)} /> 只還原正文
          </label>
        )}
        <span className="position" />
        <button className="primary" disabled={!data || !!same} onClick={() => void restore(item.id, mainOnly).then(close)}>
          還原到這個版本
        </button>
        <button className="outlined" onClick={close}>
          關閉
        </button>
      </div>
      <div className="compare">
        <Names names={["目前的內容", `${title(item)}，${time.format(new Date(item.timestamp))}`]} />
        {data && <Rows rows={tab === "main" ? data.main : slides} asset={asset} unit={tab === "main" ? "段" : "頁"} />}
      </div>
    </section>
  );
}
