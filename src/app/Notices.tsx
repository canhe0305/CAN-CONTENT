import { api } from "../shared/api";
import type { Session } from "../shared/session";

export const FILE = { main: "main.md", slides: "slides.json" };

type Props = {
  sessions: Session[];
  /** slides.json 被別的工具寫到一半 */
  slidesError: boolean;
  notice: string;
  undo?: () => void;
  dismiss: () => void;
  exported: { path: string; note: string } | null;
  shut: () => void;
  fail: (e: unknown) => void;
};

/** 說話時浮在下面，不推動正在寫的東西 */
export function Notices({ sessions, slidesError, notice, undo, dismiss, exported, shut, fail }: Props) {
  return (
      <div className="notices">
      {sessions.map((s) =>
        s.state === "conflict" ? (
          <div key={s.doc} className="bar warn" role="alert">
            <span>{FILE[s.doc]} 在別處被修改，而這裡也有未儲存的內容。</span>
            <button onClick={() => s.takeTheirs()}>載入外部版本</button>
            <button onClick={() => s.keepMine()}>保留這裡的內容</button>
          </div>
        ) : s.state === "error" ? (
          <div key={s.doc} className="bar warn" role="alert">
            <span>
              {FILE[s.doc]} 儲存失敗：{s.error}
            </span>
            <button onClick={() => void s.flush()}>重試</button>
          </div>
        ) : null,
      )}
      {slidesError && (
        <div className="bar" role="status">
          <span>slides.json 目前無法解析，可能正在被其他工具寫入。檔案未被改動，修復後會自動載入。</span>
        </div>
      )}
      {notice && (
        <div className="bar" role="status">
          <span>{notice}</span>
          {undo && <button onClick={undo}>復原</button>}
          <button aria-label="關閉" onClick={dismiss}>
            ✕
          </button>
        </div>
      )}
      {exported && (
        <div className="bar" role="status">
          <span>
            已匯出 {exported.path.split(/[\\/]/).pop()}。{exported.note}
          </span>
          <button onClick={() => void api.reveal(exported.path).catch(fail)}>顯示檔案</button>
          <button aria-label="關閉" onClick={shut}>✕</button>
        </div>
      )}
      </div>
  );
}
