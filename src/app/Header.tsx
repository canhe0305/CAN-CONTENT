import type { ComponentProps } from "react";
import { Round } from "../daily/Mini";
import { Folders } from "../home/Folders";
import type { Analysis, Library } from "../shared/api";
import { ExportMenu } from "../transfer/ExportMenu";
import { Title } from "./Title";
import { say } from "../shared/language";

/** 正文右邊放什麼；一次只有一樣 */
export type Side = "slides" | "daily" | "history" | "settings" | null;

const STATE_TEXT = { saved: null, dirty: "saving", conflict: "unsaved", error: "saveError" } as const;

type AtHome = {
  folders: Library[];
  loadFolders: () => Promise<void>;
  fail: (e: unknown) => void;
  create: () => void;
  daily: () => void;
  folder: () => void;
  deck: () => void;
  file: () => void;
  doc: () => void;
};
type AtDocument = {
  root: string;
  title: string;
  stats: Analysis["stats"];
  state: keyof typeof STATE_TEXT;
  /** 開著的就是 Daily */
  onDaily: boolean;
  toggle: (side: Side) => void;
  goHome: () => void;
  rename: (name: string) => void;
  done: () => void;
  round: () => void;
  /** 沒有投影片時為 null */
  present: (() => void) | null;
  newPage: () => void;
  exporting: ComponentProps<typeof ExportMenu>;
};

/** 工具和視窗按鈕同一排，空白處可以拖動視窗。首頁與文件各有一種樣子 */
export function Header({ side, home, doc }: { side: Side; home: AtHome | false; doc: AtDocument | null }) {
  return (
    <header data-tauri-drag-region data-side={side || undefined}>
      {home && <Shelf {...home} />}
      {doc && <Desk {...doc} side={side} />}
    </header>
  );
}

function Shelf({ folders, loadFolders, fail, create, daily, folder, deck, file, doc }: AtHome) {
  return (
    <>
      <div data-tauri-drag-region>
        <Folders folders={folders} changed={loadFolders} create={create} fail={fail} />
      </div>
      <div data-tauri-drag-region>
        <span className="brand" data-tauri-drag-region>CAN-INPUT</span>
      </div>
      <div data-tauri-drag-region>
        <button onClick={daily}>Daily</button>
        <button onClick={folder}>{say.openFolder}</button>
        <button onClick={deck}>{say.newDeck}</button>
        <button onClick={file}>{say.import}</button>
        <button className="primary" onClick={doc}>{say.newDocument}</button>
      </div>
    </>
  );
}

/** 正文永遠在左，和它一起用的都在右，一次一樣 */
function Desk({ side, root, title, stats, state, onDaily, toggle, goHome, rename, done, round, present, newPage, exporting }: AtDocument & { side: Side }) {
  const opener = (k: NonNullable<Side>, name: string) => (
    <button aria-pressed={side === k} onClick={() => toggle(k)}>
      {name}
    </button>
  );
  return (
    <>
      <div data-tauri-drag-region>{opener("settings", say.settings)}</div>
      {/* 名字永遠在視窗正中央；左右的東西掛在它兩邊，不佔位置 */}
      <div className="middle" data-tauri-drag-region>
        <button className="back" title={say.home} aria-label={say.home} onClick={goHome}>‹</button>
        <Title key={root} name={title} path={root} rename={rename} done={done} />
        <span className="tally" data-tauri-drag-region>
          <span className="stats" data-tauri-drag-region title={say.minutes(stats.minutes)}>
            {say.words(stats.words)}
          </span>
          <span className="state" data-tauri-drag-region data-state={state} role="status">
            {STATE_TEXT[state] && say[STATE_TEXT[state]]}
          </span>
        </span>
      </div>
      <div data-tauri-drag-region>
        {side === "slides" && present && (
          <button className="primary present-now" aria-label={say.present} onClick={present}>
            {say.present}
          </button>
        )}
        {side === "slides" && (
          <button className="outlined new-page" aria-label={say.newSlide} onClick={newPage}>
            {say.newSlide}
          </button>
        )}
        {opener("history", say.versions)}
        {onDaily ? <Round round={round} /> : opener("daily", "Daily")}
        {opener("slides", say.slides)}
        <ExportMenu {...exporting} />
      </div>
    </>
  );
}
