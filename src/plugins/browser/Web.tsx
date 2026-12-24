import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { api, type WebPage } from "../../shared/api";
import type { Beside } from "../plugin";
import { ENGINES, kept, whereTo } from "./address";
import { follow } from "./seat";
import { say } from "./words";

/** 文件裡點過的連結，開過就不再開 */
let opened = 0;

/** 右欄的網頁。這裡只有上面那一條；網頁本身是桌面疊上來的，收起來只是藏著，填到一半的還在；按 × 才真的關 */
export function Web({ go, notify, fail, close }: Beside) {
  const place = useRef<HTMLDivElement>(null);
  const seat = useRef<ReturnType<typeof follow>>(null);
  const [page, setPage] = useState<WebPage | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [lost, setLost] = useState("");
  /** 正要去的那一頁，和現在真的看得到的那一頁 */
  const aim = useRef("");
  const under = useRef("");
  /** 有網頁可以看 */
  const showing = useRef(false);
  const show = (on: boolean) => ((showing.current = on), seat.current?.soon());

  const open = (url: string) => {
    const { left: x, top: y, width: w, height: h } = place.current!.getBoundingClientRect();
    aim.current = url;
    setLost("");
    setTyped(null);
    setPage((p) => ({ title: "", back: false, forward: false, ...p, url, loading: true }));
    api.webOpen(url, { x, y, w, h }).then(() => show(true), (e) => (setLost(String(e)), setPage((p) => p && { ...p, loading: false }), show(false)));
  };
  useEffect(() => {
    let here = true;
    const heard = [
      listen<WebPage>("web", ({ payload }) => {
        setPage(payload);
        if (payload.loading) return (aim.current = payload.url || aim.current), setLost(""), show(true);
        // 網頁當掉了就什麼都沒有：「重新載入」要回到剛才那頁
        if (!payload.url) aim.current = under.current || aim.current;
        under.current = payload.url;
        if (payload.url) kept.write({ url: payload.url });
      }),
      listen<string>("web-lost", ({ payload }) => {
        setTyped(aim.current);
        // 原來那一頁還在，可能填到一半：留著，只說一聲
        if (under.current) return notify(`${say.lost}: ${payload}`);
        setLost(payload);
        show(false);
      }),
      listen("web-closed", () => (kept.write({ url: "" }), close())),
      listen<{ name: string; ok: boolean }>("web-saved", ({ payload: { name, ok } }) => notify(ok ? say.saved(name) : say.unsaved(name))),
    ];
    seat.current = follow(place.current!, () => showing.current, (at) => void api.webPlace(at).catch(fail));
    const asked = go && go.turn > opened;
    if (!asked)
      void api.webNow().then((now) => {
        if (!here) return;
        // 收起來的時候網頁當掉了，就是空的：和沒開過一樣，重開上次那頁
        if (now && (now.url || now.loading)) setPage(now), (aim.current = now.url), (under.current = now.loading ? "" : now.url), show(true);
        else if (kept.read().url) open(kept.read().url);
      }, fail);
    return () => {
      here = false;
      heard.forEach((h) => void h.then((off) => off()));
      seat.current!.stop();
      void api.webPlace(null).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (go && go.turn > opened) (opened = go.turn), open(go.url);
  }, [go]);

  /** 正要打網址：先和搜尋的那一家連好 */
  const warm = () => void api.webWarm([ENGINES[kept.read().engine][1]]).catch(() => {});
  const step = (way: "back" | "forward" | "reload") => (way === "reload" && lost && aim.current ? open(aim.current) : void api.webGo(way).catch(fail));
  const key = (name: string, path: string, act: () => void, off = false) => (
    <button aria-label={name} title={name} disabled={off} onClick={act}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d={path} /></svg>
    </button>
  );
  return (
    <section className="web" aria-label={say.web} data-loading={page?.loading || undefined}>
      <div className="web-bar">
        {key(say.back, "M10 3.5 5.5 8l4.5 4.5", () => step("back"), !page?.back)}
        {key(say.forward, "M6 3.5 10.5 8 6 12.5", () => step("forward"), !page?.forward)}
        {key(say.reload, "M12.8 8a4.8 4.8 0 1 1-1.5-3.5M12.8 2.6v2.6h-2.6", () => step("reload"), !page)}
        <input
          aria-label={say.address} placeholder={say.address} title={page?.title} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          autoFocus={!page && !kept.read().url && !go} value={typed ?? page?.url ?? ""}
          onChange={(e) => setTyped(e.target.value)} onFocus={(e) => (e.target.select(), warm())} onBlur={() => typed === page?.url && setTyped(null)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") setTyped(null), e.currentTarget.blur();
            if (e.key !== "Enter") return;
            const url = whereTo(e.currentTarget.value, kept.read().engine);
            if (url) open(url), e.currentTarget.blur();
          }}
        />
        {key(say.outside, "M6 4h6v6M12 4 4.5 11.5", () => void api.webNow().then((now) => api.openLink(now?.url || page!.url)).catch(fail), !page?.url)}
        {key(say.close, "M4.5 4.5l7 7M11.5 4.5l-7 7", () => void api.webLeave().catch(fail))}
      </div>
      <div className="web-page" ref={place}>{lost && <p role="alert">{say.lost}<small>{lost}</small></p>}</div>
    </section>
  );
}
