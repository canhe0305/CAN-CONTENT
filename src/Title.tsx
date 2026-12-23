import { useState } from "react";

/** 頂欄中間的文檔名字：點下去直接改 */
export function Title({ name, path, rename }: { name: string; path: string; rename: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? name;
  return (
    <span className="project" data-value={shown || "　"} title={path}>
      <input
        aria-label="文檔的名字"
        value={shown}
        spellCheck={false}
        onFocus={(e) => (setDraft(name), e.target.select())}
        onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
        onBlur={() => {
          const next = draft?.replace(/\s+/g, " ").trim();
          if (next && next !== name) rename(next);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") e.currentTarget.blur();
          // 先還原再離開，才不會被存下來
          if (e.key === "Escape") (setDraft(name), requestAnimationFrame(((el) => () => el.blur())(e.currentTarget)));
        }}
      />
    </span>
  );
}
