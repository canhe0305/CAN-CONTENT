import { api } from "../shared/api";
import { choose, language, NAMES, say, type Language as Spoken } from "../shared/language";
import type { SectionProps } from "./section";

export function Language({ fail }: SectionProps) {
  const speakIn = (l: Spoken) => (choose(l), void api.language(l).catch(fail));
  return (
    <div
      className="choices"
      role="radiogroup"
      aria-label={say.language}
      onKeyDown={(e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const all = Object.keys(NAMES) as Spoken[];
        const to = (all.indexOf(language()) + step + all.length) % all.length;
        speakIn(all[to]);
        (e.currentTarget.children[to] as HTMLElement).focus();
      }}
    >
      {(Object.keys(NAMES) as Spoken[]).map((l) => (
        <button key={l} role="radio" aria-checked={language() === l} tabIndex={language() === l ? 0 : -1} lang={l === "zh" ? "zh-Hant" : "en"} onClick={() => speakIn(l)}>
          {NAMES[l]}
        </button>
      ))}
    </div>
  );
}
