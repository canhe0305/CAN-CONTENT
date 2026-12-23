import { useCallback, useRef } from "react";
import { api } from "../shared/api";
import { say } from "../shared/language";
import type { Reference } from "../versions/Beside";
import type { Showing } from "../versions/Reading";
import type { Desk, Fail } from "./desk";
import type { Side } from "./Header";

type Needs = Desk & {
  setBeside: (f: (b: Showing | null) => Showing | null) => void;
  setSide: (side: Side) => void;
  bump: () => void;
  fail: Fail;
};

/** 別的程式改了這份文件：先留底，再把改之前的放到旁邊 */
export function useOutside({ editor, store, project, setBeside, setSide, bump, fail }: Needs) {
  /** 別的程式（例如 Gemini）開始改之前的內容。作者自己動筆或看完關掉後，下一次改動另起一份 */
  const since = useRef<{ main: string; slides: string; id?: string } | null>(null);
  const noticing = useRef(0);
  const forget = useCallback(() => {
    editor.current?.untidy();
    clearTimeout(noticing.current);
    noticing.current = 0;
    since.current = null;
  }, []);
  /** 工具常常連續改好幾次，等它停下來才顯示 */
  const outside = useCallback(() => {
    since.current ??= { main: editor.current!.text(), slides: store.current!.text() };
    clearTimeout(noticing.current);
    noticing.current = window.setTimeout(async () => {
      noticing.current = 0;
      const [s, p] = [since.current, project.current];
      if (!s || !p) return;
      const [main, deck] = [s.main !== editor.current!.text(), s.slides !== store.current!.text()];
      if (!main && !deck) return setBeside((b) => (b?.before ? null : b));
      try {
        s.id ??= await api.keep(p.root, s.main || null, s.slides || null, "");
        if (since.current !== s || project.current !== p) return bump();
        const item: Reference = { id: s.id, name: say.beforeEdit, text: s.main, slides: deck ? s.slides : undefined };
        setBeside((b) => ({ version: s.id, before: true, at: 0, tab: b?.version === s.id && b?.before && (b.tab === "slides" ? deck : main) ? b.tab : main ? "doc" : "slides", items: [item] }));
        setSide(null);
        bump();
      } catch (e) {
        fail(e);
      }
    }, 500);
  }, [fail]);
  /** 作者自己動筆了 */
  const wrote = useCallback(() => void (noticing.current || (since.current = null)), []);
  return { outside, forget, wrote };
}
