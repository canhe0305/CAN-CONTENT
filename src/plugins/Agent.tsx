import { useEffect, useState } from "react";
import { api, type Maker } from "../shared/api";
import { say } from "../shared/language";
import { agent, keep, MAKERS } from "./tidyImport";

export function AgentSettings() {
  const [now, setNow] = useState(agent);
  const [ready, setReady] = useState<boolean | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  const put = (next: typeof now) => (keep(next), setNow(next));
  const { on, maker } = now;

  /** 列出來了；還沒選過，或選過的已經不在，就用最合適的 */
  const offer = (list: string[], of: Maker) => {
    setModels(list);
    if (!list.length) return setWrong(say.noModels);
    const kept = agent();
    if (!list.includes(kept.models[of] ?? "")) put({ ...kept, models: { ...kept.models, [of]: list[0] } });
  };
  useEffect(() => {
    if (!on) return;
    let here = true;
    setReady(null);
    setModels([]);
    setWrong("");
    void (async () => {
      try {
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
  }, [on, maker]);

  const give = async (field: HTMLInputElement) => {
    const key = field.value.trim();
    if (!key || busy) return;
    setBusy(true);
    setWrong("");
    try {
      const list = await api.agentKey(maker, key);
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
      const { [maker]: _, ...rest } = agent().models;
      put({ ...agent(), models: rest });
      setReady(false);
      setModels([]);
      setWrong("");
    } catch (e) {
      setWrong(String(e));
    }
  };

  return (
    <div className="plugins" role="group" aria-label={say.plugins}>
      <h4>{say.plugins}</h4>
      <button className="plugin" role="switch" aria-checked={on} onClick={() => put({ ...now, on: !on })}>
        <span>{say.agentName}</span>
        <i />
      </button>
      {on && (
        <>
          <div className="languages" role="group" aria-label={say.agentName}>
            {(Object.keys(MAKERS) as Maker[]).map((m) => (
              <button key={m} aria-pressed={maker === m} disabled={busy} onClick={() => put({ ...now, maker: m })}>{MAKERS[m]}</button>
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
            <select aria-label={say.model} value={now.models[maker] ?? models[0]} onChange={(e) => put({ ...now, models: { ...now.models, [maker]: e.target.value } })}>
              {models.map((m) => <option key={m}>{m}</option>)}
            </select>
          )}
          {ready && maker !== "ollama" && <button className="forget" onClick={() => void forget()}>{say.forgetKey}</button>}
          {wrong ? <p role="alert">{wrong}</p> : <p>{maker === "ollama" ? say.staysHere : say.goesTo(MAKERS[maker])}</p>}
        </>
      )}
    </div>
  );
}
