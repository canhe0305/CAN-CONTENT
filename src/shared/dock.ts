/** 圓靠在螢幕的哪一邊、多高（0 是最上面） */
export type Dock = { right: boolean; y: number };
const KEY = "daily-dock";

export const docked = (): Dock => {
  try {
    const d = JSON.parse(localStorage.getItem(KEY)!);
    if (typeof d.right === "boolean" && d.y >= 0 && d.y <= 1) return d;
  } catch {
    /* 還沒放過 */
  }
  return { right: true, y: 0.3 };
};
export const keepDock = (d: Dock) => localStorage.setItem(KEY, JSON.stringify(d));

/** 圓收不進來的原因，打開時才說 */
const PROBLEM = "daily-problem";
export const keepProblem = (s: string) => localStorage.setItem(PROBLEM, s);
export const takeProblem = () => {
  const s = localStorage.getItem(PROBLEM);
  if (s) localStorage.removeItem(PROBLEM);
  return s ?? "";
};
