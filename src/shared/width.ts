/** 正文、左欄與右邊的插件多寬；是這台電腦的偏好。樣子靠 `--page`、`--tree` 與 `--aside` */
export type Which = "page" | "tree" | "aside";
/** 0 是滿版 */
export const USUAL: Record<Which, number> = { page: 960, tree: 228, aside: 640 };
export const PAGES = [640, 780, 960, 0] as const;
export const LEAST: Record<Which, number> = { page: 420, tree: 160, aside: 340 };

export function widthOf(which: Which) {
  try {
    const kept = localStorage.getItem(`${which}-width`);
    const n = kept === null ? NaN : Number(kept);
    if (which === "page" && n === 0) return 0;
    return n >= LEAST[which] && n <= 4000 ? Math.round(n) : USUAL[which];
  } catch {
    return USUAL[which];
  }
}

const listeners = new Set<() => void>();
export function onWidth(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
/** 換上去。拖到一半時還不記，放開才記 */
export function applyWidth(which: Which, to = widthOf(which)) {
  document.documentElement.style.setProperty(`--${which}`, to ? `${to}px` : "100%");
  listeners.forEach((f) => f());
}
export function setWidth(which: Which, to: number) {
  localStorage.setItem(`${which}-width`, String(to && Math.max(LEAST[which], Math.round(to))));
  applyWidth(which);
}
