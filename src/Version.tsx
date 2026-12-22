import { useEffect, useMemo, useState } from "react";
import { api, type Comparison, type HistoryItem, type VersionCompare } from "./api";
import { arrange, compose, NO_CHOICE } from "./arrange";
import { Panes } from "./Compare";
import { compareDecks } from "./deck";
import { time, title } from "./History";
import type { Asset } from "./render";

type Props = {
  item: HistoryItem;
  revision: number;
  /** 編輯器裡目前的正文 */
  text: () => string;
  asset: Asset;
  restore: (id: string, mainOnly: boolean) => Promise<void>;
  /** 把合併結果寫進正文；base 是對照時的正文 */
  apply: (next: string, base: string) => Promise<void>;
  close: () => void;
  fail: (e: unknown) => void;
};

const MODE = { all: false, inline: true };

/** 目前內容與某個歷史版本的左右對照 */
export function Version({ item, revision, text, asset, restore, apply, close, fail }: Props) {
  const [data, setData] = useState<(VersionCompare & { base: string; main: Comparison }) | null>(null);
  const [tab, setTab] = useState<"main" | "slides">("main");
  const [mainOnly, setMainOnly] = useState(false);
  const [choice, setChoice] = useState(NO_CHOICE);

  useEffect(() => {
    let live = true;
    void (async () => {
      const base = text();
      const d = await api.historyCompare(item.id);
      const main = await api.compare(base, d.main_then);
      if (!live) return;
      setData({ ...d, base, main });
      if (!d.main_changed && d.slides_changed) setTab("slides");
    })().catch(fail);
    return () => void (live = false);
  }, [item.id, revision]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [close]);

  const slides = useMemo(() => data && compareDecks(data.slides_now ?? "", data.slides_then ?? ""), [data]);
  const next = useMemo(() => data && compose(data.base, data.main, arrange(data.main, choice, MODE)), [data, choice]);
  const edited = !!data && next !== data.base;
  const changed = data && { main: data.main_changed, slides: data.slides_changed };
  const same = changed && !changed.main && !changed.slides;
  const names: [string, string] = [edited && tab === "main" ? "正文（套用後的樣子）" : "目前的內容", `${title(item)}，${time.format(new Date(item.timestamp))}`];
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
        <span className="position" />
        {edited ? (
          <>
            <button onClick={() => setChoice(NO_CHOICE)}>重新選擇</button>
            <button className="primary" onClick={() => void apply(next!, data.base).then(() => setChoice(NO_CHOICE), fail)}>
              套用到正文
            </button>
          </>
        ) : (
          <>
            {changed?.slides && (
              <label>
                <input type="checkbox" checked={mainOnly} onChange={(e) => setMainOnly(e.target.checked)} /> 只還原正文
              </label>
            )}
            <button className="outlined" disabled={!data || !!same} onClick={() => void restore(item.id, mainOnly).then(close)}>
              整份還原到這個版本
            </button>
          </>
        )}
        <button onClick={close}>關閉</button>
      </div>
      {data &&
        (tab === "main" ? (
          <Panes data={data.main} names={names} asset={asset} edit={{ choice, set: setChoice, ...MODE }} />
        ) : (
          <Panes key="slides" data={slides!} names={names} asset={asset} plain />
        ))}
    </section>
  );
}
