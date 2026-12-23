import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { read, take, type Grabbed } from "./grab";
import { today } from "./Mini";

/** Daily 最小的樣子：一顆浮著的圓。東西丟進來就吞下，點一下打開 */
export function Ball() {
  const [day, setDay] = useState(today);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const [problem, setProblem] = useState("");
  const [ate, setAte] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const from = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setDay(today()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const swallow = (g: Grabbed) => {
    setOver(false);
    setProblem("");
    setBusy((n) => n + 1);
    queue.current = queue.current
      .then(async () => {
        const now = today();
        const got = await take(g, now);
        if (got.problems.length) setProblem(got.problems.join("　"));
        if (!got.text) return;
        await emitTo("main", "daily", await api.dailyAdd(now, got.text));
        setAte((n) => n + 1);
      })
      .catch((e) => setProblem(String(e)))
      .finally(() => setBusy((n) => n - 1));
  };

  return (
    <button
      className="ball"
      aria-label="Daily"
      title={problem || undefined}
      data-over={over || undefined}
      data-busy={busy > 0 || undefined}
      data-problem={problem ? true : undefined}
      onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "copy"), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => (e.preventDefault(), swallow(read(e.dataTransfer, true)))}
      onPaste={(e) => (e.preventDefault(), swallow(read(e.clipboardData, false)))}
      onPointerDown={(e) => (from.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null)}
      onPointerMove={(e) => {
        const p = from.current;
        if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return;
        from.current = null;
        void getCurrentWindow().startDragging();
      }}
      onClick={() => {
        const still = from.current;
        from.current = null;
        if (still) void queue.current.then(() => api.ball(false));
      }}
      onKeyDown={(e) => e.key === "Enter" && void api.ball(false)}
    >
      <span key={ate} data-ate={ate > 0 || undefined}>{problem ? "!" : Number(day.slice(8))}</span>
    </button>
  );
}
