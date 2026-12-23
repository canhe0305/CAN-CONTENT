import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useGrowing } from "../shared/grow";
import { api, type Paper } from "../shared/api";
import { langOf, renderMarkdown, titleOf } from "../shared/render";
import { language, say, useLanguage } from "../shared/language";

const DAY = 864e5;
function when(ms: number) {
  const [d, now] = [new Date(ms), new Date()];
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / DAY);
  if (days <= 0) return d.toLocaleTimeString(language() === "zh" ? "zh-TW" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (days === 1) return say.yesterday;
  return say.date(d, d.getFullYear() !== now.getFullYear());
}

type Props = {
  /** 哪個資料夾 */
  folder: string;
  open: (path: string) => void;
  /** 有檔案正拖在視窗上：空出一張紙的位置 */
  dropping: boolean;
  notify: (text: string, undo?: () => void) => void;
};

/** 每個資料夾離開時的樣子。程式開著的時候每張紙的位置不變，從哪裡打開就回到哪裡 */
const kept = new Map<string, { papers: Paper[]; top: number; shown: number }>();
const inPlace = (old: Paper[], next: Paper[]) => {
  const at = new Map(old.map((p, i) => [p.path, i]));
  const all = [...next].sort((a, b) => (at.get(a.path) ?? Infinity) - (at.get(b.path) ?? Infinity) || 0);
  return JSON.stringify(old) === JSON.stringify(all) ? old : all;
};

/** 首頁：每份文件是一張紙，看得到開頭的內容 */
export function Home({ folder, open, dropping, notify }: Props) {
  const [papers, setPapers] = useState<Paper[]>(() => kept.get(folder)?.papers ?? []);
  /** 這次打開後已經讀過一次 */
  const [fresh, setFresh] = useState(false);
  const load = () =>
    api.papers().then((next) => (setPapers((old) => inPlace(old, next)), setFresh(true)), (e) => notify(String(e)));
  const shown = useGrowing(papers.length, 24, kept.get(folder)?.shown);
  const page = useRef<HTMLDivElement>(null);
  const now = useRef({ papers, shown });
  now.current = { papers, shown };
  useLayoutEffect(() => {
    const el = page.current!;
    el.scrollTop = kept.get(folder)?.top ?? 0;
    return () => void kept.set(folder, { ...now.current, top: el.scrollTop });
  }, [folder]);
  const list = useRef<HTMLUListElement>(null);
  const back = useRef<(() => void) | null>(null);
  // 方向鍵選，Enter 打開，⌘Z 放回剛拿掉的
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as Element).closest?.("input, textarea, [role=menu]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && back.current) return (e.preventDefault(), back.current());
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 0, ArrowUp: 0 }[e.key];
      if (step === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
      const all = [...list.current!.querySelectorAll<HTMLElement>(".paper")];
      if (!all.length) return;
      e.preventDefault();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const row = all.filter((x) => x.getBoundingClientRect().top === all[0].getBoundingClientRect().top).length;
      const to = at < 0 ? 0 : at + (step || (e.key === "ArrowDown" ? row : -row));
      all[to]?.focus();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    void load();
    addEventListener("focus", load);
    return () => removeEventListener("focus", load);
  }, []);

  const forget = async (p: Paper) => {
    try {
      await api.forget(p.path);
      back.current = () => {
        back.current = null;
        notify("");
        void api.remember(p.path).then(load, (e) => notify(String(e)));
      };
      notify(say.takenOff(titleOf(p.text) || p.cover || p.name), back.current);
    } catch (e) {
      notify(String(e));
    }
    await load();
  };

  return (
    <div className="home" ref={page} data-fresh={fresh || undefined}>
      <ul className="papers" ref={list}>
        {dropping && <li className="blank"><span className="sheet" /></li>}
        {papers.slice(0, shown).map((p) => (
          <li key={p.path}>
            <Sheet paper={p} open={open} />
            <button className="off" aria-label={say.takeOff} title={say.takeOff} onClick={() => void forget(p)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const Sheet = memo(function Sheet({ paper: p, open }: { paper: Paper; open: (path: string) => void }) {
  useLanguage();
  const title = titleOf(p.text) || p.cover || p.name;
  const html = useMemo(() => ({ __html: renderMarkdown(p.text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").slice(0, 1500), () => null) }), [p.text]);
  return (
    <button className="paper" data-path={p.path} lang={langOf(p.text + p.cover + p.name)} title={p.path} onClick={() => open(p.path)}>
      <span className="sheet" inert aria-hidden="true">
        {p.text.trim() ? <span className="prose" dangerouslySetInnerHTML={html} /> : <b>{p.cover}</b>}
      </span>
      <span className="caption">{title}</span>
      <small>{when(p.modified)}</small>
    </button>
  );
});
