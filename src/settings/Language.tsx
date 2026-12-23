import { api } from "../shared/api";
import { choose, language, NAMES, say, tagOf } from "../shared/language";
import { Pick, Setting } from "../shared/Setting";
import type { SectionProps } from "./section";

export function Language({ fail }: SectionProps) {
  return (
    <Setting name={say.language}>
      <Pick name={say.language} value={language()} options={Object.entries(NAMES).map(([l, name]) => [l, name, tagOf(l)])} onChange={(l) => (choose(l), void api.language(l).catch(fail))} />
    </Setting>
  );
}
