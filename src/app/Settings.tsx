import { EditorView } from "@codemirror/view";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AgentSettings } from "../plugins/Agent";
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

/** 記住現在寫到哪裡；叫一次就回去 */
function caret() {
  const was = document.activeElement as HTMLElement | null;
  const field = was instanceof HTMLTextAreaElement || (was instanceof HTMLInputElement && was.type === "text") ? was : null;
  const at = field && ([field.selectionStart, field.selectionEnd] as const);
  const range = !field && was?.closest(".cm-table") && getSelection()?.rangeCount ? getSelection()!.getRangeAt(0).cloneRange() : null;
  const view = (el: Element | null | undefined) => (el ? EditorView.findFromDOM(el as HTMLElement) : null);
  return () => {
    if (!was || was === document.body) return;
    // 原來的格子不在了，就回正文
    if (!was.isConnected) return view(document.querySelector(".editor .cm-editor"))?.focus();
    if (was.matches(".cm-content")) return view(was)?.focus();
    was.focus({ preventScroll: true });
    if (at) field.setSelectionRange(...at);
    if (range && was.contains(range.startContainer)) getSelection()!.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
  };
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
export function Settings({ tools, close, fail, notices }: { tools: Tools | null; close: () => void; fail: (e: unknown) => void; notices?: ReactNode }) {
  useLanguage();
  const box = useRef<HTMLDialogElement>(null);
  /** 關掉，游標馬上回到原來的地方；之後要去別處的自己再移 */
  const shut = useRef(() => {});
  useLayoutEffect(() => {
    const el = box.current!;
    const back = caret();
    shut.current = () => {
      if (!el.open) return;
      el.close();
      back();
    };
    el.showModal();
    // 不圈任何一個，按 Tab 才開始
    el.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      // 下面的東西聽不到
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return shut.current();
      // 系統可能設成 Tab 只走輸入格，所以自己走；到底就繞回來
      const all = [...el.querySelectorAll<HTMLElement>("button:enabled, input:enabled, select:enabled")].filter((x) => x.tabIndex >= 0);
      const at = all.indexOf(document.activeElement as HTMLElement);
      all.at(e.shiftKey ? (at < 0 ? -1 : at - 1) : (at + 1) % all.length)?.focus();
    };
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener("keydown", key, true);
      shut.current();
    };
  }, []);
  /** 按下與放開都在外面才算；捲軸和提示也在這個框裡，所以看位置 */
  const outside = (e: { target: EventTarget; clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return e.target === box.current && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  const pressed = useRef(false);
  const speakIn = (l: Language) => (choose(l), void api.language(l).catch(fail));
  const [differ, setDiffer] = useState(localStorage.getItem(DIFFER));
  const paintDiffer = (value: string | null) => {
    if (value) localStorage.setItem(DIFFER, value);
    else localStorage.removeItem(DIFFER);
    setDiffer(value);
    applyDiffer(value);
  };
  return (
    <dialog ref={box} className="settings" aria-label={say.settings} tabIndex={-1} onClose={(e) => e.target === box.current && close()} onPointerDown={(e) => (pressed.current = outside(e))} onClick={(e) => pressed.current && outside(e) && shut.current()}>
      <section>
        <div
          className="languages"
          role="radiogroup"
          aria-label={say.language}
          onKeyDown={(e) => {
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            const all = Object.keys(NAMES) as Language[];
            const to = (all.indexOf(language()) + step + all.length) % all.length;
            speakIn(all[to]);
            (e.currentTarget.children[to] as HTMLElement).focus();
          }}
        >
          {(Object.keys(NAMES) as Language[]).map((l) => (
            <button key={l} role="radio" aria-checked={language() === l} tabIndex={language() === l ? 0 : -1} lang={l === "zh" ? "zh-Hant" : "en"} onClick={() => speakIn(l)}>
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
        <AgentSettings />
        {tools && <Upkeep {...tools} close={() => shut.current()} fail={fail} />}
      </section>
      {notices}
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
