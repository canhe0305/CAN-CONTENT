import { Pad } from "./Pad";
import { say } from "../shared/language";

type Props = {
  /** 回到原本的大小 */
  grow: () => void;
  open: () => void;
  /** 再縮成一顆圓 */
  round: () => void;
};

/** 那顆圓的小樣子，按下去就變成它 */
export const Round = ({ round }: { round: () => void }) => (
  <button className="to-round" aria-label={say.toCircle} title={say.toCircle} onClick={round}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" /><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="3.6" /><circle cx="12" cy="12" r="0.9" /></svg>
  </button>
);

/** 縮小的視窗：整個就是 Daily 那張紙，浮在別的程式上面 */
export function Mini({ grow, open, round }: Props) {
  return (
    <section className="mini" aria-label="Daily">
      <header data-tauri-drag-region>
        <button className="state" title={say.openDaily} onClick={open}>Daily</button>
        <span data-tauri-drag-region />
        <Round round={round} />
        <button aria-label={say.grow} title={say.grow} onClick={grow}>⤢</button>
      </header>
      <Pad escape={round} />
    </section>
  );
}
