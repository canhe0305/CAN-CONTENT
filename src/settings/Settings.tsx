import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { say, useLanguage } from "../shared/language";
import { caret } from "./caret";
import type { SectionProps } from "./section";
import { PAGES } from "./sections";

/** 上次看的那一頁，下次打開還在那裡 */
let last = PAGES[0].id;

/** 從選單列打開，在哪裡叫出來都一樣。這裡只有外框：開關、焦點與 Tab；左邊有哪幾頁、裡面有什麼在 `sections.ts` */
export function Settings({ tools, close, moveDaily, fail, notices }: SectionProps & { notices?: ReactNode }) {
  useLanguage();
  const box = useRef<HTMLDialogElement>(null);
  const pages = PAGES.filter((p) => tools || !p.needsDocument);
  const [at, setAt] = useState(last);
  const page = pages.find((p) => p.id === at) ?? pages[0];
  const turnTo = (id: string) => setAt((last = id));
  /** 關掉，游標馬上回到原來的地方；之後要去別處的自己再移 */
  const shut = useRef(() => {});
  useLayoutEffect(() => {
    const el = box.current!;
    const back = caret();
    shut.current = () => {
      if (!el.open) return;
      el.close();
      back();
    };
    el.showModal();
    // 不圈任何一個，按 Tab 才開始
    el.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      // 下面的東西聽不到
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return shut.current();
      // 系統可能設成 Tab 只走輸入格，所以自己走；到底就繞回來
      const all = [...el.querySelectorAll<HTMLElement>("button:enabled, input:enabled, select:enabled")].filter((x) => x.tabIndex >= 0);
      const at = all.indexOf(document.activeElement as HTMLElement);
      all.at(e.shiftKey ? (at < 0 ? -1 : at - 1) : (at + 1) % all.length)?.focus();
    };
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener("keydown", key, true);
      shut.current();
    };
  }, []);
  /** 按下與放開都在外面才算；捲軸和提示也在這個框裡，所以看位置 */
  const outside = (e: { target: EventTarget; clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return e.target === box.current && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  const pressed = useRef(false);
  return (
    <dialog ref={box} className="settings" aria-label={say.settings} tabIndex={-1} onClose={(e) => e.target === box.current && close()} onPointerDown={(e) => (pressed.current = outside(e))} onClick={(e) => pressed.current && outside(e) && shut.current()}>
      <nav
        role="tablist"
        aria-label={say.settings}
        aria-orientation="vertical"
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const to = (pages.indexOf(page) + step + pages.length) % pages.length;
          turnTo(pages[to].id);
          (e.currentTarget.children[to] as HTMLElement).focus();
        }}
      >
        {pages.map((p) => (
          <button key={p.id} role="tab" aria-selected={p === page} tabIndex={p === page ? 0 : -1} onClick={() => turnTo(p.id)}>{p.name()}</button>
        ))}
      </nav>
      <section role="tabpanel" aria-label={page.name()} key={page.id}>
        {page.parts.map((Part, i) => (
          <Part key={i} tools={tools} close={() => shut.current()} moveDaily={moveDaily} fail={fail} />
        ))}
      </section>
      {notices}
    </dialog>
  );
}
