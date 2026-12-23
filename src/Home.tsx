import { useEffect, useMemo, useState } from "react";
import { api, type Paper } from "./api";
import { langOf, renderMarkdown, titleOf } from "./render";

const DAY = 864e5;
function when(ms: number) {
  const [d, now] = [new Date(ms), new Date()];
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / DAY);
  if (days <= 0) return d.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (days === 1) return "昨天";
  return `${d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()} 年 `}${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

type Props = {
  open: (path: string) => void;
  create: () => void;
  createDeck: () => void;
  importFiles: () => void;
  openFolder: () => void;
  notify: (text: string, undo?: () => void) => void;
};

/** 首頁：每份文件是一張紙，看得到開頭的內容 */
export function Home({ open, create, createDeck, importFiles, openFolder, notify }: Props) {
  const [papers, setPapers] = useState<Paper[]>([]);
  const load = () => api.papers().then(setPapers, (e) => notify(String(e)));
  useEffect(() => {
    void load();
    addEventListener("focus", load);
    return () => removeEventListener("focus", load);
  }, []);

  const forget = async (p: Paper) => {
    try {
      await api.forget(p.path);
      notify(`已從首頁拿掉「${titleOf(p.text) || p.cover || p.name}」，檔案還在原處`, () => {
        notify("");
        void api.remember(p.path).then(load, (e) => notify(String(e)));
      });
    } catch (e) {
      notify(String(e));
    }
    await load();
  };

  return (
    <div className="home">
      <div className="home-top">
        <h1>CAN-INPUT</h1>
        <button onClick={openFolder}>開啟資料夾</button>
        <button onClick={createDeck}>新簡報</button>
        <button className="outlined" onClick={importFiles}>匯入</button>
        <button className="primary" onClick={create}>新文件</button>
      </div>
      <ul className="papers">
        {papers.map((p) => (
          <li key={p.path}>
            <Sheet paper={p} open={() => open(p.path)} />
            <button className="off" aria-label="從首頁拿掉" title="從首頁拿掉" onClick={() => void forget(p)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Sheet({ paper: p, open }: { paper: Paper; open: () => void }) {
  const title = titleOf(p.text) || p.cover || p.name;
  const html = useMemo(() => ({ __html: renderMarkdown(p.text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").slice(0, 1500), () => null) }), [p.text]);
  return (
    <button className="paper" lang={langOf(p.text + p.cover + p.name)} title={p.path} onClick={open}>
      <span className="sheet" inert aria-hidden="true">
        {p.text.trim() ? <span className="prose" dangerouslySetInnerHTML={html} /> : <b>{p.cover}</b>}
      </span>
      <span className="caption">{title}</span>
      <small>{when(p.modified)}</small>
    </button>
  );
}
