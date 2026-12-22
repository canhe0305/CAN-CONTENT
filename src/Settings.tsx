import { useEffect, useState } from "react";
import { api, type AssetInfo } from "./api";

const KEEP = 20;
const GROUPS = [
  { usage: "orphan", name: "沒有用到", hint: "正文、投影片和歷史版本都沒有提到。" },
  { usage: "history", name: "只有歷史版本用到", hint: "移走之後，還原到那些版本會缺圖。" },
  { usage: "active", name: "使用中", hint: "" },
] as const;
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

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
    api.history().then((h) => setCount(h.length), fail);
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
      notify(`已將 ${n} 個檔案移到垃圾桶`);
    } catch (e) {
      fail(e);
    }
    await scan();
  };
  const compact = async () => {
    try {
      notify(`已移除 ${await api.compactHistory(KEEP)} 個較舊的快照`);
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
    <aside className="history settings" aria-label="專案設置">
      <section>
        <h3>匯入文件</h3>
        <p>把 Word、PowerPoint、PDF 整理進這個專案。</p>
        <button className="outlined" onClick={startImport}>選擇文件</button>
      </section>
      {draft && (
        <section>
          <h3>由投影片產生正文</h3>
          <p>把每一頁的標題和內容寫成 main.md 草稿，投影片不變。</p>
          <button className="outlined" onClick={draft}>產生正文草稿</button>
        </section>
      )}
      <section>
        <h3>資產體檢</h3>
        <p>檢查 _assets 裡哪些圖片已經沒有用到。</p>
        <button className="outlined" onClick={() => void scan()}>{assets ? "重新檢查" : "開始檢查"}</button>
        {assets && !assets.length && <p>_assets 裡沒有檔案。</p>}
        {assets &&
          GROUPS.map((g) => {
            const list = assets.filter((a) => a.usage === g.usage);
            if (!list.length) return null;
            return (
              <div key={g.usage} className="assets" role="group" aria-label={g.name}>
                <h4>
                  {g.name}，{list.length} 個，{size(list.reduce((s, a) => s + a.bytes, 0))}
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
            將 {picked.size} 個檔案移到垃圾桶
          </button>
        )}
      </section>
      <section>
        <h3>壓縮版本歷史</h3>
        <p>
          {old > 0
            ? `目前有 ${count} 個快照。壓縮後只留最近 ${KEEP} 個，較舊的 ${old} 個無法再還原。`
            : `目前有 ${count} 個快照，超過 ${KEEP} 個時才需要壓縮。`}
        </p>
        {confirming ? (
          <>
            <button className="outlined" onClick={() => void compact()}>永久移除 {old} 個快照</button>{" "}
            <button onClick={() => setConfirming(false)}>取消</button>
          </>
        ) : (
          <button className="outlined" disabled={old <= 0} onClick={() => setConfirming(true)}>壓縮</button>
        )}
      </section>
    </aside>
  );
}
