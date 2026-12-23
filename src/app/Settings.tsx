import { useEffect, useState } from "react";
import { api, type AssetInfo } from "../shared/api";

const KEEP = 20;
const GROUPS = [
  { usage: "orphan", name: "沒有用到", hint: "" },
  { usage: "history", name: "舊版本用到", hint: "移走後，還原舊版本會缺圖" },
  { usage: "active", name: "使用中", hint: "" },
] as const;
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** 比對時標出不同的字用什麼顏色；是這台電腦的偏好，不屬於專案 */
const DIFFER = "differ-color";
export function applyDiffer(value = localStorage.getItem(DIFFER)) {
  const { style } = document.documentElement;
  for (const k of ["--differ", "--differ-mine"]) value ? style.setProperty(k, value) : style.removeProperty(k);
}

type Props = {
  revision: number;
  asset: (href: string) => string | null;
  settle: () => Promise<boolean>;
  startImport: () => void;
  /** 有投影片但還沒有正文時才提供 */
  draft: (() => void) | null;
  changed: () => void;
  notify: (message: string) => void;
};

export function Settings({ revision, asset, settle, startImport, draft, changed, notify }: Props) {
  const [assets, setAssets] = useState<AssetInfo[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [count, setCount] = useState(0);
  const [confirming, setConfirming] = useState(false);

  const fail = (e: unknown) => notify(String(e));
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
      notify(`已移到垃圾桶　${n}`);
    } catch (e) {
      fail(e);
    }
    await scan();
  };
  const compact = async () => {
    try {
      notify(`已移除 ${await api.compactHistory(KEEP)} 個版本`);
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
  const [differ, setDiffer] = useState(localStorage.getItem(DIFFER));
  const paintDiffer = (value: string | null) => {
    if (value) localStorage.setItem(DIFFER, value);
    else localStorage.removeItem(DIFFER);
    setDiffer(value);
    applyDiffer(value);
  };
  const old = count - KEEP;

  return (
    <aside className="history settings" aria-label="專案設置">
      <section>
        <button className="outlined" onClick={startImport}>匯入文件</button>
        {draft && <button className="outlined" onClick={draft}>由投影片產生正文</button>}
        <button className="outlined" onClick={() => void scan()}>檢查圖片</button>
        {assets && !assets.length && <p>沒有圖片</p>}
        {assets &&
          GROUPS.map((g) => {
            const list = assets.filter((a) => a.usage === g.usage);
            if (!list.length) return null;
            return (
              <div key={g.usage} className="assets" role="group" aria-label={g.name}>
                <h4>
                  {g.name}　{list.length}　{size(list.reduce((s, a) => s + a.bytes, 0))}
                </h4>
                {g.hint && <p>{g.hint}</p>}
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
            移到垃圾桶　{picked.size}
          </button>
        )}
        {confirming ? (
          <>
            <button className="outlined" onClick={() => void compact()}>永久移除最舊的 {old} 個版本</button>{" "}
            <button onClick={() => setConfirming(false)}>取消</button>
          </>
        ) : (
          <button className="outlined" disabled={old <= 0} onClick={() => setConfirming(true)}>壓縮舊版本</button>
        )}
        <div className="differ">
          <label>
            <input type="color" value={differ ?? "#ab473c"} onChange={(e) => paintDiffer(e.target.value)} />
            比對時不同的字
          </label>
          {differ && <button onClick={() => paintDiffer(null)}>原色</button>}
        </div>
      </section>
    </aside>
  );
}
