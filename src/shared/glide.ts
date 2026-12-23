const running = new WeakMap<HTMLElement, () => void>();

/**
 * 把一欄滑到定位。left 每一格重新量還差多少，所以途中高度有變也會落在正確的地方；
 * 太遠時先跳到附近，再滑最後一段。使用者自己捲動就立刻讓開。
 */
export function glide(el: HTMLElement, left: () => number) {
  running.get(el)?.();
  let frame = 0;
  let count = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    running.delete(el);
    for (const e of ["wheel", "pointerdown", "keydown"]) el.removeEventListener(e, stop);
  };
  for (const e of ["wheel", "pointerdown", "keydown"]) el.addEventListener(e, stop, { passive: true });
  running.set(el, stop);
  const near = el.clientHeight * 0.6;
  const far = left();
  if (matchMedia?.("(prefers-reduced-motion: reduce)").matches) el.scrollTop += far;
  else if (Math.abs(far) > near) el.scrollTop += far - Math.sign(far) * near;
  const step = () => {
    const d = left();
    const was = el.scrollTop;
    el.scrollTop += Math.abs(d) < 1.5 ? d : d * 0.22 + Math.sign(d) * 0.5;
    // 到了，或已經到頭
    if (++count > 90 || Math.abs(d) < 0.6 || (el.scrollTop === was && Math.abs(d) > 1)) return stop();
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}
