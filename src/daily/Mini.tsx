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
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" /><path d="M22.8 12.8L21.0 12.8L19.3 12.8L17.5 12.6L15.7 11.6L14.0 9.8L12.2 7.8L10.5 5.8L8.7 4.2L6.9 3.5L5.2 3.5A11 11 0 0 0 1.2 11.2L3.0 11.2L4.7 11.2L6.5 11.2L8.3 11.7L10.0 13.0L11.8 14.9L13.5 17.0L15.3 18.9L17.1 20.1L18.8 20.5A11 11 0 0 0 22.8 12.8Z" /></svg>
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
