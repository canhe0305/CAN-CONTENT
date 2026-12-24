import { useEffect, useState } from "react";
import { api } from "../shared/api";
import { say } from "../shared/language";
import { Pick, Setting } from "../shared/Setting";
import type { SectionProps } from "./section";

const nameOf = (path: string) => path.split(/[\\/]/).pop()!;

/** Daily 放在哪個資料夾。任何時候只有一份在用 */
export function Daily({ moveDaily, fail }: SectionProps) {
  const [at, setAt] = useState<{ current: string; all: string[] } | null>(null);
  const ask = () => api.dailyPlaces().then(setAt, fail);
  useEffect(() => void ask(), []);
  return (
    <Setting name={say.dailyPlace}>
      {at && <Pick name={say.dailyPlace} value={at.current} options={at.all.map((p) => [p, nameOf(p)])} onChange={(to) => (setAt({ ...at, current: to }), void moveDaily(to).then(ask))} />}
    </Setting>
  );
}
