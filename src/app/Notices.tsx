import { api } from "../shared/api";
import type { Session } from "../shared/session";
import { say } from "../shared/language";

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
            <span>{say.conflict(FILE[s.doc])}</span>
            <button onClick={() => s.takeTheirs()}>{say.takeTheirs}</button>
            <button onClick={() => s.keepMine()}>{say.keepMine}</button>
          </div>
        ) : s.state === "error" ? (
          <div key={s.doc} className="bar warn" role="alert">
            <span>{say.fileSaveFailed(FILE[s.doc], s.error)}</span>
            <button onClick={() => void s.flush()}>{say.retry}</button>
          </div>
        ) : null,
      )}
      {slidesError && (
        <div className="bar" role="status">
          <span>{say.slidesUnreadable}</span>
        </div>
      )}
      {notice && (
        <div className="bar" role="status">
          <span>{notice}</span>
          {undo && <button onClick={undo}>{say.undo}</button>}
          <button aria-label={say.close} onClick={dismiss}>
            ✕
          </button>
        </div>
      )}
      {exported && (
        <div className="bar" role="status">
          <span>{say.exported(exported.path.split(/[\\/]/).pop()!, exported.note)}</span>
          <button onClick={() => void api.reveal(exported.path).catch(fail)}>{say.showFile}</button>
          <button aria-label={say.close} onClick={shut}>✕</button>
        </div>
      )}
      </div>
  );
}
