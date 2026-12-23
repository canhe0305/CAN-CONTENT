import { useEffect, useRef, useState } from "react";
import { api, type AssetInfo } from "../shared/api";
import { choose, language, NAMES, say, useLanguage, type Language } from "../shared/language";

const KEEP = 20;
const GROUPS = [
  { usage: "orphan", name: "orphan", hint: null },
  { usage: "history", name: "usedBefore", hint: "usedBeforeHint" },
  { usage: "active", name: "inUse", hint: null },
] as const;
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** 比對時標出不同的字用什麼顏色；是這台電腦的偏好，不屬於專案 */
const DIFFER = "differ-color";
export function applyDiffer(value = localStorage.getItem(DIFFER)) {
  const { style } = document.documentElement;
  for (const k of ["--differ", "--differ-mine"]) value ? style.setProperty(k, value) : style.removeProperty(k);
}

type Tools = {
  revision: number;
  asset: (href: string) => string | null;
  settle: () => Promise<boolean>;
  startImport: () => void;
  /** 有投影片但還沒有正文時才提供 */
  draft: (() => void) | null;
  changed: () => void;
  notify: (message: string) => void;
};

/** 從選單列打開，在哪裡叫出來都一樣：整個軟件的偏好；開著文件時，下面多出這份文件的整理 */
export function Settings({ tools, close, fail }: { tools: Tools | null; close: () => void; fail: (e: unknown) => void }) {
  useLanguage();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current!.showModal(), []);
  const [differ, setDiffer] = useState(localStorage.getItem(DIFFER));
  const paintDiffer = (value: string | null) => {
    if (value) localStorage.setItem(DIFFER, value);
    else localStorage.removeItem(DIFFER);
    setDiffer(value);
    applyDiffer(value);
  };
  return (
    <dialog ref={box} className="settings" aria-label={say.settings} onClose={close} onPointerDown={(e) => e.target === box.current && box.current.close()}>
      <section>
        <div className="languages" role="radiogroup" aria-label={say.language}>
          {(Object.keys(NAMES) as Language[]).map((l) => (
            <button key={l} role="radio" aria-checked={language() === l} lang={l === "zh" ? "zh-Hant" : "en"} onClick={() => (choose(l), void api.language(l).catch(fail))}>
              {NAMES[l]}
            </button>
          ))}
        </div>
        <div className="differ">
          <label>
            <input type="color" value={differ ?? "#ab473c"} onChange={(e) => paintDiffer(e.target.value)} />
            {say.differing}
          </label>
          {differ && <button onClick={() => paintDiffer(null)}>{say.originalColor}</button>}
        </div>
        {tools && <Upkeep {...tools} close={() => box.current!.close()} fail={fail} />}
      </section>
    </dialog>
  );
}

function Upkeep({ revision, asset, settle, startImport, draft, changed, notify, close, fail }: Tools & { close: () => void; fail: (e: unknown) => void }) {
  const [assets, setAssets] = useState<AssetInfo[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [count, setCount] = useState(0);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    api.history().then((h) => setCount(h.filter((i, n) => n < KEEP || !i.label).length), fail);
    setConfirming(false);
  }, [revision]);

  const scan = async () => {
    if (!(await settle())) return;
    try {
      const found = await api.auditAssets();
      setAssets(found);
      setPicked(new Set(found.filter((a) => a.usage === "orphan").map((a) => a.path)));
    } catch (e) {
      fail(e);
    }
  };
  const discard = async () => {
    if (!(await settle())) return;
    try {
      const n = await api.discardAssets([...picked]);
      notify(say.trashed(n));
    } catch (e) {
      fail(e);
    }
    await scan();
  };
  const compact = async () => {
    try {
      notify(say.compacted(await api.compactHistory(KEEP)));
      changed();
    } catch (e) {
      fail(e);
    }
  };
  const toggle = (path: string) => {
    const next = new Set(picked);
    if (!next.delete(path)) next.add(path);
    setPicked(next);
  };
  const old = count - KEEP;

  return (
    <div className="upkeep" role="group" aria-label={say.documentSettings}>
        <button className="outlined" onClick={() => (close(), startImport())}>{say.importFiles}</button>
        {draft && <button className="outlined" onClick={() => (close(), draft())}>{say.draftFromSlides}</button>}
        <button className="outlined" onClick={() => void scan()}>{say.checkImages}</button>
        {assets && !assets.length && <p>{say.noImages}</p>}
        {assets &&
          GROUPS.map((g) => {
            const list = assets.filter((a) => a.usage === g.usage);
            if (!list.length) return null;
            return (
              <div key={g.usage} className="assets" role="group" aria-label={say[g.name]}>
                <h4>
                  {say[g.name]}　{list.length}　{size(list.reduce((s, a) => s + a.bytes, 0))}
                </h4>
                {g.hint && <p>{say[g.hint]}</p>}
                {g.usage !== "active" &&
                  list.map((a) => (
                    <label key={a.path} title={a.path}>
                      <input type="checkbox" checked={picked.has(a.path)} onChange={() => toggle(a.path)} />
                      <img src={asset(encodeURI(a.path)) ?? undefined} alt="" />
                      <span>{a.path.replace("_assets/", "")}</span>
                    </label>
                  ))}
              </div>
            );
          })}
        {assets?.some((a) => a.usage !== "active") && (
          <button className="outlined" disabled={!picked.size} onClick={() => void discard()}>
            {say.toTrash}　{picked.size}
          </button>
        )}
        {confirming ? (
          <>
            <button className="outlined" onClick={() => void compact()}>{say.compactNow(old)}</button>{" "}
            <button onClick={() => setConfirming(false)}>{say.cancel}</button>
          </>
        ) : (
          <button className="outlined" disabled={old <= 0} onClick={() => setConfirming(true)}>{say.compact}</button>
        )}
    </div>
  );
}
