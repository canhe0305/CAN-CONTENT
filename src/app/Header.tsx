import type { ComponentProps } from "react";
import { Round } from "../daily/Mini";
import type { Analysis } from "../shared/api";
import { ExportMenu } from "../transfer/ExportMenu";
import { Title } from "./Title";
import { say } from "../shared/language";
import { saveEvery } from "../shared/writing";

/** 正文右邊放什麼；一次只有一樣 */
export type Side = "slides" | "daily" | "history" | "plugin" | null;

const STATE_TEXT = { saved: null, dirty: "saving", conflict: "unsaved", error: "saveError" } as const;

type AtDocument = {
  root: string;
  title: string;
  isNote: boolean;
  stats: Analysis["stats"];
  state: keyof typeof STATE_TEXT;
  /** 開著的就是 Daily */
  onDaily: boolean;
  toggle: (side: Side) => void;
  rename: (name: string) => void;
  done: () => void;
  round: () => void;
  /** 沒有投影片時為 null */
  present: (() => void) | null;
  newPage: () => void;
  /** 插件在右邊的那一欄叫什麼；沒有就沒有按鈕 */
  plugin?: string;
  exporting: ComponentProps<typeof ExportMenu>;
};

/** 頂欄：左側只留檔案樹開關，中間是文件名與字數，右側是 Daily／投影片／匯出 */
export function Header({
  side,
  treeOpen,
  toggleTree,
  doc,
}: {
  side: Side;
  treeOpen: boolean;
  toggleTree: () => void;
  doc: AtDocument | null;
}) {
  const opener = (k: NonNullable<Side>, name: string) => (
    <button aria-pressed={side === k} onClick={() => doc?.toggle(k)}>
      {name}
    </button>
  );
  return (
    <header data-tauri-drag-region data-side={side || undefined}>
      <div data-tauri-drag-region>
        <button
          className="tree-toggle"
          title={say.toggleTree}
          aria-label={say.toggleTree}
          aria-pressed={treeOpen}
          onClick={toggleTree}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="2" />
            <path d="M5.75 2.5v11" />
          </svg>
        </button>
      </div>
      <div className="middle" data-tauri-drag-region>
        {doc ? (
          <>
            <Title key={doc.root} name={doc.title} path={doc.root} rename={doc.rename} done={doc.done} />
            <span className="tally" data-tauri-drag-region>
              <span className="stats" data-tauri-drag-region title={say.minutes(doc.stats.minutes)}>
                {say.words(doc.stats.words)}
              </span>
              <span className="state" data-tauri-drag-region data-state={doc.state} role="status">
                {((k) => k && say[k])(doc.state === "dirty" && saveEvery() ? "unsaved" : STATE_TEXT[doc.state])}
              </span>
            </span>
          </>
        ) : (
          <span className="brand" data-tauri-drag-region>CAN CONTENT</span>
        )}
      </div>
      <div data-tauri-drag-region>
        {doc && side === "slides" && doc.present && (
          <button className="primary present-now" aria-label={say.present} onClick={doc.present}>
            {say.present}
          </button>
        )}
        {doc && side === "slides" && (
          <button className="outlined new-page" aria-label={say.newSlide} onClick={doc.newPage}>
            {say.newSlide}
          </button>
        )}
        {doc && (doc.onDaily ? <Round round={doc.round} /> : opener("daily", "Daily"))}
        {doc?.plugin && opener("plugin", doc.plugin)}
        {doc && opener("slides", say.slides)}
        {doc && <ExportMenu {...doc.exporting} />}
      </div>
    </header>
  );
}
