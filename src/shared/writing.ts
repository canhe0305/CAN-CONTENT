/** 多久存一次、可以撤回幾次；是這台電腦的偏好，不屬於文件 */
export const SAVE_EVERY = [0, 10, 30, 60] as const;
export const UNDO_STEPS = [100, 200, 500, 1000] as const;

function kept(key: string, all: readonly number[], usual: number) {
  try {
    const n = Number(localStorage.getItem(key) ?? usual);
    return all.includes(n) ? n : usual;
  } catch {
    return usual;
  }
}

/** 隔幾秒存一次；0 是一停筆就存 */
export const saveEvery = () => kept("save-every", SAVE_EVERY, 0);
export const undoSteps = () => kept("undo-steps", UNDO_STEPS, 500);

const listeners = new Set<() => void>();
/** 改了馬上算數，開著的文件也是 */
export function onWriting(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
const keep = (key: string) => (n: string) => {
  localStorage.setItem(key, n);
  listeners.forEach((f) => f());
};
export const setSaveEvery = keep("save-every");
export const setUndoSteps = keep("undo-steps");
