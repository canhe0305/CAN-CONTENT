import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type Maker } from "../../shared/api";
import { Pick, Setting } from "../../shared/Setting";
import { choice, linkOf, MAKERS } from "./tidyImport";
import { say } from "./words";

/** 正在存的金鑰：存到一半就按測試、或關掉又打開，等它存完再說 */
let giving: Promise<unknown> = Promise.resolve();
/** 這次打開 App 之後拿到的清單，用網址認 */
const lists = new Map<string, string[]>();

/** 文字會去哪裡：這台電腦上的回傳空的 */
function away(url: string) {
  try {
    const { hostname, host } = new URL(/:\/\//.test(url) ? url : `https://${url}`);
    return /^(localhost|127\.[\d.]+|\[::1\])$/.test(hostname) ? "" : host;
  } catch {
    return url;
  }
}

/** 服務、網址、金鑰、模型。填了就記住；只有按下按鈕才連出去 */
export function Options() {
  const [now, setNow] = useState(choice.read);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<{ text: string; wrong: boolean } | null>(null);
  const { maker } = now;
  const link = linkOf(now);
  const usual = MAKERS[maker].url;
  const list = lists.get(maker + link.url) ?? [];

  /** 改了任何一格，還沒回來的答案就不算 */
  const round = useRef(0);
  const put = (part: Partial<typeof now>) => {
    round.current++;
    setBusy(false);
    setTold(null);
    choice.write(part);
    setNow(choice.read());
  };
  const setUrl = (url: string | undefined) => put({ urls: { ...now.urls, [maker]: url } });
  const setModel = (model: string) => put({ models: { ...choice.read().models, [maker]: model } });
  const wrong = (e: unknown) => setTold({ text: String(e), wrong: true });

  useEffect(() => {
    let here = true;
    setReady(false);
    void giving.then(() => api.agentReady(maker)).then((has) => here && setReady(has), (e) => here && wrong(e));
    return () => void (here = false);
  }, [maker]);

  /** 打到一半的金鑰，離開這一格、換一家或關掉設置都先存好 */
  const typed = useRef("");
  const field = useRef<HTMLInputElement>(null);
  const keep = async () => {
    const key = typed.current.trim();
    if (!key) return void (await giving);
    typed.current = "";
    if (field.current) field.current.value = "";
    const saved = api.agentKey(maker, key);
    giving = saved.catch(() => {});
    await saved;
    setReady(true);
    setTold(null);
  };
  useLayoutEffect(() => () => void keep().catch(() => {}), [maker]);

  const ask = async (test: boolean) => {
    if (busy) return;
    const mine = ++round.current;
    const live = () => mine === round.current;
    setBusy(true);
    setTold(null);
    try {
      await keep();
      let { model } = link;
      if (!test || !model) {
        const found = await api.agentModels(link);
        lists.set(maker + link.url, found);
        if (!live()) return;
        if (!model && found.length) {
          model = found[0];
          choice.write({ models: { ...choice.read().models, [maker]: model } });
          setNow(choice.read());
        }
        if (!found.length) return wrong(say.noModels);
      }
      if (test) {
        const ms = await api.agentTest({ ...link, model });
        if (live()) setTold({ text: say.works(model, (ms / 1000).toFixed(1)), wrong: false });
      }
    } catch (e) {
      if (live()) wrong(e);
    } finally {
      if (live()) setBusy(false);
    }
  };
  useEffect(() => () => void round.current++, []);

  const forget = async () => {
    try {
      await api.agentKey(maker, "");
      setReady(false);
      setTold(null);
      field.current?.focus();
    } catch (e) {
      wrong(e);
    }
  };

  const to = away(link.url);
  return (
    <>
      <Setting name={say.provider}>
        <Pick name={say.provider} value={maker} options={(Object.keys(MAKERS) as Maker[]).map((m) => [m, MAKERS[m].name || say.custom])} onChange={(m) => put({ maker: m as Maker })} />
      </Setting>
      <Setting name={say.url}>
        <input type="text" inputMode="url" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label={say.url} placeholder={usual || "https://…/v1"} value={link.url} onChange={(e) => setUrl(e.target.value)} />
        {usual && link.url !== usual && <button onClick={() => setUrl(undefined)}>{say.usual}</button>}
      </Setting>
      <Setting name={say.apiKey}>
        <input
          key={maker} ref={field} type="password" autoComplete="off" spellCheck={false} aria-label={say.apiKey}
          placeholder={ready ? say.keyKept : maker === "ollama" || maker === "custom" ? say.keyOptional : ""}
          onChange={(e) => (typed.current = e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void keep().catch(wrong)}
          onBlur={() => void keep().catch(wrong)}
        />
        {ready && <button onClick={() => void forget()}>{say.forgetKey}</button>}
      </Setting>
      <Setting name={say.model}>
        <span className={list.length ? "combo" : undefined}>
          <input type="text" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label={say.model} value={link.model} onChange={(e) => setModel(e.target.value)} />
          {list.length > 0 && (
            <Pick name={say.models} value={list.includes(link.model) ? link.model : ""} options={[...(list.includes(link.model) ? [] : [["", ""] as const]), ...list.map((m) => [m, m] as const)]} onChange={(m) => m && setModel(m)} />
          )}
        </span>
        <button disabled={busy || !link.url} onClick={() => void ask(false)}>{say.fetchModels}</button>
      </Setting>
      <Setting name="">
        <button className="outlined" disabled={busy || !link.url} onClick={() => void ask(true)}>{busy ? say.testing : say.test}</button>
        <p role={told?.wrong ? "alert" : "status"} data-wrong={told?.wrong || undefined}>{told?.text ?? (link.url && (to ? say.goesTo(to) : say.staysHere))}</p>
      </Setting>
    </>
  );
}
