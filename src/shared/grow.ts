import { startTransition, useEffect, useState } from "react";

/** 數量多時先畫眼前的 step 個，其餘一批一批補上，畫面不必等全部畫完 */
export function useGrowing(total: number, step: number, from = step): number {
  const [shown, setShown] = useState(from);
  const more = shown < total;
  useEffect(() => {
    if (!more) return;
    const timer = setTimeout(() => startTransition(() => setShown((n) => n + step)), 30);
    return () => clearTimeout(timer);
  }, [more, shown, step]);
  return shown;
}
