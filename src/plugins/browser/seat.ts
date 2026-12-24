import type { Seat } from "../../shared/api";

/** 網頁是疊在視窗上的，永遠蓋住 App 自己畫的東西；所以有東西蓋到這一格時，要換它讓開 */
export function free(el: Element): boolean {
  const { left, top, width, height } = el.getBoundingClientRect();
  if (width < 40 || height < 40) return false;
  const at = [0.02, 0.26, 0.5, 0.74, 0.98];
  return at.every((x) => at.every((y) => ((top) => !!top && el.contains(top))(document.elementFromPoint(left + width * x, top + height * y))));
}

/** 跟著那一格走：大小變了、有東西打開或收起來都再看一次。回傳停止 */
export function follow(el: Element, open: () => boolean, put: (seat: Seat | null) => void) {
  let frame = 0;
  let last = "";
  const look = () => {
    frame = 0;
    const { left: x, top: y, width: w, height: h } = el.getBoundingClientRect();
    const seat = open() && free(el) ? { x, y, w, h } : null;
    const now = JSON.stringify(seat);
    if (now !== last) (last = now), put(seat);
  };
  const soon = () => void (frame ||= requestAnimationFrame(look));
  const size = new ResizeObserver(() => (cancelAnimationFrame(frame), look()));
  size.observe(el);
  // 打字也一直在改畫面，正文裡的不用看
  const seen = new MutationObserver((all) => all.some((m) => !(m.target as Element).closest?.(".cm-editor")) && soon());
  seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert", "hidden", "open", "style"] });
  addEventListener("resize", soon);
  soon();
  return { soon, stop: () => (cancelAnimationFrame(frame), size.disconnect(), seen.disconnect(), removeEventListener("resize", soon)) };
}
