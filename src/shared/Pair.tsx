import { useMemo } from "react";
import { marks } from "./arrange";

/** 兩段文字的色塊，點哪塊就用哪塊 */
export function Pair({ left, right, names, choose }: { left: string; right: string; names: [string, string]; choose: (side: 0 | 1) => void }) {
  const parts = useMemo(() => marks(left, right), [left, right]);
  return (
    <div className="pair">
      {parts.map((side, n) => (
        <button key={n} aria-label={names[n]} title={names[n]} onClick={() => choose(n as 0 | 1)}>
          {side.map(([text, mark], i) => (mark ? <mark key={i}>{text}</mark> : text))}
        </button>
      ))}
    </div>
  );
}
