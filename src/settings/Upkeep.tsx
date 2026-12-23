import { useEffect, useState } from "react";
import { api, type AssetInfo } from "../shared/api";
import { say } from "../shared/language";
import type { OpenDocument, SectionProps } from "./section";

const KEEP = 20;
const GROUPS = [
  { usage: "orphan", name: "orphan", hint: null },
  { usage: "history", name: "usedBefore", hint: "usedBeforeHint" },
  { usage: "active", name: "inUse", hint: null },
] as const;
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** 這份文件的整理；沒有開著文件就沒有這一段 */
export const Upkeep = ({ tools, ...rest }: SectionProps) => tools && <Tidying {...tools} {...rest} />;

function Tidying({ revision, asset, settle, startImport, draft, changed, notify, close, fail }: OpenDocument & Omit<SectionProps, "tools">) {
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
                      <img loading="lazy" src={asset(encodeURI(a.path)) ?? undefined} alt="" />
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
            <button autoFocus onClick={() => setConfirming(false)}>{say.cancel}</button>
          </>
        ) : (
          <button className="outlined" disabled={old <= 0} onClick={() => setConfirming(true)}>{say.compact}</button>
        )}
    </div>
  );
}
