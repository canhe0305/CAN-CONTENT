import { useState } from "react";
import { say } from "../shared/language";

/** 頂欄中間的文檔名字：點下去直接改 */
export function Title({ name, path, rename, done }: { name: string; path: string; rename: (name: string) => void; /** 按 Enter 或 Esc 之後接著寫 */ done: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? name;
  return (
    <span className="project" data-value={shown || "　"} title={path}>
      <input
        aria-label={say.documentName}
        value={shown}
        spellCheck={false}
        onMouseDown={(e) => {
          // 第一下選起整個名字，再點才是放游標
          if (document.activeElement === e.currentTarget) return;
          e.preventDefault();
          e.currentTarget.focus();
        }}
        onFocus={(e) => (setDraft(name), e.target.select())}
        onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
        onBlur={() => {
          const next = draft?.replace(/\s+/g, " ").trim();
          if (next && next !== name) rename(next);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") (e.preventDefault(), e.currentTarget.blur(), done());
          // 先還原再離開，才不會被存下來
          if (e.key === "Escape") (setDraft(name), requestAnimationFrame(((el) => () => (el.blur(), done()))(e.currentTarget)));
        }}
      />
    </span>
  );
}
