import { useEffect, type RefObject } from "react";
import type { Showing } from "../versions/Reading";
import type { Desk } from "./desk";
import { useGuards } from "./guards";
import type { Side } from "./Header";

type Needs = Desk & {
  side: Side;
  setSide: (side: Side) => void;
  beside: Showing | null;
  setBeside: (b: Showing | null) => void;
  importing: boolean;
  small: boolean;
  setting: boolean;
  presenting: boolean;
  menu: boolean;
  peek: boolean;
  browsing: boolean;
  settle: () => Promise<boolean>;
  choose: () => void;
  openSettings: () => void;
  toggleTree: () => void;
  hop: RefObject<() => void>;
  /** 把 Agent 叫出來 */
  summon: () => void;
  setCurrent: (id: string | null) => void;
  setPresenting: (on: boolean) => void;
};

/** 整個視窗的快捷鍵 */
export function useKeys(needs: Needs) {
  const { editor, store, project, side, setSide, beside, setBeside, importing, small, setting, presenting, menu, peek, browsing } = needs;
  const { settle, choose, openSettings, toggleTree, hop, summon, setCurrent, setPresenting } = needs;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (importing || small || setting) return;
      // Esc 一層一層退：這一版 → 每一版 → 正文
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 && project.current && side === "history" && !menu && !peek && !browsing && !document.querySelector(".cm-search, .popover, .text-menu")) {
        if (beside?.version) setBeside(null);
        else setSide(null);
        return editor.current!.focus();
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "," && !e.shiftKey) openSettings();
      else if (key === "\\" && !e.shiftKey) toggleTree();
      else if (key === "s" && !e.shiftKey) void settle();
      else if (key === "o" && !e.shiftKey) void choose();
      else if (key === "d" && !e.shiftKey) hop.current();
      else if (key === "j" && !e.shiftKey) menu || peek || browsing || presenting || summon();
      else if (key === "z" && side === "slides" && !(e.target as Element).closest?.(".cm-editor"))
        ((id) => id && setCurrent(id))(store.current!.step(e.shiftKey ? "redo" : "undo"));
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [choose, openSettings, toggleTree, settle, side, importing, small, setting, beside, menu, peek, browsing]);

  useGuards();

  // ⌘Enter：從這一頁開始放映
  useEffect(() => {
    if (side !== "slides" || presenting || small || importing || setting) return;
    const show = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.isComposing || !store.current!.slides.length) return;
      e.preventDefault();
      e.stopPropagation();
      setPresenting(true);
    };
    addEventListener("keydown", show, true);
    return () => removeEventListener("keydown", show, true);
  }, [side, presenting, small, importing, setting]);
}
