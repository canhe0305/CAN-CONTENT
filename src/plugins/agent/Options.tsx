import { useEffect, useState } from "react";
import { api, type Maker } from "../../shared/api";
import { choice, MAKERS } from "./tidyImport";
import { say } from "./words";

/** 正在存的金鑰：存到一半關掉插件又打開，等它存完再問有沒有 */
let giving: Promise<unknown> = Promise.resolve();

/** 打開後選哪一家、填金鑰、選模型 */
export function Options() {
  const [now, setNow] = useState(choice.read);
  const [ready, setReady] = useState<boolean | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  const put = (part: Partial<typeof now>) => (choice.write(part), setNow(choice.read()));
  const { maker } = now;

  /** 列出來了；還沒選過，或選過的已經不在，就用最合適的 */
  const offer = (list: string[], of: Maker) => {
    setModels(list);
    if (!list.length) return setWrong(say.noModels);
    const { models } = choice.read();
    if (!list.includes(models[of] ?? "")) put({ models: { ...models, [of]: list[0] } });
  };
  useEffect(() => {
    let here = true;
    setReady(null);
    setModels([]);
    setWrong("");
    void (async () => {
      try {
        await giving;
        const has = await api.agentReady(maker);
        if (!here) return;
        setReady(has);
        if (!has) return;
        const list = await api.agentModels(maker);
        if (here) offer(list, maker);
      } catch (e) {
        if (here) setWrong(String(e));
      }
    })();
    return () => void (here = false);
  }, [maker]);

  const give = async (field: HTMLInputElement) => {
    const key = field.value.trim();
    if (!key || busy) return;
    setBusy(true);
    setWrong("");
    try {
      const asked = api.agentKey(maker, key);
      giving = asked.catch(() => {});
      const list = await asked;
      field.value = "";
      setReady(true);
      offer(list, maker);
    } catch (e) {
      setWrong(String(e));
    }
    setBusy(false);
  };
  const forget = async () => {
    try {
      await api.agentKey(maker, "");
      const { [maker]: _, ...rest } = choice.read().models;
      put({ models: rest });
      setReady(false);
      setModels([]);
      setWrong("");
    } catch (e) {
      setWrong(String(e));
    }
  };

  return (
    <>
      <div className="choices" role="group" aria-label={say.name}>
        {(Object.keys(MAKERS) as Maker[]).map((m) => (
          <button key={m} aria-pressed={maker === m} disabled={busy} onClick={() => put({ maker: m })}>{MAKERS[m]}</button>
        ))}
      </div>
      {ready === false && (
        <input
          key={maker} type="password" autoComplete="off" spellCheck={false} placeholder={say.apiKey} aria-label={say.apiKey} readOnly={busy}
          onKeyDown={(e) => e.key === "Enter" && void give(e.currentTarget)}
          onBlur={(e) => void give(e.currentTarget)}
        />
      )}
      {ready && models.length > 0 && (
        <select aria-label={say.model} value={now.models[maker] ?? models[0]} onChange={(e) => put({ models: { ...now.models, [maker]: e.target.value } })}>
          {models.map((m) => <option key={m}>{m}</option>)}
        </select>
      )}
      {ready && maker !== "ollama" && <button onClick={() => void forget()}>{say.forgetKey}</button>}
      {wrong ? <p role="alert">{wrong}</p> : <p>{maker === "ollama" ? say.staysHere : say.goesTo(MAKERS[maker])}</p>}
    </>
  );
}
